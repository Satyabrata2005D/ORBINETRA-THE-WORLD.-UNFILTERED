import mongoose from 'mongoose';

const syncJobSchema = new mongoose.Schema(
  {
    trigger: { type: String, enum: ['startup', 'scheduled', 'manual', 'explorer', 'backfill'], required: true },
    status: { type: String, enum: ['running', 'completed', 'partial', 'failed'], default: 'running' },
    startedAt: { type: Date, required: true, default: Date.now },
    finishedAt: { type: Date },
    durationMs: { type: Number, default: 0 },
    providersUsed: [{ type: String }],
    fetchedCount: { type: Number, default: 0 },
    insertedCount: { type: Number, default: 0 },
    updatedCount: { type: Number, default: 0 },
    skippedDuplicates: { type: Number, default: 0 },
    providerErrors: [
      {
        provider: { type: String },
        source: { type: String },
        message: { type: String }
      }
    ]
  },
  { timestamps: true }
);

syncJobSchema.index({ startedAt: -1 });

export const SyncJob = mongoose.model('SyncJob', syncJobSchema);
