import mongoose from 'mongoose';

const providerStatusSchema = new mongoose.Schema(
  {
    providerId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    kind: { type: String, enum: ['rss', 'aggregator_api', 'publisher_api', 'telemetry_api', 'ai_research', 'ai_image'], required: true },
    configured: { type: Boolean, default: false },
    status: { type: String, enum: ['healthy', 'degraded', 'unconfigured', 'rate_limited', 'auth_error'], default: 'unconfigured' },
    docsUrl: { type: String, default: '' },
    dailyLimit: { type: Number, default: 0 },
    requestsToday: { type: Number, default: 0 },
    quotaDate: { type: String, default: '' },
    onDemandRequestsToday: { type: Number, default: 0 },
    onDemandQuotaDate: { type: String, default: '' },
    quotaRemaining: { type: Number, default: null },
    lastHttpStatus: { type: Number, default: null },
    lastSuccessfulCountry: { type: String, uppercase: true, trim: true, default: '' },
    lastSuccessfulCountryAt: { type: Date },
    lastSuccessAt: { type: Date },
    lastAttemptAt: { type: Date },
    lastErrorAt: { type: Date },
    lastErrorMessage: { type: String, default: '' },
    totalSynced: { type: Number, default: 0 },
    notes: { type: String, default: '' },
    availableTokens: { type: Number, default: null },
    usedTokens: { type: Number, default: null },
    streamCursor: {
      newsUri: { type: String, default: '' },
      blogUri: { type: String, default: '' },
      eventNewsUri: { type: String, default: '' },
      eventBlogUri: { type: String, default: '' }
    }
  },
  { timestamps: true }
);

export const ProviderStatus = mongoose.model('ProviderStatus', providerStatusSchema);
