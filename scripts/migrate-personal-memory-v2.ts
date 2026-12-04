import * as crypto from "node:crypto";
import mongoose from "mongoose";
import { PersonalMemory } from "../apps/web/server/db/models/PersonalMemory";
import { MemorySourceRecord } from "../apps/web/server/db/models/MemorySourceRecord";
import { MemoryEntityModel } from "../apps/web/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "../apps/web/server/db/models/MemoryEdgeModel";
import { RelationshipModel } from "../apps/web/server/db/models/RelationshipModel";
import {
  MemoryTimelineProjectionService,
  generateId,
} from "../packages/execution-kernel/src/index";

export interface MigrationReport {
  dryRun: boolean;
  scannedMemories: number;
  upgradedMemories: number;
  sourceStubsCreated: number;
  vectorsCleaned: number;
  mockEmbeddingsFlagged: number;
  relationshipsMigrated: number;
  projectionsRebuilt: number;
}

function sha256Lower(text: string): string {
  return crypto
    .createHash("sha256")
    .update((text || "").trim().toLowerCase())
    .digest("hex");
}

function mapEpistemicKind(memoryType?: string): string {
  switch (memoryType) {
    case "episodic_event":
      return "episode";
    case "behavioral_pattern":
      return "pattern";
    case "goal_intelligence":
      return "goal_context";
    case "incident":
    case "intervention":
      return "episode";
    default:
      return "fact";
  }
}

export async function runPersonalMemoryV2Migration(options: {
  dryRun: boolean;
  batchSize?: number;
  userId?: string;
}): Promise<MigrationReport> {
  const dryRun = Boolean(options.dryRun);
  const batchSize = Math.max(10, Math.min(options.batchSize ?? 100, 500));

  const report: MigrationReport = {
    dryRun,
    scannedMemories: 0,
    upgradedMemories: 0,
    sourceStubsCreated: 0,
    vectorsCleaned: 0,
    mockEmbeddingsFlagged: 0,
    relationshipsMigrated: 0,
    projectionsRebuilt: 0,
  };

  const baseFilter: Record<string, any> = {
    $or: [
      { schemaVersion: { $ne: 2 } },
      { schemaVersion: { $exists: false } },
      { memoryId: { $exists: false } },
      { memoryId: null },
      { memoryId: "" },
      { sourceRecordId: { $exists: false } },
      { embeddingModel: "deterministic-mock-v1" },
    ],
  };
  if (options.userId) {
    baseFilter.userId = mongoose.Types.ObjectId.isValid(options.userId)
      ? new mongoose.Types.ObjectId(options.userId)
      : options.userId;
  }

  const affectedUsers = new Set<string>();
  let lastId: any = null;

  while (true) {
    const pageFilter = lastId ? { ...baseFilter, _id: { $gt: lastId } } : baseFilter;
    const docs = await PersonalMemory.find(pageFilter).sort({ _id: 1 }).limit(batchSize).lean();
    if (docs.length === 0) break;

    for (const doc of docs as any[]) {
      report.scannedMemories++;
      lastId = doc._id;
      const uid = String(doc.userId);
      affectedUsers.add(uid);

      const updates: Record<string, any> = {};
      if (!doc.memoryId) {
        updates.memoryId = generateId("mem");
      }
      if (doc.schemaVersion !== 2) {
        updates.schemaVersion = 2;
        updates.epistemicKind = doc.epistemicKind || mapEpistemicKind(doc.memoryType);
        updates.learnedAt = doc.learnedAt || doc.firstObservedAt || doc.createdAt || new Date();
        updates.txFrom = doc.txFrom || doc.createdAt || doc.firstObservedAt || new Date();
        if (doc.txTo === undefined) updates.txTo = doc.validTo ?? null;
        updates.version = doc.version ?? 1;
        updates.sourceStatus = doc.sourceStatus || "intact";
      }

      if (
        Array.isArray(doc.embedding384) &&
        doc.embedding384.length === 384 &&
        Array.isArray(doc.embedding) &&
        doc.embedding.length === 384
      ) {
        updates.embedding = [];
        report.vectorsCleaned++;
      }

      if (doc.embeddingModel === "deterministic-mock-v1" && doc.embeddingStatus !== "PENDING_EMBEDDING") {
        updates.embeddingStatus = "PENDING_EMBEDDING";
        report.mockEmbeddingsFlagged++;
      }

      if (!doc.sourceRecordId) {
        const excerpt = String(doc.content || doc.summary || "Migrated personal memory");
        const contentHash = sha256Lower(excerpt);
        if (!dryRun) {
          const sourceRecordId = generateId("msrc");
          await MemorySourceRecord.create({
            sourceRecordId,
            userId: doc.userId,
            sourceKind: "legacy_migrated",
            sourceRefId: doc.memoryId || updates.memoryId || String(doc._id),
            excerpt,
            occurredAt: doc.firstObservedAt || doc.createdAt || new Date(),
            learnedAt: doc.createdAt || new Date(),
            privacyTier: doc.privacyTier || "normal",
            contentHash,
          });
          updates.sourceRecordId = sourceRecordId;
          updates.sourceQuote = doc.sourceQuote || excerpt.slice(0, 300);
        }
        report.sourceStubsCreated++;
      }

      if (Object.keys(updates).length > 0) {
        if (!dryRun) {
          await PersonalMemory.updateOne({ _id: doc._id }, { $set: updates });
        }
        report.upgradedMemories++;
      }
    }

    if (docs.length < batchSize) break;
  }

  // Migrate RelationshipModel rows -> MemoryEntityModel + MemoryEdgeModel
  const relFilter: Record<string, any> = options.userId ? { userId: options.userId } : {};
  const relDocs = await RelationshipModel.find(relFilter).lean();
  for (const rel of relDocs as any[]) {
    const uidStr = String(rel.userId);
    if (!mongoose.Types.ObjectId.isValid(uidStr)) continue;
    const uidObj = new mongoose.Types.ObjectId(uidStr);
    const displayName = String(rel.name || "").trim();
    if (!displayName) continue;

    affectedUsers.add(uidStr);
    const normalizedName = displayName.toLowerCase();
    const existingEnt = await MemoryEntityModel.findOne({
      userId: uidObj,
      normalizedName,
      kind: "person",
    }).lean();

    if (!existingEnt) {
      report.relationshipsMigrated++;
      if (!dryRun) {
        const personEntityId = generateId("ment");
        const selfEntityId = `self_${uidStr}`;
        await MemoryEntityModel.findOneAndUpdate(
          { userId: uidObj, entityId: selfEntityId },
          {
            $setOnInsert: {
              userId: uidObj,
              entityId: selfEntityId,
              kind: "person",
              displayName: "Self",
              normalizedName: "self",
              schemaVersion: 2,
            },
          },
          { upsert: true, new: true }
        );
        await MemoryEntityModel.create({
          userId: uidObj,
          entityId: personEntityId,
          kind: "person",
          displayName,
          normalizedName,
          summary: rel.notes || rel.role,
          schemaVersion: 2,
        });
        await MemoryEdgeModel.create({
          edgeId: generateId("medge"),
          userId: uidObj,
          fromEntityId: selfEntityId,
          toEntityId: personEntityId,
          relationType: String(rel.role || "contact").toLowerCase().replace(/\s+/g, "_"),
          label: rel.role || "Contact",
          validFrom: rel.createdAt || new Date(),
          validTo: null,
          txFrom: new Date(),
          txTo: null,
          lifecycleStatus: "active",
        });
      }
    }
  }

  if (!dryRun) {
    const timelineSvc = MemoryTimelineProjectionService.getInstance();
    for (const uid of affectedUsers) {
      await timelineSvc.rebuildMemoryProjections(uid);
      report.projectionsRebuilt++;
    }
  }

  return report;
}

if (process.argv[1] && process.argv[1].endsWith("migrate-personal-memory-v2.ts")) {
  (async () => {
    const dryRun = process.argv.includes("--dry-run");
    const batchArg = process.argv.find((a) => a.startsWith("--batch-size="));
    const userArg = process.argv.find((a) => a.startsWith("--user-id="));
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      console.error("MONGODB_URI environment variable is required");
      process.exit(1);
    }
    await mongoose.connect(uri);
    const report = await runPersonalMemoryV2Migration({
      dryRun,
      batchSize: batchArg ? Number(batchArg.split("=")[1]) : 100,
      userId: userArg ? userArg.split("=")[1] : undefined,
    });
    console.log(JSON.stringify(report, null, 2));
    await mongoose.disconnect();
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
