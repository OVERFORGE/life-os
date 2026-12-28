import mongoose from "mongoose";

const WebSearchCacheSchema = new mongoose.Schema(
  {
    queryHash: { type: String, required: true, unique: true, index: true },
    normalizedQuery: { type: String, required: true },
    intentType: {
      type: String,
      enum: ["evergreen", "live"],
      default: "evergreen",
    },
    providerUsed: { type: String, required: true },
    coverageStatus: {
      type: String,
      enum: ["VERIFIED_WEB", "INSUFFICIENT_EVIDENCE", "SEARCH_UNAVAILABLE"],
      default: "VERIFIED_WEB",
    },
    summary: { type: String },
    sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
    fetchedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: false }
);

export const WebSearchCache =
  mongoose.models.WebSearchCache || mongoose.model("WebSearchCache", WebSearchCacheSchema);
