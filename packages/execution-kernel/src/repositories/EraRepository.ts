import mongoose from "mongoose";

export interface EraData {
  _id?: string;
  userId: string;
  name: string;
  startDate: string;
  endDate?: string;
  focusDomain?: string;
  status: "active" | "completed";
}

export class EraRepository {
  private static instance: EraRepository;
  private eraModel?: any;

  constructor(deps?: { eraModel?: any }) {
    this.eraModel = deps?.eraModel;
  }

  static getInstance(): EraRepository {
    if (!EraRepository.instance) {
      EraRepository.instance = new EraRepository();
    }
    return EraRepository.instance;
  }

  async findActiveEra(userId: string): Promise<EraData | null> {
    try {
      const EraModel = this.eraModel || mongoose.models.LifeEra || mongoose.models.Era;
      if (!EraModel) return null;

      const doc = (await EraModel.findOne({
        userId,
        $or: [{ toDate: null }, { status: "active" }],
      })
        .sort({ fromDate: -1, createdAt: -1 })
        .lean()) as any;
      if (!doc) return null;

      return {
        _id: doc._id ? String(doc._id) : undefined,
        userId: String(doc.userId),
        name: doc.name || doc.title || "Active Era",
        startDate: doc.startDate || doc.fromDate || "",
        endDate: doc.endDate || doc.toDate || undefined,
        focusDomain: doc.focusDomain || doc.dominantState,
        status: doc.status || (doc.toDate === null || doc.toDate === undefined ? "active" : "completed"),
      };
    } catch (error) {
      return null;
    }
  }
}
