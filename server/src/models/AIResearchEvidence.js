import mongoose from 'mongoose';

const aiResearchEvidenceSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, index: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', index: true },
    researchProvider: {
      type: String,
      enum: ['news_provider', 'openai', 'gemini', 'official_record'],
      required: true
    },
    sourceUrl: { type: String, required: true, trim: true },
    canonicalUrl: { type: String, required: true, trim: true, index: true },
    publisherName: { type: String, default: 'Unknown Publisher', trim: true },
    domain: { type: String, default: '', trim: true, lowercase: true, index: true },
    syndicationClusterKey: { type: String, default: '', trim: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 400 },
    normalizedTitle: { type: String, default: '', trim: true },
    snippet: { type: String, default: '', maxlength: 2000 },
    publishedAt: { type: Date },
    publishedDateText: { type: String, default: '' },
    eventOccurredAt: { type: Date },
    eventDateText: { type: String, default: '' },
    eventDateConfidence: { type: String, enum: ['confirmed', 'inferred', 'unknown'], default: 'unknown' },
    qualityTier: { type: String, enum: ['A', 'B', 'C', 'REJECTED'], default: 'C', index: true },
    tierReason: { type: String, default: '' },
    isOfficialDocument: { type: Boolean, default: false },
    countryCode: { type: String, uppercase: true, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    citationVerified: { type: Boolean, default: false },
    evidenceOrigin: { type: String, default: '' },
    rawMetadata: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

aiResearchEvidenceSchema.index({ jobId: 1, canonicalUrl: 1, researchProvider: 1 }, { unique: true });

export const AIResearchEvidence = mongoose.model('AIResearchEvidence', aiResearchEvidenceSchema);
