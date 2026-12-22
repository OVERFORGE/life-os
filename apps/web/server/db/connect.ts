import mongoose from "mongoose";
import { bootstrapInngestHooks } from "@/server/inngest/bootstrapHooks";
import { bootstrapKernelBindings } from "@/server/db/bootstrapKernelBindings";

let cached = (global as any).mongoose;

if (!cached) {
  cached = (global as any).mongoose = { conn: null, promise: null };
}

export async function connectDB() {
  const MONGODB_URI = process.env.MONGODB_URI;

  if (!MONGODB_URI) {
    throw new Error("Please define the MONGODB_URI environment variable");
  }
  if (cached.conn) {
    bootstrapKernelBindings();
    bootstrapInngestHooks();
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGODB_URI, {
      bufferCommands: false,
      maxPoolSize: 20,
      minPoolSize: 2,
      maxIdleTimeMS: 60_000,
      serverSelectionTimeoutMS: 5_000,
    });
  }

  cached.conn = await cached.promise;
  bootstrapKernelBindings();
  bootstrapInngestHooks();
  return cached.conn;
}
