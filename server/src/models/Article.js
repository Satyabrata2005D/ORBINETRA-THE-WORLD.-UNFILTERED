import mongoose from 'mongoose';
import { ARTICLE_CATEGORIES } from '../data/categories.js';

const articleSchema = new mongoose.Schema(
  {
    articleId: { type: String, unique: true, sparse: true, trim: true },
    eventId: { type: String, trim: true, index: true },
    canonicalUrl: { type: String, trim: true },
    providerArticleId: { type: String, trim: true },
    normalizedHeadline: { type: String, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 280 },
    slug: { type: String, required: true, unique: true, index: true },
    excerpt: { type: String, required: true, maxlength: 700 },
    summary: { type: String, default: '', maxlength: 1000 },
    content: { type: String, default: '' },
    category: {
      type: String,
      required: true,
      enum: ARTICLE_CATEGORIES
    },
    country: {
      code: { type: String, uppercase: true, trim: true, index: true },
      name: { type: String, trim: true }
    },
    aboutCountries: [{ type: String, uppercase: true, trim: true }],
    mentionedCountries: [{ type: String, uppercase: true, trim: true }],
    publisherCountry: { type: String, uppercase: true, trim: true, index: true },
    incidentLocation: {
      countryCode: { type: String, uppercase: true, trim: true },
      countryName: { type: String, trim: true },
      state: { type: String, trim: true },
      district: { type: String, trim: true },
      city: { type: String, trim: true },
      locality: { type: String, trim: true },
      coordinates: {
        lat: { type: Number },
        lng: { type: Number }
      }
    },
    source: {
      name: { type: String, required: true },
      url: { type: String, required: true },
      country: { type: String, uppercase: true, trim: true }
    },
    sourceUrls: [{ type: String, trim: true }],
    sourcePublisherNames: [{ type: String, trim: true }],
    author: { type: String, default: 'Staff Desk' },
    imageUrl: { type: String, default: '' },
    generatedImageUrl: { type: String, default: '' },
    imageOrigin: {
      type: String,
      enum: ['publisher_original', 'official_institutional', 'ai_generated_illustration', 'none'],
      default: 'publisher_original'
    },
    imageLabel: { type: String, default: '' },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'verified', 'needs_verification', 'disputed', 'rejected'],
      default: 'unverified',
      index: true
    },
    editorialStatus: {
      type: String,
      enum: ['DISCOVERED', 'RESEARCHING', 'NEEDS_VERIFICATION', 'VERIFIED', 'EDITOR_REVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED', 'UPDATED', 'RETRACTED'],
      default: 'PUBLISHED',
      index: true
    },
    evidenceClassification: {
      type: String,
      enum: ['VERIFIED_FACT', 'PUBLISHED_CLAIM', 'UNCONFIRMED_REPORT', 'DEVELOPING_INCIDENT', 'AI_GENERATED_SUMMARY'],
      default: 'PUBLISHED_CLAIM'
    },
    generatedBy: { type: String, default: '' },
    aiAssisted: { type: Boolean, default: false, index: true },
    aiDisclosure: { type: String, default: '' },
    aiResearchJobId: { type: String, sparse: true, index: true },
    verificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AIVerificationResult' },
    firstDetectedAt: { type: Date },
    lastVerifiedAt: { type: Date },
    publishedAtOnOrbinetra: { type: Date },
    language: { type: String, lowercase: true, trim: true, default: 'en' },
    keywords: [{ type: String, trim: true }],
    publishedAt: { type: Date, required: true, index: -1 },
    eventOccurredAt: { type: Date, index: true },
    eventDateConfidence: { type: String, enum: ['confirmed', 'inferred', 'unknown'], default: 'unknown' },
    eventDateSource: { type: String, trim: true, default: '' },
    eventUri: { type: String, trim: true, index: true },
    rightsAndRetentionMetadata: {
      provider: { type: String },
      attributionRequired: { type: Boolean, default: true },
      maxExcerptStored: { type: Boolean, default: true }
    },
    firstIngestedAt: { type: Date, default: Date.now },
    lastSyncedAt: { type: Date, default: Date.now },
    provider: {
      id: { type: String, default: 'rss' },
      name: { type: String, default: 'Official RSS' },
      rawCategory: { type: String, default: '' },
      independentlyFactChecked: { type: Boolean, default: false }
    },
    readingTime: { type: Number, default: 3, min: 1, max: 60 },
    featured: { type: Boolean, default: false },
    breaking: { type: Boolean, default: false, index: true },
    isDemo: { type: Boolean, default: false, index: true },
    trendScore: { type: Number, default: 0, index: -1 }
  },
  { timestamps: true }
);

articleSchema.index({ title: 'text', excerpt: 'text', category: 1 });
articleSchema.index({ canonicalUrl: 1 }, { unique: true, sparse: true });
articleSchema.index({ normalizedHeadline: 1, 'source.name': 1 });
articleSchema.index({ 'country.code': 1, publishedAt: -1 });
articleSchema.index({ aboutCountries: 1, publishedAt: -1 });
articleSchema.index({ aboutCountries: 1, eventOccurredAt: -1 });
articleSchema.index({ 'incidentLocation.state': 1, eventOccurredAt: -1 });
articleSchema.index({ 'incidentLocation.city': 1, eventOccurredAt: -1 });
articleSchema.index({ eventOccurredAt: -1 });
articleSchema.index({ publisherCountry: 1, publishedAt: -1 });
articleSchema.index({ category: 1, publishedAt: -1 });
articleSchema.index({ 'source.name': 1, publishedAt: -1 });
articleSchema.index({ keywords: 1 });
articleSchema.index({ editorialStatus: 1, publishedAt: -1 });
articleSchema.index({ isDemo: 1, editorialStatus: 1, publishedAt: -1 });
articleSchema.index({ mentionedCountries: 1, publishedAt: -1 });
articleSchema.index({ 'incidentLocation.countryCode': 1, eventOccurredAt: -1 });

export const Article = mongoose.model('Article', articleSchema);
