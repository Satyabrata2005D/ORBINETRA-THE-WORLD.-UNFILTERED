import mongoose from 'mongoose';

const claimTraceSchema = new mongoose.Schema(
  {
    claim: { type: String, required: true },
    classification: {
      type: String,
      enum: ['VERIFIED_FACT', 'PUBLISHED_CLAIM', 'UNCONFIRMED_REPORT', 'DEVELOPING_INCIDENT', 'UNKNOWN'],
      default: 'PUBLISHED_CLAIM'
    },
    sourceUrls: [{ type: String }]
  },
  { _id: false }
);

const aiVerificationResultSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, index: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', index: true },
    eventId: { type: String, sparse: true, index: true },
    verdict: {
      type: String,
      enum: ['VERIFIED', 'NEEDS_VERIFICATION', 'DISPUTED', 'UNVERIFIED', 'REJECTED'],
      required: true,
      index: true
    },
    evidenceClassification: {
      type: String,
      enum: ['VERIFIED_FACT', 'PUBLISHED_CLAIM', 'UNCONFIRMED_REPORT', 'DEVELOPING_INCIDENT'],
      default: 'UNCONFIRMED_REPORT'
    },
    totalRawSources: { type: Number, default: 0 },
    uniqueIndependentSources: { type: Number, default: 0 },
    syndicatedCollapsedCount: { type: Number, default: 0 },
    tierCounts: {
      A: { type: Number, default: 0 },
      B: { type: Number, default: 0 },
      C: { type: Number, default: 0 },
      rejected: { type: Number, default: 0 }
    },
    independentSourceUrls: [{ type: String }],
    independentPublishers: [{ type: String }],
    corroborationPassed: { type: Boolean, default: false },
    officialPlusIndependentPassed: { type: Boolean, default: false },
    eventDateConsensus: {
      dateIso: { type: String, default: '' },
      confidence: { type: String, enum: ['confirmed', 'inferred', 'disputed', 'unknown'], default: 'unknown' },
      reportedDates: [{ type: String }]
    },
    locationConsensus: {
      countryCode: { type: String, default: '' },
      countryName: { type: String, default: '' },
      state: { type: String, default: '' },
      city: { type: String, default: '' },
      reliable: { type: Boolean, default: false }
    },
    establishedFacts: [{ type: String }],
    allegations: [{ type: String }],
    unknownOrMissing: [{ type: String }],
    contradictions: [{ type: String }],
    claimTraceability: { type: [claimTraceSchema], default: [] },
    sensitivityFlags: [{ type: String }],
    riskLevel: { type: String, enum: ['low', 'high', 'sensitive'], default: 'low' },
    autoPublishEligible: { type: Boolean, default: false },
    autoPublishBlockedReasons: [{ type: String }],
    verifiedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export const AIVerificationResult = mongoose.model('AIVerificationResult', aiVerificationResultSchema);
