import mongoose from 'mongoose';

const stageEntrySchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'running', 'completed', 'partial', 'skipped', 'failed', 'blocked'],
      default: 'pending'
    },
    detail: { type: String, default: '' },
    startedAt: { type: Date },
    finishedAt: { type: Date }
  },
  { _id: false }
);

const aiResearchJobSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, unique: true, index: true },
    dedupKey: { type: String, required: true, index: true },
    trigger: {
      type: String,
      enum: ['archive_fallback', 'admin_manual', 'editor_manual', 'scheduled_enrichment', 'api_request', 'regression_test'],
      default: 'api_request'
    },
    triggeredBy: { type: String, default: 'system' },
    status: {
      type: String,
      enum: [
        'QUEUED',
        'NEWS_PROVIDER_SEARCH',
        'OPENAI_RESEARCH',
        'GEMINI_RESEARCH',
        'VERIFYING',
        'ARTICLE_GENERATING',
        'IMAGE_GENERATING',
        'EDITOR_REVIEW',
        'PUBLISHED',
        'COMPLETED_NO_EVIDENCE',
        'PARTIAL',
        'FAILED',
        'BLOCKED'
      ],
      default: 'QUEUED',
      index: true
    },
    query: {
      countryCode: { type: String, uppercase: true, trim: true, default: 'ALL' },
      countryName: { type: String, trim: true, default: 'All Countries' },
      state: { type: String, trim: true, default: '' },
      city: { type: String, trim: true, default: '' },
      date: { type: String, trim: true, default: '' },
      from: { type: String, trim: true, default: '' },
      to: { type: String, trim: true, default: '' },
      dateMode: { type: String, enum: ['published', 'event'], default: 'published' },
      category: { type: String, trim: true, default: 'All' },
      language: { type: String, trim: true, default: 'en' },
      keywords: { type: String, trim: true, default: '' }
    },
    coverageEvaluation: {
      newsProvidersChecked: { type: Boolean, default: false },
      existingMongoCount: { type: Number, default: 0 },
      providerArticleCount: { type: Number, default: 0 },
      historicalUnsupported: { type: Boolean, default: false },
      providerErrors: [{ type: String }],
      triggerReason: { type: String, default: '' },
      shouldRunAIResearch: { type: Boolean, default: false }
    },
    stages: { type: [stageEntrySchema], default: [] },
    openaiResult: {
      attempted: { type: Boolean, default: false },
      ok: { type: Boolean, default: false },
      model: { type: String, default: '' },
      state: { type: String, default: 'NOT_RUN' },
      statusCode: { type: Number },
      errorMessage: { type: String, default: '' },
      sourcesFound: { type: Number, default: 0 },
      summary: { type: String, default: '' },
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      durationMs: { type: Number, default: 0 }
    },
    geminiResult: {
      attempted: { type: Boolean, default: false },
      ok: { type: Boolean, default: false },
      model: { type: String, default: '' },
      apiMode: { type: String, default: '' },
      state: { type: String, default: 'NOT_RUN' },
      statusCode: { type: Number },
      errorMessage: { type: String, default: '' },
      sourcesFound: { type: Number, default: 0 },
      summary: { type: String, default: '' },
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      durationMs: { type: Number, default: 0 }
    },
    verificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AIVerificationResult' },
    generatedArticleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article' },
    generatedVisualId: { type: mongoose.Schema.Types.ObjectId, ref: 'GeneratedVisual' },
    editorialReviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'EditorialReview' },
    evidenceCount: { type: Number, default: 0 },
    attempts: { type: Number, default: 1 },
    maxAttempts: { type: Number, default: 3 },
    costEstimateUsd: { type: Number, default: 0 },
    tokenUsage: {
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 }
    },
    errorSummary: { type: String, default: '' },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date },
    expiresAt: { type: Date }
  },
  { timestamps: true }
);

aiResearchJobSchema.index({ createdAt: -1 });
aiResearchJobSchema.index({ dedupKey: 1, createdAt: -1 });
aiResearchJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AIResearchJob = mongoose.model('AIResearchJob', aiResearchJobSchema);
