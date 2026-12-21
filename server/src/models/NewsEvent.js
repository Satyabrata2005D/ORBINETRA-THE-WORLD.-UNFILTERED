import mongoose from 'mongoose';

const newsEventSchema = new mongoose.Schema(
  {
    eventUri: { type: String, required: true, unique: true, index: true },
    eventId: { type: String, sparse: true, index: true },
    title: { type: String, required: true, trim: true },
    summary: { type: String, default: '' },
    eventDate: { type: Date, required: true, index: -1 },
    eventOccurredAt: { type: Date, index: -1 },
    eventDateConfidence: { type: String, enum: ['confirmed', 'inferred', 'unknown'], default: 'confirmed' },
    eventLocation: {
      city: { type: String, trim: true },
      district: { type: String, trim: true },
      state: { type: String, trim: true },
      locality: { type: String, trim: true },
      countryCode: { type: String, uppercase: true, trim: true },
      countryName: { type: String, trim: true },
      coordinates: {
        lat: { type: Number },
        lng: { type: Number }
      }
    },
    countryCodes: [{ type: String, uppercase: true, trim: true }],
    category: { type: String, default: 'World' },
    severity: { type: String, enum: ['high', 'medium', 'standard', 'unknown'], default: 'unknown' },
    articleCount: { type: Number, default: 0 },
    relatedArticleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Article' }],
    sources: [{ type: String, trim: true }],
    concepts: [{ type: String, trim: true }],
    providerId: { type: String, default: 'eventregistry' },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'verified', 'needs_verification', 'disputed', 'rejected'],
      default: 'unverified'
    },
    editorialStatus: {
      type: String,
      enum: ['DISCOVERED', 'RESEARCHING', 'NEEDS_VERIFICATION', 'VERIFIED', 'EDITOR_REVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED', 'UPDATED', 'RETRACTED'],
      default: 'DISCOVERED'
    },
    aiResearchJobId: { type: String, sparse: true },
    supportingSourceUrls: [{ type: String, trim: true }],
    disputedClaims: [{ type: String, trim: true }],
    lastVerifiedAt: { type: Date },
    firstDetectedAt: { type: Date, default: Date.now },
    lastSyncedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

newsEventSchema.index({ countryCodes: 1, eventDate: -1 });
newsEventSchema.index({ countryCodes: 1, eventOccurredAt: -1 });
newsEventSchema.index({ 'eventLocation.state': 1, eventOccurredAt: -1 });
newsEventSchema.index({ 'eventLocation.city': 1, eventOccurredAt: -1 });

export const NewsEvent = mongoose.model('NewsEvent', newsEventSchema);
