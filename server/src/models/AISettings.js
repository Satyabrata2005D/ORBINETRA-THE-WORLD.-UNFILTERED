import mongoose from 'mongoose';

const aiSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'global_ai_controls' },
    aiResearchEnabled: { type: Boolean, default: true },
    autoPublishLowRisk: { type: Boolean, default: false },
    requireHumanReview: { type: Boolean, default: true },
    aiImageGenerationEnabled: { type: Boolean, default: true },
    dailyResearchLimit: { type: Number, default: 100, min: 0, max: 10000 },
    dailyImageLimit: { type: Number, default: 25, min: 0, max: 1000 },
    dailySpendLimitUsd: { type: Number, default: 10, min: 0, max: 1000 },
    maxResearchAttempts: { type: Number, default: 3, min: 1, max: 5 },
    updatedBy: { type: String, default: 'system' }
  },
  { timestamps: true }
);

export const AISettings = mongoose.model('AISettings', aiSettingsSchema);
