import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  getModelDir,
  getReadyMarkerPath,
  getSttBinDir,
  getSttModelPath,
  getTtsCacheDir,
  getVoiceModelsDir,
  getWhisperRuntimeUrls,
  VOICE_MODEL_REGISTRY,
  type VoiceModelId,
  type VoiceModelState,
} from "./voiceModelRegistry";
import {
  findWhisperBinaries,
  isSttReady,
  isTtsReady,
  setWarmTtsInstance,
  stopSttServer,
  unloadTts,
} from "./localVoiceRuntime";

const execFileAsync = promisify(execFile);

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
  reason?: string;
  modelsDir: string;
  platform: string;
  stt: VoiceModelStatusItem;
  tts: VoiceModelStatusItem;
  allReady: boolean;
  anyDownloading: boolean;
}

function isServerlessReadOnlyEnv(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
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

interface GlobalManagerState {
  tasks: Record<VoiceModelId, ActiveTaskState>;
}

const g = globalThis as unknown as {
  __lifeosVoiceModelManager?: GlobalManagerState;
};

function getManagerState(): GlobalManagerState {
  if (!g.__lifeosVoiceModelManager) {
    g.__lifeosVoiceModelManager = {
      tasks: {
        stt: {
          state: "not_installed",
          downloadedBytes: 0,
          totalBytes: VOICE_MODEL_REGISTRY.stt.approxSizeBytes,
          percent: 0,
        },
        tts: {
          state: "not_installed",
          downloadedBytes: 0,
          totalBytes: VOICE_MODEL_REGISTRY.tts.approxSizeBytes,
          percent: 0,
        },
      },
    };
  }
  return g.__lifeosVoiceModelManager;
}

async function getDirectorySizeBytes(dirPath: string): Promise<number> {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = await fsp.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await getDirectorySizeBytes(full);
    } else if (entry.isFile()) {
      const stat = await fsp.stat(full).catch(() => null);
      if (stat) total += stat.size;
    }
  }
  return total;
}

async function downloadFileWithProgress(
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

  const contentLengthHeader = response.headers.get("content-length");
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  const fileStream = fs.createWriteStream(partPath);
  const reader = response.body.getReader();
  let downloadedBytes = 0;
  let lastReportAt = 0;

  try {
    while (true) {
      if (signal.aborted) {
        throw new DOMException("Download aborted", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        downloadedBytes += value.byteLength;
        const canContinue = fileStream.write(value);
        if (!canContinue) {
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
    } catch {
      // Ignore stream close errors
    }
    await fsp.unlink(partPath).catch(() => {});
    throw err;
  }
}

async function extractArchive(archivePath: string, destDir: string, archiveType: "zip" | "tar.gz"): Promise<void> {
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

async function runSttDownload(task: ActiveTaskState, signal: AbortSignal): Promise<void> {
  const spec = VOICE_MODEL_REGISTRY.stt;
  const sttDir = getModelDir("stt");
  const binDir = getSttBinDir();
  const modelPath = getSttModelPath();
  await fsp.mkdir(sttDir, { recursive: true });

  const existingBins = await findWhisperBinaries(binDir);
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
      await downloadFileWithProgress(runtimeInfo.primary, archivePath, signal, updateRuntimeProgress);
    } catch (primaryErr) {
      if (signal.aborted || !runtimeInfo.fallback) throw primaryErr;
      await downloadFileWithProgress(runtimeInfo.fallback, archivePath, signal, updateRuntimeProgress);
    }

    task.state = "extracting";
    await extractArchive(archivePath, binDir, runtimeInfo.archiveType);
    await fsp.unlink(archivePath).catch(() => {});
  }

  task.state = "downloading";
  const hasModelAlready = fs.existsSync(modelPath) && (await fsp.stat(modelPath)).size > 400_000_000;
  if (!hasModelAlready) {
    await downloadFileWithProgress(spec.modelUrl!, modelPath, signal, (dl, tot) => {
      const modelTot = tot || spec.approxSizeBytes;
      const combinedDl = (needsRuntime ? runtimeDownloaded : 0) + dl;
      const combinedTot = (needsRuntime ? runtimeTotal : 0) + modelTot;
      task.downloadedBytes = combinedDl;
      task.totalBytes = combinedTot;
      task.percent = Math.min(99, Math.round((combinedDl / combinedTot) * 100));
    });
  }

  const bins = await findWhisperBinaries(binDir);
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

async function runTtsDownload(task: ActiveTaskState, signal: AbortSignal): Promise<void> {
  const spec = VOICE_MODEL_REGISTRY.tts;
  const ttsDir = getModelDir("tts");
  const cacheDir = getTtsCacheDir();
  await fsp.mkdir(cacheDir, { recursive: true });

  task.state = "downloading";
  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const { KokoroTTS, env } = await import("kokoro-js");
  const hfEnv = env as unknown as Record<string, unknown>;
  hfEnv.cacheDir = cacheDir;
  hfEnv.allowLocalModels = true;
  hfEnv.allowRemoteModels = true;
  hfEnv.useBrowserCache = false;
  hfEnv.useFSCache = true;

  const instance = await KokoroTTS.from_pretrained(spec.hfRepoId!, {
    dtype: spec.dtype || "q8",
    device: "cpu",
    progress_callback: (progress: any) => {
      if (signal.aborted) return;
      if (progress?.file && typeof progress.loaded === "number") {
        const total = typeof progress.total === "number" && progress.total > 0 ? progress.total : progress.loaded;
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

  if (signal.aborted) {
    throw new DOMException("Download aborted", "AbortError");
  }

  // Warm default British voice so voice embedding is cached offline too
  task.state = "warming";
  await instance.generate("Ready.", { voice: (spec.defaultVoice || "bm_george") as "bm_george" });
  setWarmTtsInstance(instance);

  await fsp.mkdir(ttsDir, { recursive: true });
  await fsp.writeFile(
    getReadyMarkerPath("tts"),
    JSON.stringify(
      {
        modelId: spec.hfRepoId,
        dtype: spec.dtype || "q8",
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

function launchModelDownload(id: VoiceModelId): void {
  const manager = getManagerState();
  const task = manager.tasks[id];

  if (task.promise) return;
  if ((id === "stt" && isSttReady()) || (id === "tts" && isTtsReady())) {
    task.state = "ready";
    task.percent = 100;
    return;
  }

  const abortController = new AbortController();
  task.abortController = abortController;
  task.state = "downloading";
  task.downloadedBytes = 0;
  task.totalBytes = VOICE_MODEL_REGISTRY[id].approxSizeBytes;
  task.percent = 0;
  task.error = undefined;

  const runner = id === "stt" ? runSttDownload(task, abortController.signal) : runTtsDownload(task, abortController.signal);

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

export async function getVoiceModelsStatus(): Promise<VoiceModelsStatusSnapshot> {
  if (isServerlessReadOnlyEnv()) {
    const buildUnsupported = (id: VoiceModelId): VoiceModelStatusItem => {
      const spec = VOICE_MODEL_REGISTRY[id];
      return {
        id,
        name: spec.name,
        roleLabel: spec.roleLabel,
        quantization: spec.quantization,
        approxSizeBytes: spec.approxSizeBytes,
        state: "not_installed",
        downloadedBytes: 0,
        totalBytes: spec.approxSizeBytes,
        percent: 0,
        diskBytes: 0,
      };
    };
    return {
      supported: false,
      reason: "desktop_required",
      modelsDir: "Desktop app only",
      platform: process.platform,
      stt: buildUnsupported("stt"),
      tts: buildUnsupported("tts"),
      allReady: false,
      anyDownloading: false,
    };
  }

  const manager = getManagerState();
  const [sttDiskBytes, ttsDiskBytes] = await Promise.all([
    getDirectorySizeBytes(getModelDir("stt")),
    getDirectorySizeBytes(getModelDir("tts")),
  ]);

  const buildItem = (id: VoiceModelId, diskBytes: number, installedOnDisk: boolean): VoiceModelStatusItem => {
    const spec = VOICE_MODEL_REGISTRY[id];
    const task = manager.tasks[id];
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

  const stt = buildItem("stt", sttDiskBytes, isSttReady());
  const tts = buildItem("tts", ttsDiskBytes, isTtsReady());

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

export async function startVoiceModelDownload(target: "stt" | "tts" | "all"): Promise<VoiceModelsStatusSnapshot> {
  if (isServerlessReadOnlyEnv()) {
    throw new Error("Local voice models require the LifeOS Desktop app.");
  }
  if (target === "stt" || target === "all") launchModelDownload("stt");
  if (target === "tts" || target === "all") launchModelDownload("tts");
  return getVoiceModelsStatus();
}

export async function cancelVoiceModelDownload(target: "stt" | "tts" | "all"): Promise<VoiceModelsStatusSnapshot> {
  const manager = getManagerState();
  const ids: VoiceModelId[] = target === "all" ? ["stt", "tts"] : [target];
  for (const id of ids) {
    const task = manager.tasks[id];
    if (task.abortController) {
      task.abortController.abort();
    }
    task.state = "not_installed";
    task.downloadedBytes = 0;
    task.percent = 0;
    task.error = undefined;
  }
  return getVoiceModelsStatus();
}

export async function removeVoiceModel(id: VoiceModelId): Promise<VoiceModelsStatusSnapshot> {
  await cancelVoiceModelDownload(id);
  if (id === "stt") {
    stopSttServer();
  } else {
    unloadTts();
  }
  await fsp.rm(getModelDir(id), { recursive: true, force: true }).catch(() => {});
  const manager = getManagerState();
  manager.tasks[id] = {
    state: "not_installed",
    downloadedBytes: 0,
    totalBytes: VOICE_MODEL_REGISTRY[id].approxSizeBytes,
    percent: 0,
  };
  return getVoiceModelsStatus();
}
