/**
 * InMemoryAuditStore.ts
 *
 * Reusable isolated in-memory implementation of the subset of Mongoose model
 * methods consumed by KernelCapabilityService (auditModel / receiptModel).
 * Used strictly in isolated replay, simulation, and unit test harnesses so
 * zero writes ever touch production MongoDB collections.
 */

export class InMemoryKernelCollection {
  public readonly docs = new Map<string, any>();

  private keyFor(filter: Record<string, any>): string {
    if (filter.idempotencyKey) {
      return `${filter.userId || ""}:${filter.idempotencyKey}`;
    }
    if (filter.receiptId) {
      return String(filter.receiptId);
    }
    return JSON.stringify(filter);
  }

  private matches(doc: any, filter: Record<string, any>): boolean {
    for (const [k, v] of Object.entries(filter || {})) {
      if (doc[k] !== v) return false;
    }
    return true;
  }

  async findOne(filter: Record<string, any>): Promise<any | null> {
    for (const doc of this.docs.values()) {
      if (this.matches(doc, filter)) {
        return { ...doc };
      }
    }
    return null;
  }

  async create(doc: Record<string, any>): Promise<any> {
    const key = doc.idempotencyKey
      ? `${doc.userId || ""}:${doc.idempotencyKey}`
      : doc.receiptId
        ? String(doc.receiptId)
        : `doc_${this.docs.size + 1}`;
    const stored = { ...doc, _id: doc._id || key };
    this.docs.set(key, stored);
    return { ...stored };
  }

  async findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    opts?: { upsert?: boolean; new?: boolean; returnDocument?: string }
  ): Promise<any | null> {
    let existingKey: string | undefined;
    let existingDoc: any | undefined;
    for (const [k, doc] of this.docs.entries()) {
      if (this.matches(doc, filter)) {
        existingKey = k;
        existingDoc = doc;
        break;
      }
    }

    if (!existingDoc && !opts?.upsert) {
      return null;
    }

    const base = existingDoc ? { ...existingDoc } : { ...filter };
    const setFields = update?.$set || (!update?.$setOnInsert ? update : {});
    const setOnInsertFields = !existingDoc ? update?.$setOnInsert || {} : {};
    const merged = { ...base, ...setOnInsertFields, ...setFields };
    const key = existingKey || this.keyFor(merged);
    merged._id = merged._id || key;
    this.docs.set(key, merged);
    return { ...merged };
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>): Promise<{ modifiedCount: number }> {
    const res = await this.findOneAndUpdate(filter, update, { upsert: false });
    return { modifiedCount: res ? 1 : 0 };
  }

  clear(): void {
    this.docs.clear();
  }
}
