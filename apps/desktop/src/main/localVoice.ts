import { execFile, spawn, type ChildProcess } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import net from "net";
import os from "os";
import path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export type VoiceModelId = "stt" | "tts";

export type VoiceModelState =
  | "not_installed"
  | "downloading"
  | "extracting"
  | "warming"
  | "ready"
  | "error";

export interface VoiceModelStatusItem {
  id: VoiceModelId;
  name: string;
  roleLabel: string;
  quantization: string;
  approxSizeBytes: number;
  state: VoiceModelState;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  diskBytes: number;
  error?: string;
}

export interface VoiceModelsStatusSnapshot {
  supported: boolean;
  modelsDir: string;
  platform: string;
  stt: VoiceModelStatusItem;
  tts: VoiceModelStatusItem;
  allReady: boolean;
  anyDownloading: boolean;
}

const VALID_KOKORO_VOICES = new Set([
  "bm_george",
  "bm_daniel",
  "bm_lewis",
  "af_heart",
  "af_bella",
]);

const LEGACY_VOICE_MAP: Record<string, string> = {
  "en-GB-RyanNeural": "bm_george",
  "en-GB-ThomasNeural": "bm_daniel",
  "en-US-AndrewNeural": "bm_lewis",
  "en-US-AvaNeural": "af_heart",
  "en-GB-SoniaNeural": "af_bella",
};

function resolveKokoroVoice(voiceId?: string | null): string {
  if (!voiceId) return "bm_george";
  if (VALID_KOKORO_VOICES.has(voiceId)) return voiceId;
  return LEGACY_VOICE_MAP[voiceId] || "bm_george";
}

const SPECS: Record<
  VoiceModelId,
  {
    name: string;
    roleLabel: string;
    quantization: string;
    approxSizeBytes: number;
    modelUrl?: string;
    hfRepoId?: string;
  }
> = {
  stt: {
    name: "Whisper Large-v3-Turbo",
    roleLabel: "Speech recognition",
    quantization: "Q5_0",
    approxSizeBytes: 596_000_000,
    modelUrl:
      "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  },
  tts: {
    name: "Kokoro 82M",
    roleLabel: "Voice synthesis",
    quantization: "Q8 ONNX",
    approxSizeBytes: 96_000_000,
    hfRepoId: "onnx-community/Kokoro-82M-v1.0-ONNX",
  },
};

function getVoiceModelsDir(): string {
  const override = process.env.LIFEOS_MODELS_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".lifeos", "models", "voice");
}

function getModelDir(id: VoiceModelId): string {
  return path.join(getVoiceModelsDir(), id);
}

function getSttModelPath(): string {
  return path.join(getModelDir("stt"), "ggml-large-v3-turbo-q5_0.bin");
}

function getSttBinDir(): string {
  return path.join(getModelDir("stt"), "bin");
}

function getTtsCacheDir(): string {
  return path.join(getModelDir("tts"), "cache");
}

function getReadyMarkerPath(id: VoiceModelId): string {
  return path.join(getModelDir(id), "ready.json");
}

function getWhisperRuntimeUrls(): {
  primary: string;
  fallback?: string;
  archiveType: "zip" | "tar.gz";
} {
  if (process.platform === "win32") {
    if (process.arch === "arm64") {
      return {
        primary:
          "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cpu-arm64.zip",
        archiveType: "zip",
      };
    }
    return {
      primary:
        "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-blas-bin-x64.zip",
      fallback:
        "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
      archiveType: "zip",
    };
  }
  return {
    primary:
      "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz",
    archiveType: "tar.gz",
  };
}

interface SttReadyMarker {
  modelFile: string;
  serverBinaryPath: string | null;
  cliBinaryPath: string | null;
}

interface ActiveTaskState {
  state: VoiceModelState;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
  abortController?: AbortController;
  promise?: Promise<void>;
}

const dynamicImport = new Function(
  "specifier",
  "return import(specifier)"
) as (specifier: string) => Promise<any>;

class DesktopLocalVoiceEngine {
  private sttProcess: ChildProcess | null = null;
  private sttPort: number | null = null;
  private sttStartPromise: Promise<number> | null = null;
  private ttsInstance: any | null = null;
  private ttsLoadPromise: Promise<any> | null = null;
  private ttsQueue: Promise<unknown> = Promise.resolve();
  private tasks: Record<VoiceModelId, ActiveTaskState> = {
    stt: {
      state: "not_installed",
      downloadedBytes: 0,
      totalBytes: SPECS.stt.approxSizeBytes,
      percent: 0,
    },
    tts: {
      state: "not_installed",
      downloadedBytes: 0,
      totalBytes: SPECS.tts.approxSizeBytes,
      percent: 0,
    },
  };

  private readSttMarker(): SttReadyMarker | null {
    try {
      const markerPath = getReadyMarkerPath("stt");
      if (!fs.existsSync(markerPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(markerPath, "utf8")) as SttReadyMarker;
      if (!parsed.modelFile || !fs.existsSync(parsed.modelFile)) return null;
      const hasServer = Boolean(parsed.serverBinaryPath && fs.existsSync(parsed.serverBinaryPath));
      const hasCli = Boolean(parsed.cliBinaryPath && fs.existsSync(parsed.cliBinaryPath));
      if (!hasServer && !hasCli) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  public isSttReady(): boolean {
    return this.readSttMarker() !== null;
  }

  public isTtsReady(): boolean {
    try {
      return fs.existsSync(getReadyMarkerPath("tts")) && fs.existsSync(getTtsCacheDir());
    } catch {
      return false;
    }
  }

  private async getDirectorySizeBytes(dirPath: string): Promise<number> {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    const entries = await fsp.readdir(dirPath, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await this.getDirectorySizeBytes(full);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(full).catch(() => null);
        if (stat) total += stat.size;
      }
    }
    return total;
  }

  private async findWhisperBinaries(rootDir: string): Promise<{
    serverBinaryPath: string | null;
    cliBinaryPath: string | null;
  }> {
    let serverBinaryPath: string | null = null;
    let cliBinaryPath: string | null = null;

    const walk = async (dir: string): Promise<void> => {
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
          continue;
        }
        const lower = entry.name.toLowerCase();
        if (lower === "whisper-server.exe" || lower === "whisper-server") {
          serverBinaryPath = fullPath;
        } else if (lower === "whisper-cli.exe" || lower === "whisper-cli" || lower === "main.exe") {
          cliBinaryPath = fullPath;
        }
      }
    };

    if (fs.existsSync(rootDir)) await walk(rootDir);
    return { serverBinaryPath, cliBinaryPath };
  }

  private async downloadFileWithProgress(
    url: string,
    destPath: string,
    signal: AbortSignal,
    onProgress: (downloadedBytes: number, totalBytes: number) => void
  ): Promise<number> {
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    const partPath = `${destPath}.part`;

    const response = await fetch(url, {
      redirect: "follow",
      signal,
      headers: { "User-Agent": "LifeOS-Desktop/1.0" },
    });

    if (!response.ok || !response.body) {
      throw new Error(`CDN download failed (${response.status})`);
    }

    const lenHeader = response.headers.get("content-length");
    const totalBytes = lenHeader ? Number(lenHeader) : 0;

    const fileStream = fs.createWriteStream(partPath);
    const reader = response.body.getReader();
    let downloadedBytes = 0;
    let lastReportAt = 0;

    try {
      while (true) {
        if (signal.aborted) throw new DOMException("Download aborted", "AbortError");
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloadedBytes += value.byteLength;
          if (!fileStream.write(value)) {
            await new Promise<void>((resolve) => fileStream.once("drain", resolve));
          }
          const now = Date.now();
          if (now - lastReportAt >= 120) {
            lastReportAt = now;
            onProgress(downloadedBytes, totalBytes || downloadedBytes);
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.end(() => resolve());
        fileStream.on("error", reject);
      });

      onProgress(downloadedBytes, totalBytes || downloadedBytes);
      await fsp.rename(partPath, destPath);
      return downloadedBytes;
    } catch (err) {
      try {
        fileStream.destroy();
      } catch {}
      await fsp.unlink(partPath).catch(() => {});
      throw err;
    }
  }

  private async extractArchive(
    archivePath: string,
    destDir: string,
    archiveType: "zip" | "tar.gz"
  ): Promise<void> {
    await fsp.mkdir(destDir, { recursive: true });
    if (archiveType === "zip" && process.platform === "win32") {
      await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
        ],
        { windowsHide: true }
      );
      return;
    }
    await execFileAsync("tar", ["-xzf", archivePath, "-C", destDir], { windowsHide: true });
  }

  private async runSttDownload(task: ActiveTaskState, signal: AbortSignal): Promise<void> {
    const spec = SPECS.stt;
    const sttDir = getModelDir("stt");
    const binDir = getSttBinDir();
    const modelPath = getSttModelPath();
    await fsp.mkdir(sttDir, { recursive: true });

    const existingBins = await this.findWhisperBinaries(binDir);
    const needsRuntime = !existingBins.serverBinaryPath && !existingBins.cliBinaryPath;
    const runtimeInfo = getWhisperRuntimeUrls();
    const archiveExt = runtimeInfo.archiveType === "zip" ? "zip" : "tar.gz";
    const archivePath = path.join(sttDir, `whisper-runtime.${archiveExt}`);

    const estimatedRuntimeBytes = 22_000_000;
    let runtimeDownloaded = needsRuntime ? 0 : estimatedRuntimeBytes;
    let runtimeTotal = estimatedRuntimeBytes;

    if (needsRuntime) {
      task.state = "downloading";
      const updateRuntimeProgress = (dl: number, tot: number) => {
        runtimeDownloaded = dl;
        runtimeTotal = tot || estimatedRuntimeBytes;
        const combinedTotal = runtimeTotal + spec.approxSizeBytes;
        task.downloadedBytes = runtimeDownloaded;
        task.totalBytes = combinedTotal;
        task.percent = Math.min(99, Math.round((runtimeDownloaded / combinedTotal) * 100));
      };

      try {
        await this.downloadFileWithProgress(
          runtimeInfo.primary,
          archivePath,
          signal,
          updateRuntimeProgress
        );
      } catch (primaryErr) {
        if (signal.aborted || !runtimeInfo.fallback) throw primaryErr;
        await this.downloadFileWithProgress(
          runtimeInfo.fallback,
          archivePath,
          signal,
          updateRuntimeProgress
        );
      }

      task.state = "extracting";
      await this.extractArchive(archivePath, binDir, runtimeInfo.archiveType);
      await fsp.unlink(archivePath).catch(() => {});
    }

    task.state = "downloading";
    const hasModelAlready =
      fs.existsSync(modelPath) && (await fsp.stat(modelPath)).size > 400_000_000;
    if (!hasModelAlready) {
      await this.downloadFileWithProgress(spec.modelUrl!, modelPath, signal, (dl, tot) => {
        const modelTot = tot || spec.approxSizeBytes;
        const combinedDl = (needsRuntime ? runtimeDownloaded : 0) + dl;
        const combinedTot = (needsRuntime ? runtimeTotal : 0) + modelTot;
        task.downloadedBytes = combinedDl;
        task.totalBytes = combinedTot;
        task.percent = Math.min(99, Math.round((combinedDl / combinedTot) * 100));
      });
    }

    const bins = await this.findWhisperBinaries(binDir);
    if (!bins.serverBinaryPath && !bins.cliBinaryPath) {
      throw new Error("Extracted Whisper archive did not contain whisper-server or whisper-cli");
    }

    await fsp.writeFile(
      getReadyMarkerPath("stt"),
      JSON.stringify(
        {
          modelFile: modelPath,
          serverBinaryPath: bins.serverBinaryPath,
          cliBinaryPath: bins.cliBinaryPath,
          completedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );

    task.state = "ready";
    task.percent = 100;
    task.error = undefined;
  }

  private async runTtsDownload(task: ActiveTaskState, signal: AbortSignal): Promise<void> {
    const spec = SPECS.tts;
    const ttsDir = getModelDir("tts");
    const cacheDir = getTtsCacheDir();
    await fsp.mkdir(cacheDir, { recursive: true });

    task.state = "downloading";
    const fileProgress = new Map<string, { loaded: number; total: number }>();

    const { KokoroTTS, env } = await dynamicImport("kokoro-js");
    try {
      const { env: hfEnv } = await dynamicImport("@huggingface/transformers");
      if (hfEnv) {
        hfEnv.cacheDir = cacheDir;
        hfEnv.allowLocalModels = true;
        hfEnv.allowRemoteModels = true;
        hfEnv.useBrowserCache = false;
        hfEnv.useFSCache = true;
      }
    } catch {
      // Fall back to kokoro-js env wrapper if direct transformers import unavailable
    }
    env.cacheDir = cacheDir;
    env.allowLocalModels = true;
    env.allowRemoteModels = true;
    env.useBrowserCache = false;
    env.useFSCache = true;

    const instance = await KokoroTTS.from_pretrained(spec.hfRepoId!, {
      dtype: "q8",
      device: "cpu",
      progress_callback: (progress: any) => {
        if (signal.aborted) return;
        if (progress?.file && typeof progress.loaded === "number") {
          const total =
            typeof progress.total === "number" && progress.total > 0
              ? progress.total
              : progress.loaded;
          fileProgress.set(progress.file, { loaded: progress.loaded, total });
          let sumLoaded = 0;
          let sumTotal = 0;
          for (const entry of fileProgress.values()) {
            sumLoaded += entry.loaded;
            sumTotal += entry.total;
          }
          const effectiveTotal = Math.max(sumTotal, spec.approxSizeBytes);
          task.downloadedBytes = sumLoaded;
          task.totalBytes = effectiveTotal;
          task.percent = Math.min(95, Math.round((sumLoaded / effectiveTotal) * 100));
        }
      },
    });

    if (signal.aborted) throw new DOMException("Download aborted", "AbortError");

    task.state = "warming";
    await instance.generate("Ready.", { voice: "bm_george" });
    this.ttsInstance = instance;

    await fsp.mkdir(ttsDir, { recursive: true });
    await fsp.writeFile(
      getReadyMarkerPath("tts"),
      JSON.stringify(
        {
          modelId: spec.hfRepoId,
          dtype: "q8",
          completedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );

    task.state = "ready";
    task.percent = 100;
    task.error = undefined;
  }

  private launchModelDownload(id: VoiceModelId): void {
    const task = this.tasks[id];
    if (task.promise) return;
    if ((id === "stt" && this.isSttReady()) || (id === "tts" && this.isTtsReady())) {
      task.state = "ready";
      task.percent = 100;
      return;
    }

    const abortController = new AbortController();
    task.abortController = abortController;
    task.state = "downloading";
    task.downloadedBytes = 0;
    task.totalBytes = SPECS[id].approxSizeBytes;
    task.percent = 0;
    task.error = undefined;

    const runner =
      id === "stt"
        ? this.runSttDownload(task, abortController.signal)
        : this.runTtsDownload(task, abortController.signal);

    task.promise = runner
      .catch((err: any) => {
        if (abortController.signal.aborted || err?.name === "AbortError") {
          task.state = "not_installed";
          task.downloadedBytes = 0;
          task.percent = 0;
          task.error = undefined;
        } else {
          task.state = "error";
          task.error = err?.message || "Download failed";
        }
      })
      .finally(() => {
        task.abortController = undefined;
        task.promise = undefined;
      });
  }

  public async getStatus(): Promise<VoiceModelsStatusSnapshot> {
    const [sttDiskBytes, ttsDiskBytes] = await Promise.all([
      this.getDirectorySizeBytes(getModelDir("stt")),
      this.getDirectorySizeBytes(getModelDir("tts")),
    ]);

    const buildItem = (
      id: VoiceModelId,
      diskBytes: number,
      installedOnDisk: boolean
    ): VoiceModelStatusItem => {
      const spec = SPECS[id];
      const task = this.tasks[id];
      const isBusy = Boolean(task.promise);

      let state: VoiceModelState = task.state;
      let percent = task.percent;
      let downloadedBytes = task.downloadedBytes;
      let totalBytes = task.totalBytes || spec.approxSizeBytes;

      if (!isBusy) {
        if (installedOnDisk) {
          state = "ready";
          percent = 100;
          downloadedBytes = diskBytes || spec.approxSizeBytes;
          totalBytes = diskBytes || spec.approxSizeBytes;
        } else if (task.state !== "error") {
          state = "not_installed";
          percent = 0;
          downloadedBytes = 0;
          totalBytes = spec.approxSizeBytes;
        }
      }

      return {
        id,
        name: spec.name,
        roleLabel: spec.roleLabel,
        quantization: spec.quantization,
        approxSizeBytes: spec.approxSizeBytes,
        state,
        downloadedBytes,
        totalBytes,
        percent,
        diskBytes,
        error: task.error,
      };
    };

    const stt = buildItem("stt", sttDiskBytes, this.isSttReady());
    const tts = buildItem("tts", ttsDiskBytes, this.isTtsReady());

    return {
      supported: true,
      modelsDir: getVoiceModelsDir(),
      platform: process.platform,
      stt,
      tts,
      allReady: stt.state === "ready" && tts.state === "ready",
      anyDownloading:
        stt.state === "downloading" ||
        stt.state === "extracting" ||
        stt.state === "warming" ||
        tts.state === "downloading" ||
        tts.state === "extracting" ||
        tts.state === "warming",
    };
  }

  public async startDownload(target: "stt" | "tts" | "all"): Promise<VoiceModelsStatusSnapshot> {
    if (target === "stt" || target === "all") this.launchModelDownload("stt");
    if (target === "tts" || target === "all") this.launchModelDownload("tts");
    return this.getStatus();
  }

  public async cancelDownload(target: "stt" | "tts" | "all"): Promise<VoiceModelsStatusSnapshot> {
    const ids: VoiceModelId[] = target === "all" ? ["stt", "tts"] : [target];
    for (const id of ids) {
      const task = this.tasks[id];
      if (task.abortController) task.abortController.abort();
      task.state = "not_installed";
      task.downloadedBytes = 0;
      task.percent = 0;
      task.error = undefined;
    }
    return this.getStatus();
  }

  public async removeModel(id: VoiceModelId): Promise<VoiceModelsStatusSnapshot> {
    await this.cancelDownload(id);
    if (id === "stt") {
      this.stopSttServer();
    } else {
      this.ttsInstance = null;
      this.ttsLoadPromise = null;
    }
    await fsp.rm(getModelDir(id), { recursive: true, force: true }).catch(() => {});
    this.tasks[id] = {
      state: "not_installed",
      downloadedBytes: 0,
      totalBytes: SPECS[id].approxSizeBytes,
      percent: 0,
    };
    return this.getStatus();
  }

  private findFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address && typeof address === "object") {
          const port = address.port;
          server.close(() => resolve(port));
        } else {
          server.close(() => reject(new Error("Failed to allocate port")));
        }
      });
    });
  }

  private async waitForHttpReady(port: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, { method: "GET" });
        if (res.status < 500) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("Local Whisper server timed out during startup");
  }

  private async ensureSttServerRunning(marker: SttReadyMarker): Promise<number> {
    if (this.sttProcess && !this.sttProcess.killed && this.sttPort) return this.sttPort;
    if (this.sttStartPromise) return this.sttStartPromise;
    if (!marker.serverBinaryPath) throw new Error("No whisper-server binary found");

    this.sttStartPromise = (async () => {
      const port = await this.findFreePort();
      const threads = Math.max(4, Math.min(8, os.cpus().length - 2));
      const child = spawn(
        marker.serverBinaryPath!,
        [
          "-m",
          marker.modelFile,
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "-t",
          String(threads),
          "-l",
          "en",
          "--no-timestamps",
        ],
        {
          cwd: path.dirname(marker.serverBinaryPath!),
          stdio: "ignore",
          windowsHide: true,
        }
      );

      child.on("exit", () => {
        if (this.sttProcess === child) {
          this.sttProcess = null;
          this.sttPort = null;
        }
      });

      this.sttProcess = child;
      this.sttPort = port;
      await this.waitForHttpReady(port, 25000);
      return port;
    })();

    try {
      return await this.sttStartPromise;
    } finally {
      this.sttStartPromise = null;
    }
  }

  public stopSttServer(): void {
    if (this.sttProcess) {
      try {
        this.sttProcess.kill();
      } catch {}
      this.sttProcess = null;
      this.sttPort = null;
    }
  }

  public async transcribeWavBase64(wavBase64: string): Promise<string> {
    const marker = this.readSttMarker();
    if (!marker) throw new Error("Local STT model is not installed");

    const audioBuffer = Buffer.from(wavBase64, "base64");

    if (marker.serverBinaryPath && fs.existsSync(marker.serverBinaryPath)) {
      const port = await this.ensureSttServerRunning(marker);
      const formData = new FormData();
      formData.append("file", new Blob([new Uint8Array(audioBuffer)], { type: "audio/wav" }), "audio.wav");
      formData.append("temperature", "0.0");
      formData.append("response_format", "json");

      const res = await fetch(`http://127.0.0.1:${port}/inference`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error(`Local whisper-server returned ${res.status}`);
      const payload = (await res.json()) as { text?: string };
      return (payload.text || "").trim();
    }

    if (marker.cliBinaryPath && fs.existsSync(marker.cliBinaryPath)) {
      const tmpFile = path.join(
        os.tmpdir(),
        `lifeos-stt-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`
      );
      await fsp.writeFile(tmpFile, audioBuffer);
      try {
        const threads = Math.max(4, Math.min(8, os.cpus().length - 2));
        const { stdout } = await execFileAsync(
          marker.cliBinaryPath,
          ["-m", marker.modelFile, "-f", tmpFile, "-t", String(threads), "-l", "en", "--no-timestamps", "-nt"],
          { cwd: getSttBinDir(), windowsHide: true }
        );
        return (stdout || "").trim();
      } finally {
        await fsp.unlink(tmpFile).catch(() => {});
      }
    }

    throw new Error("No local whisper binary available");
  }

  private async getOrLoadTtsInstance(): Promise<any> {
    if (this.ttsInstance) return this.ttsInstance;
    if (this.ttsLoadPromise) return this.ttsLoadPromise;

    this.ttsLoadPromise = (async () => {
      const { KokoroTTS, env } = await dynamicImport("kokoro-js");
      const cacheDir = getTtsCacheDir();
      try {
        const { env: hfEnv } = await dynamicImport("@huggingface/transformers");
        if (hfEnv) {
          hfEnv.cacheDir = cacheDir;
          hfEnv.allowLocalModels = true;
          hfEnv.allowRemoteModels = true;
          hfEnv.useBrowserCache = false;
          hfEnv.useFSCache = true;
        }
      } catch {
        // Fall back to kokoro-js env wrapper
      }
      env.cacheDir = cacheDir;
      env.allowLocalModels = true;
      // Keep remote fallback enabled so switching to a newly chosen voice .bin caches it on demand
      env.allowRemoteModels = true;
      env.useBrowserCache = false;
      env.useFSCache = true;

      const instance = await KokoroTTS.from_pretrained(SPECS.tts.hfRepoId!, {
        dtype: "q8",
        device: "cpu",
      });
      this.ttsInstance = instance;
      return instance;
    })();

    try {
      return await this.ttsLoadPromise;
    } finally {
      this.ttsLoadPromise = null;
    }
  }

  public async synthesizeWavBase64(
    text: string,
    voiceId?: string
  ): Promise<{ wavBase64: string; voice: string }> {
    if (!this.isTtsReady()) throw new Error("Local TTS model is not installed");
    const resolvedVoice = resolveKokoroVoice(voiceId);

    const run = this.ttsQueue.then(async () => {
      const tts = await this.getOrLoadTtsInstance();
      const audio = await tts.generate(text, { voice: resolvedVoice });
      const wavRaw = audio.toWav();
      const buffer = Buffer.from(wavRaw instanceof ArrayBuffer ? new Uint8Array(wavRaw) : wavRaw);
      return { wavBase64: buffer.toString("base64"), voice: resolvedVoice };
    });

    this.ttsQueue = run.catch(() => {});
    return run;
  }

  public async warmUpIfReady(): Promise<void> {
    if (this.isTtsReady()) {
      void this.getOrLoadTtsInstance().catch(() => {});
    }
  }

  public shutdown(): void {
    this.stopSttServer();
    this.ttsInstance = null;
    this.ttsLoadPromise = null;
  }
}

export const desktopLocalVoice = new DesktopLocalVoiceEngine();
