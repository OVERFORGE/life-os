/**
 * Offline CredentialVault Migration Script (enc:v1: / legacy plaintext -> enc:v2:)
 *
 * Safely migrates UserProviderConnection records:
 * 1. Always writes a timestamped backup JSON before applying mutations in --execute mode.
 * 2. Defaults to --dry-run (reads & verifies round-trip without modifying the DB).
 * 3. Re-encrypts enc:v1: payloads under the current CREDENTIAL_ENCRYPTION_KEY (enc:v2:)
 *    and strips redundant plaintext preferences.token / preferences.accessToken copies (MOB-SEC-007).
 *
 * Usage:
 *   npx tsx scripts/migrate-credential-vault.ts --dry-run
 *   npx tsx scripts/migrate-credential-vault.ts --execute --backup-dir ./backups
 */

import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import { CredentialVault } from "../packages/execution-kernel/src/shared/CredentialVault";

const SENSITIVE_KEYS = new Set([
  "refreshtoken",
  "refresh_token",
  "clientsecret",
  "client_secret",
  "secret",
  "apikey",
  "api_key",
  "apisecret",
  "api_secret",
  "password",
]);

const REDUNDANT_TOKEN_KEYS = new Set(["token", "accesstoken", "access_token"]);

export interface MigrationSummary {
  scanned: number;
  migratedPayloads: number;
  migratedPrefSecrets: number;
  strippedRedundantPrefTokens: number;
  skippedOrUnchanged: number;
  verifiedRoundTrip: number;
  backupPath: string | null;
}

export async function runCredentialVaultMigration(opts: {
  uri?: string;
  execute: boolean;
  backupDir?: string;
  useExistingConnection?: boolean;
}): Promise<MigrationSummary> {
  if (!process.env.CREDENTIAL_ENCRYPTION_KEY?.trim()) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY must be set before migrating records to enc:v2:"
    );
  }

  let ownConnection = false;
  if (!opts.useExistingConnection) {
    if (!opts.uri) throw new Error("MONGODB_URI is required");
    await mongoose.connect(opts.uri, { serverSelectionTimeoutMS: 8000 });
    ownConnection = true;
  }

  try {
    const col = mongoose.connection.db!.collection("userproviderconnections");
    const docs = await col.find({}).toArray();

    let backupPath: string | null = null;
    if (opts.execute) {
      const dir = opts.backupDir || path.resolve(process.cwd(), "backups");
      fs.mkdirSync(dir, { recursive: true });
      backupPath = path.join(dir, `userproviderconnections_backup_${Date.now()}.json`);
      fs.writeFileSync(backupPath, JSON.stringify(docs, null, 2), "utf8");
    }

    const summary: MigrationSummary = {
      scanned: docs.length,
      migratedPayloads: 0,
      migratedPrefSecrets: 0,
      strippedRedundantPrefTokens: 0,
      skippedOrUnchanged: 0,
      verifiedRoundTrip: 0,
      backupPath,
    };

    for (const doc of docs) {
      const setFields: Record<string, any> = {};
      let modified = false;

      // 1. Migrate primary encryptedTokenPayload (enc:v1: or plaintext -> enc:v2:)
      const rawPayload = doc.encryptedTokenPayload;
      if (typeof rawPayload === "string" && rawPayload.length > 0 && !rawPayload.startsWith("enc:v2:")) {
        const plain = CredentialVault.decrypt(rawPayload);
        const reencrypted = CredentialVault.encrypt(plain);
        if (!reencrypted.startsWith("enc:v2:")) {
          throw new Error("Expected enc:v2: output when CREDENTIAL_ENCRYPTION_KEY is set");
        }
        if (CredentialVault.decrypt(reencrypted) !== plain) {
          throw new Error(`Round-trip verification failed for connection ${doc._id}`);
        }
        setFields.encryptedTokenPayload = reencrypted;
        setFields.keyVersion = 2;
        summary.migratedPayloads++;
        summary.verifiedRoundTrip++;
        modified = true;
      }

      // 2. Migrate sensitive preferences & strip redundant plaintext token mirrors (MOB-SEC-007)
      if (doc.preferences && typeof doc.preferences === "object") {
        const nextPrefs: Record<string, any> = {};
        let prefsChanged = false;
        let recoveredToken: string | null = null;

        for (const [k, v] of Object.entries(doc.preferences as Record<string, any>)) {
          const norm = k.toLowerCase().replace(/[-_]/g, "");
          if (REDUNDANT_TOKEN_KEYS.has(norm)) {
            if (typeof v === "string" && v.trim() && !doc.encryptedTokenPayload && !recoveredToken) {
              recoveredToken = CredentialVault.decrypt(v.trim());
            }
            summary.strippedRedundantPrefTokens++;
            prefsChanged = true;
            continue;
          }

          if (SENSITIVE_KEYS.has(norm) && typeof v === "string" && v.trim()) {
            if (!v.startsWith("enc:v2:")) {
              const plainVal = CredentialVault.decrypt(v.trim());
              const reencVal = CredentialVault.encrypt(plainVal);
              if (CredentialVault.decrypt(reencVal) !== plainVal) {
                throw new Error(`Preference round-trip failed for ${doc._id}:${k}`);
              }
              nextPrefs[k] = reencVal;
              summary.migratedPrefSecrets++;
              summary.verifiedRoundTrip++;
              prefsChanged = true;
              continue;
            }
          }

          nextPrefs[k] = v;
        }

        if (recoveredToken && !setFields.encryptedTokenPayload && !doc.encryptedTokenPayload) {
          setFields.encryptedTokenPayload = CredentialVault.encrypt(recoveredToken);
          setFields.keyVersion = 2;
          summary.migratedPayloads++;
          summary.verifiedRoundTrip++;
        }

        if (prefsChanged) {
          setFields.preferences = nextPrefs;
          modified = true;
        }
      }

      if (modified) {
        if (opts.execute) {
          await col.updateOne({ _id: doc._id }, { $set: setFields });
        }
      } else {
        summary.skippedOrUnchanged++;
      }
    }

    return summary;
  } finally {
    if (ownConnection) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  require("dotenv/config");
  const args = process.argv.slice(2);
  const execute = args.includes("--execute");
  const backupIdx = args.indexOf("--backup-dir");
  const backupDir = backupIdx >= 0 ? args[backupIdx + 1] : undefined;

  runCredentialVaultMigration({
    uri: process.env.MONGODB_URI,
    execute,
    backupDir,
  })
    .then((res) => {
      console.log(execute ? "[EXECUTED]" : "[DRY-RUN]", JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error("Migration aborted:", err.message);
      process.exit(1);
    });
}
