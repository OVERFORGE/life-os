import mongoose from "mongoose";

export const REQUIRED_SIM_DB_NAME = "lifeos_simulation";

export const FORBIDDEN_SIM_DB_NAMES: ReadonlySet<string> = new Set([
  "life-os",
  "life_os",
  "lifeos",
  "prod",
  "production",
  "admin",
  "local",
  "config",
  "test",
]);

export const INITIAL_SIM_COLLECTIONS = [
  "simulation_personas",
  "simulation_runs",
  "simulation_day_snapshots",
  "simulation_events",
] as const;

interface SimConnectionCache {
  conn: mongoose.Connection | null;
  promise: Promise<mongoose.Connection> | null;
  uri: string | null;
}

const g = global as any;
if (!g.__lifeosSimMongoose) {
  g.__lifeosSimMongoose = {
    conn: null,
    promise: null,
    uri: null,
  } satisfies SimConnectionCache;
}
const simCached: SimConnectionCache = g.__lifeosSimMongoose;

/**
 * Redacts credentials from any MongoDB connection string for safe logging.
 */
export function sanitizeMongoUri(uri?: string): string {
  if (!uri || !uri.trim()) return "<unset>";
  return uri.replace(/\/\/([^:@]+):([^@]+)@/, "//<redacted>@");
}

/**
 * Extracts the target database name from a mongodb:// or mongodb+srv:// URI.
 */
export function extractSimDbNameFromUri(uri: string): string {
  if (!uri || typeof uri !== "string") return "";
  try {
    const parsed = new URL(uri.trim());
    return (parsed.pathname || "/").replace(/^\//, "").trim();
  } catch {
    return "";
  }
}

/**
 * Fail-closed validator for SIM_MONGODB_URI.
 * Never falls back to MONGODB_URI and refuses any target DB other than `lifeos_simulation`.
 */
export function assertValidSimMongoUri(
  uri: string | undefined,
  prodUri: string | undefined = process.env.MONGODB_URI
): { uri: string; dbName: string } {
  const trimmed = (uri || "").trim();
  if (!trimmed) {
    throw new Error(
      "[SIM_DB_CONFIG_ERROR]: SIM_MONGODB_URI is missing or empty. Refusing to fall back to MONGODB_URI."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `[SIM_DB_CONFIG_ERROR]: SIM_MONGODB_URI is not a valid URI (${sanitizeMongoUri(trimmed)}).`
    );
  }

  if (parsed.protocol !== "mongodb:" && parsed.protocol !== "mongodb+srv:") {
    throw new Error(
      `[SIM_DB_CONFIG_ERROR]: Invalid protocol "${parsed.protocol}" in SIM_MONGODB_URI.`
    );
  }

  const dbName = extractSimDbNameFromUri(trimmed);
  if (!dbName) {
    throw new Error(
      `[SIM_DB_ISOLATION_ERROR]: SIM_MONGODB_URI must explicitly specify database "${REQUIRED_SIM_DB_NAME}".`
    );
  }

  if (FORBIDDEN_SIM_DB_NAMES.has(dbName.toLowerCase())) {
    throw new Error(
      `[SIM_DB_ISOLATION_ERROR]: Refusing to connect simulation database to protected/forbidden database "${dbName}".`
    );
  }

  if (dbName !== REQUIRED_SIM_DB_NAME) {
    throw new Error(
      `[SIM_DB_ISOLATION_ERROR]: Simulation database must be "${REQUIRED_SIM_DB_NAME}", got "${dbName}".`
    );
  }

  const trimmedProd = (prodUri || "").trim();
  if (trimmedProd) {
    if (trimmed === trimmedProd) {
      throw new Error(
        "[SIM_DB_ISOLATION_ERROR]: SIM_MONGODB_URI must not be identical to MONGODB_URI."
      );
    }
    const prodDb = extractSimDbNameFromUri(trimmedProd);
    if (prodDb && prodDb.toLowerCase() === dbName.toLowerCase()) {
      throw new Error(
        `[SIM_DB_ISOLATION_ERROR]: SIM_MONGODB_URI database "${dbName}" collides with MONGODB_URI database "${prodDb}".`
      );
    }
  }

  return { uri: trimmed, dbName };
}

/**
 * Verifies that a Mongoose connection is a dedicated connection (not default mongoose.connection)
 * and is actively connected to `lifeos_simulation`.
 */
export function assertSimConnectionTarget(conn: mongoose.Connection): string {
  if (!conn || conn === mongoose.connection) {
    throw new Error(
      "[SIM_DB_ISOLATION_ERROR]: Simulation operations must use a dedicated Mongoose connection, never default mongoose.connection."
    );
  }
  if (conn.readyState !== 1 || !conn.db) {
    throw new Error(
      "[SIM_DB_ISOLATION_ERROR]: Simulation Mongoose connection is not open."
    );
  }
  const actualDb = conn.db.databaseName;
  if (actualDb !== REQUIRED_SIM_DB_NAME) {
    throw new Error(
      `[SIM_DB_ISOLATION_ERROR]: Connected simulation database "${actualDb}" does not match required "${REQUIRED_SIM_DB_NAME}".`
    );
  }
  return actualDb;
}

/**
 * Guard to call immediately before any simulation write or cleanup operation.
 */
export function assertSafeSimWriteContext(conn: mongoose.Connection): string {
  return assertSimConnectionTarget(conn);
}

/**
 * Connects to the isolated `lifeos_simulation` database using a dedicated Mongoose connection.
 * Never falls back to MONGODB_URI and never triggers production Inngest/Outbox hooks.
 */
export async function connectSimDB(options?: {
  uri?: string;
  serverSelectionTimeoutMS?: number;
}): Promise<mongoose.Connection> {
  const rawUri = options?.uri ?? process.env.SIM_MONGODB_URI;
  const { uri } = assertValidSimMongoUri(rawUri, process.env.MONGODB_URI);

  if (simCached.conn && simCached.conn.readyState === 1 && simCached.uri === uri) {
    assertSimConnectionTarget(simCached.conn);
    return simCached.conn;
  }

  if (simCached.conn && simCached.uri !== uri) {
    await disconnectSimDB();
  }

  if (!simCached.promise || simCached.uri !== uri) {
    simCached.uri = uri;
    simCached.promise = mongoose
      .createConnection(uri, {
        bufferCommands: false,
        serverSelectionTimeoutMS: options?.serverSelectionTimeoutMS ?? 10000,
      })
      .asPromise();
  }

  const conn = await simCached.promise;
  try {
    assertSimConnectionTarget(conn);
  } catch (err) {
    simCached.conn = null;
    simCached.promise = null;
    simCached.uri = null;
    await conn.close().catch(() => {});
    throw err;
  }

  simCached.conn = conn;
  return conn;
}

/**
 * Ensures the initial Simulation Lab collections exist in `lifeos_simulation`.
 */
export async function ensureSimInitialCollections(
  conn: mongoose.Connection
): Promise<string[]> {
  assertSafeSimWriteContext(conn);
  const db = conn.db!;
  const existing = await db.listCollections().toArray();
  const existingNames = new Set(existing.map((c) => c.name));

  for (const name of INITIAL_SIM_COLLECTIONS) {
    if (!existingNames.has(name)) {
      try {
        await db.createCollection(name);
      } catch (err: any) {
        if (err?.code !== 48 && err?.codeName !== "NamespaceExists") {
          throw err;
        }
      }
    }
  }

  const after = await db.listCollections().toArray();
  return after.map((c) => c.name).sort();
}

export function getSimConnection(): mongoose.Connection | null {
  return simCached.conn;
}

/**
 * Closes only the dedicated simulation Mongoose connection. Never closes default mongoose.connection.
 */
export async function disconnectSimDB(): Promise<void> {
  const conn = simCached.conn;
  simCached.conn = null;
  simCached.promise = null;
  simCached.uri = null;
  if (conn && conn !== mongoose.connection) {
    await conn.close().catch(() => {});
  }
}
