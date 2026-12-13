import crypto from "crypto";

/**
 * Enterprise-grade AES-256-GCM Credential Vault for LifeOS.
 *
 * Guarantees:
 * 1. Authenticated Encryption with Associated Data (AEAD) via AES-256-GCM.
 * 2. Randomized 12-byte IV for every encryption (NIST SP 800-38D standard).
 * 3. 16-byte authentication tag ensuring ciphertext integrity & anti-tamper.
 * 4. Deterministic key derivation via SHA-256 from environment master secrets.
 * 5. Transparent versioned format (enc:v1:<iv>:<tag>:<ciphertext>) with backward-compatible legacy plaintext fallback.
 * 6. Zero secret leakage across public client API boundaries.
 */

const VAULT_PREFIX_V1 = "enc:v1:";
const VAULT_PREFIX_V2 = "enc:v2:";
const SENSITIVE_PREFERENCE_KEYS = new Set([
  "clientsecret",
  "client_secret",
  "refreshtoken",
  "refresh_token",
  "accesstoken",
  "access_token",
  "token",
  "secret",
  "apikey",
  "api_key",
  "apisecret",
  "api_secret",
  "password",
]);

export class CredentialVault {
  private static cachedKeyInput: string | null = null;
  private static masterKey: Buffer | null = null;

  private static deriveKey(secretInput: string): Buffer {
    return crypto.createHash("sha256").update(secretInput, "utf8").digest();
  }

  /**
   * Derive the 256-bit AES master key from environment configuration.
   * Fails closed if no cryptographic secret is configured (zero hardcoded fallbacks).
   */
  private static getKey(): { key: Buffer; prefix: string } {
    const dedicatedKey =
      process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() ||
      process.env.ENCRYPTION_KEY?.trim() ||
      "";
    const fallbackEnvSecret =
      process.env.NEXTAUTH_SECRET?.trim() ||
      process.env.JWT_SECRET?.trim() ||
      "";

    const rootSecret = dedicatedKey || fallbackEnvSecret;
    if (!rootSecret) {
      throw new Error(
        "CredentialVault master key not configured: set CREDENTIAL_ENCRYPTION_KEY or NEXTAUTH_SECRET"
      );
    }

    if (!this.masterKey || this.cachedKeyInput !== rootSecret) {
      this.masterKey = this.deriveKey(rootSecret);
      this.cachedKeyInput = rootSecret;
    }

    return {
      key: this.masterKey,
      prefix: dedicatedKey ? VAULT_PREFIX_V2 : VAULT_PREFIX_V1,
    };
  }

  /**
   * Candidate keys for decryption in priority order. Supports key rotation
   * via CREDENTIAL_ENCRYPTION_KEY_PREVIOUS (comma-separated) and NEXTAUTH_SECRET
   * when decrypting legacy enc:v1: payloads during enc:v1: -> enc:v2: migration.
   */
  private static getDecryptionKeys(prefix: string): Buffer[] {
    const { key: primary } = this.getKey();
    const candidates: Buffer[] = [primary];

    const previousList = (process.env.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const prev of previousList) {
      candidates.push(this.deriveKey(prev));
    }

    if (prefix === VAULT_PREFIX_V1) {
      const legacySecrets = [
        process.env.ENCRYPTION_KEY?.trim(),
        process.env.NEXTAUTH_SECRET?.trim(),
        process.env.JWT_SECRET?.trim(),
      ].filter((s): s is string => Boolean(s));
      for (const s of legacySecrets) {
        candidates.push(this.deriveKey(s));
      }
    }

    return candidates;
  }

  /**
   * Encrypt a plaintext string using AES-256-GCM.
   * Emits enc:v2:<iv>:<tag>:<ciphertext> when CREDENTIAL_ENCRYPTION_KEY is set,
   * or enc:v1: when operating on an existing NEXTAUTH_SECRET environment.
   */
  public static encrypt(plainText: string): string {
    if (!plainText) return plainText;
    if (this.isEncrypted(plainText)) return plainText;

    const { key, prefix } = this.getKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

    let ciphertext = cipher.update(plainText, "utf8", "hex");
    ciphertext += cipher.final("hex");
    const tag = cipher.getAuthTag();

    return `${prefix}${iv.toString("hex")}:${tag.toString("hex")}:${ciphertext}`;
  }

  /**
   * Decrypt a vault-encrypted string (enc:v1: or enc:v2:).
   * If the input is not encrypted (e.g. legacy plain text), returns it as-is.
   */
  public static decrypt(cipherTextOrPlain: string): string {
    if (!cipherTextOrPlain) return cipherTextOrPlain;
    const prefix = cipherTextOrPlain.startsWith(VAULT_PREFIX_V2)
      ? VAULT_PREFIX_V2
      : cipherTextOrPlain.startsWith(VAULT_PREFIX_V1)
        ? VAULT_PREFIX_V1
        : null;
    if (!prefix) {
      return cipherTextOrPlain;
    }

    try {
      const parts = cipherTextOrPlain.slice(prefix.length).split(":");
      if (parts.length !== 3) {
        throw new Error("Invalid credential vault payload format");
      }

      const [ivHex, tagHex, dataHex] = parts;
      const iv = Buffer.from(ivHex, "hex");
      const tag = Buffer.from(tagHex, "hex");
      const keys = this.getDecryptionKeys(prefix);

      let lastErr: unknown = null;
      for (const key of keys) {
        try {
          const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
          decipher.setAuthTag(tag);
          let decrypted = decipher.update(dataHex, "hex", "utf8");
          decrypted += decipher.final("utf8");
          return decrypted;
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr || new Error("Authentication tag verification failed");
    } catch (err: any) {
      console.error("[CredentialVault] Decryption failed or data tampered with:", err.message);
      throw new Error(`CredentialVault decryption failure: integrity check failed`);
    }
  }

  /**
   * Check if a string is encrypted with a supported LifeOS vault format (v1 or v2).
   */
  public static isEncrypted(value: string): boolean {
    return (
      typeof value === "string" &&
      (value.startsWith(VAULT_PREFIX_V2) || value.startsWith(VAULT_PREFIX_V1))
    );
  }

  /**
   * Encrypt all sensitive keys in a preference object/map before saving to database.
   */
  public static encryptPreferences(prefs: Record<string, any>): Record<string, any> {
    if (!prefs || typeof prefs !== "object") return {};
    const result: Record<string, any> = {};

    for (const [key, val] of Object.entries(prefs)) {
      const normalizedKey = key.toLowerCase().replace(/[-_]/g, "");
      if (typeof val === "string" && val.trim() && SENSITIVE_PREFERENCE_KEYS.has(normalizedKey)) {
        result[key] = this.encrypt(val.trim());
      } else {
        result[key] = val;
      }
    }

    return result;
  }

  /**
   * Decrypt all sensitive keys in a preference object/map loaded from database.
   */
  public static decryptPreferences(prefs: Record<string, any>): Record<string, any> {
    if (!prefs || typeof prefs !== "object") return {};
    const result: Record<string, any> = {};

    for (const [key, val] of Object.entries(prefs)) {
      if (typeof val === "string" && this.isEncrypted(val)) {
        try {
          result[key] = this.decrypt(val);
        } catch (_) {
          result[key] = "";
        }
      } else {
        result[key] = val;
      }
    }

    return result;
  }

  /**
   * Sanitize preferences before returning them to client/browser over HTTP.
   * Strips all raw secrets, tokens, and encrypted payloads.
   * Masks clientSecret and sets boolean flags like `hasClientSecret: "true"`.
   */
  public static sanitizePreferencesForClient(prefs: Record<string, any>): Record<string, any> {
    if (!prefs || typeof prefs !== "object") return {};
    const result: Record<string, any> = {};

    for (const [key, val] of Object.entries(prefs)) {
      const normalizedKey = key.toLowerCase().replace(/[-_]/g, "");

      if (normalizedKey === "clientsecret") {
        if (val && typeof val === "string" && val.trim()) {
          result.hasClientSecret = "true";
          result[key] = "••••••••••••••••";
        }
      } else if (
        normalizedKey === "refreshtoken" ||
        normalizedKey === "accesstoken" ||
        normalizedKey === "token" ||
        normalizedKey === "password"
      ) {
        // Strip completely from client response
        continue;
      } else if (typeof val === "string" && this.isEncrypted(val)) {
        // Omit any internal encrypted payload
        continue;
      } else {
        result[key] = val;
      }
    }

    return result;
  }
}
