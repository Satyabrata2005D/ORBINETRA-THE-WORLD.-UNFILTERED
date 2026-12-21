import mongoose from 'mongoose';

const countryCoverageSchema = new mongoose.Schema(
  {
    countryCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    countryName: { type: String, trim: true },
    totalArticles: { type: Number, default: 0 },
    totalEvents: { type: Number, default: 0 },
    earliestArticleAt: { type: Date },
    latestArticleAt: { type: Date },
    indexedDatesCount: { type: Number, default: 0 },
    languages: [{ type: String, lowercase: true, trim: true }],
    sourcesCount: { type: Number, default: 0 },
    lastQueriedAt: { type: Date },
    lastSyncedAt: { type: Date },
    notes: { type: String, default: '' }
  },
  { timestamps: true }
);

export const CountryCoverage = mongoose.model('CountryCoverage', countryCoverageSchema);
