import fs from "fs";
import path from "path";

const DEPRECATED_MODELS = new Set([
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "gemini-2.0-flash",
]);

function applyEnvFile(envPath: string): boolean {
  if (!fs.existsSync(envPath)) return false;
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    const content = raw.replace(/^\uFEFF/, "");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (key === "GROQ_MODEL" && DEPRECATED_MODELS.has(val)) {
        continue;
      }
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
    return true;
  } catch (err) {
    console.warn(`[LifeOS Desktop] Error reading env at "${envPath}":`, err);
    return false;
  }
}

/**
 * Loads environment variables from userData/.env, packaged runtime.env, or dev .env files.
 * Ensures secrets and runtime configuration are available in both dev and packaged Electron.
 */
export function loadRootEnv(userDataDir?: string): void {
  const packagedRuntimeEnv = process.resourcesPath
    ? path.join(process.resourcesPath, "runtime.env")
    : "";

  if (userDataDir) {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const userEnvPath = path.join(userDataDir, ".env");
      if (!fs.existsSync(userEnvPath) && packagedRuntimeEnv && fs.existsSync(packagedRuntimeEnv)) {
        fs.copyFileSync(packagedRuntimeEnv, userEnvPath);
      }
    } catch (err) {
      console.warn("[LifeOS Desktop] Failed to seed userData .env:", err);
    }
  }

  const candidates = [
    userDataDir ? path.join(userDataDir, ".env") : "",
    packagedRuntimeEnv,
    path.resolve(__dirname, "../../../web/.env"),
    path.resolve(process.cwd(), "apps/web/.env"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../.env"),
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(__dirname, "../../../.env"),
    path.resolve(__dirname, "../../../../.env"),
  ].filter(Boolean);

  for (const envPath of candidates) {
    if (applyEnvFile(envPath)) {
      console.log(`[LifeOS Desktop] Loaded environment from "${envPath}"`);
    }
  }
}
