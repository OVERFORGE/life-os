import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  REQUIRED_SIM_DB_NAME,
  INITIAL_SIM_COLLECTIONS,
  sanitizeMongoUri,
  extractSimDbNameFromUri,
  assertValidSimMongoUri,
  assertSimConnectionTarget,
  assertSafeSimWriteContext,
  connectSimDB,
  ensureSimInitialCollections,
  disconnectSimDB,
} from "../../../../apps/web/server/db/simConnection";

describe("Simulation DB Isolation & Fail-Closed Guards", () => {
  let simReplSet: MongoMemoryReplSet | null = null;
  let prodReplSet: MongoMemoryReplSet | null = null;

  afterEach(async () => {
    await disconnectSimDB();
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (simReplSet) {
      await simReplSet.stop();
      simReplSet = null;
    }
    if (prodReplSet) {
      await prodReplSet.stop();
      prodReplSet = null;
    }
  });

  it("1. Fail-closed URI validation never falls back to MONGODB_URI and rejects non-simulation databases", () => {
    const prodUri = "mongodb+srv://produser:prodpass@cluster0.example.net/life-os";

    assert.throws(
      () => assertValidSimMongoUri(undefined, prodUri),
      /SIM_DB_CONFIG_ERROR/
    );
    assert.throws(
      () => assertValidSimMongoUri("   ", prodUri),
      /SIM_DB_CONFIG_ERROR/
    );
    assert.throws(
      () => assertValidSimMongoUri("not-a-valid-uri", prodUri),
      /SIM_DB_CONFIG_ERROR/
    );
    assert.throws(
      () => assertValidSimMongoUri("http://127.0.0.1:27017/lifeos_simulation", prodUri),
      /SIM_DB_CONFIG_ERROR/
    );

    for (const forbidden of [
      "life-os",
      "life_os",
      "lifeos",
      "prod",
      "production",
      "admin",
      "local",
      "config",
      "test",
      "other_db",
    ]) {
      assert.throws(
        () =>
          assertValidSimMongoUri(
            `mongodb+srv://user:pass@cluster0.example.net/${forbidden}`,
            prodUri
          ),
        /SIM_DB_ISOLATION_ERROR/,
        `Expected rejection for DB "${forbidden}"`
      );
    }

    assert.throws(
      () =>
        assertValidSimMongoUri(
          "mongodb+srv://user:pass@cluster0.example.net/lifeos_simulation",
          "mongodb+srv://user:pass@cluster0.example.net/lifeos_simulation"
        ),
      /SIM_DB_ISOLATION_ERROR/
    );

    const validLocal = assertValidSimMongoUri(
      "mongodb://127.0.0.1:27017/lifeos_simulation",
      prodUri
    );
    assert.equal(validLocal.dbName, REQUIRED_SIM_DB_NAME);

    const validSrv = assertValidSimMongoUri(
      "mongodb+srv://simuser:simpass@cluster0.example.net/lifeos_simulation?retryWrites=true",
      prodUri
    );
    assert.equal(validSrv.dbName, REQUIRED_SIM_DB_NAME);
    assert.equal(
      extractSimDbNameFromUri("mongodb+srv://simuser:simpass@cluster0.example.net/lifeos_simulation?w=majority"),
      "lifeos_simulation"
    );
    assert.equal(
      sanitizeMongoUri("mongodb+srv://simuser:secret@cluster0.example.net/lifeos_simulation"),
      "mongodb+srv://<redacted>@cluster0.example.net/lifeos_simulation"
    );
  });

  it("2. Rejects default mongoose.connection and non-lifeos_simulation dedicated connections", async () => {
    simReplSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, dbName: "wrong_sim_db" },
    });
    const wrongUri = simReplSet.getUri("wrong_sim_db");

    await mongoose.connect(wrongUri);
    assert.throws(
      () => assertSimConnectionTarget(mongoose.connection),
      /dedicated Mongoose connection/
    );
    await mongoose.disconnect();

    const wrongConn = await mongoose.createConnection(wrongUri).asPromise();
    try {
      assert.throws(
        () => assertSimConnectionTarget(wrongConn),
        /does not match required "lifeos_simulation"/
      );
    } finally {
      await wrongConn.close();
    }
  });

  it("3. Connects dedicated simConnection to lifeos_simulation without touching default mongoose.connection", async () => {
    prodReplSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, dbName: "life-os" },
    });
    simReplSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, dbName: "lifeos_simulation" },
    });

    const prodUri = prodReplSet.getUri("life-os");
    const simUri = simReplSet.getUri("lifeos_simulation");

    await mongoose.connect(prodUri);
    assert.equal(mongoose.connection.db!.databaseName, "life-os");

    const simConn = await connectSimDB({ uri: simUri });
    assert.notEqual(simConn, mongoose.connection);
    assert.equal(simConn.db!.databaseName, "lifeos_simulation");
    assert.equal(mongoose.connection.db!.databaseName, "life-os");

    const collections = await ensureSimInitialCollections(simConn);
    for (const col of INITIAL_SIM_COLLECTIONS) {
      assert.ok(collections.includes(col), `Expected initial collection ${col}`);
    }

    assert.equal(assertSafeSimWriteContext(simConn), "lifeos_simulation");

    const probeId = `unit_probe_${Date.now()}`;
    const eventsCol = simConn.db!.collection("simulation_events");
    await eventsCol.insertOne({ _id: probeId as any, ok: true });
    const readBack = await eventsCol.findOne({ _id: probeId as any });
    assert.equal(readBack?.ok, true);
    await eventsCol.deleteOne({ _id: probeId as any });
    assert.equal(await eventsCol.countDocuments({ _id: probeId as any }), 0);

    await disconnectSimDB();
    assert.equal(mongoose.connection.readyState, 1, "disconnectSimDB must not close default connection");
  });
});
