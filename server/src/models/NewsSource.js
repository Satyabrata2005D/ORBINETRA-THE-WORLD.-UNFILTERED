import mongoose from 'mongoose';

const newsSourceSchema = new mongoose.Schema(
  {
    sourceId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    rssUrl: { type: String, trim: true },
    countryCode: { type: String, uppercase: true, trim: true, index: true },
    countryName: { type: String, trim: true },
    providerId: { type: String, required: true, trim: true },
    sourceType: {
      type: String,
      enum: ['international_broadcaster', 'national_press', 'regional_news', 'government_release', 'disaster_agency', 'industrial_disclosure'],
      default: 'national_press'
    },
    geographicCoverage: {
      type: String,
      enum: ['global', 'national', 'state', 'district', 'local'],
      default: 'national'
    },
    state: { type: String, trim: true },
    city: { type: String, trim: true },
    defaultCategory: { type: String, trim: true },
    language: { type: String, lowercase: true, default: 'en' },
    updateFrequencyMinutes: { type: Number, default: 15 },
    reliabilityTier: { type: String, default: 'verified_official_feed' },
    accessPermissions: { type: String, default: 'public_rss_summary' },
    active: { type: Boolean, default: true },
    lastFetchedAt: { type: Date },
    lastError: { type: String, default: '' },
    articleCount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export const NewsSource = mongoose.model('NewsSource', newsSourceSchema);
