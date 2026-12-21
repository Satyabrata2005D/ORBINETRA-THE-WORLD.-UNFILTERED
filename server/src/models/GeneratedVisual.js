import mongoose from 'mongoose';

const generatedVisualSchema = new mongoose.Schema(
  {
    visualId: { type: String, required: true, unique: true, index: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', index: true },
    jobId: { type: String, index: true },
    imageOrigin: {
      type: String,
      enum: ['publisher_original', 'official_institutional', 'ai_generated_illustration', 'none'],
      required: true
    },
    aiGenerated: { type: Boolean, default: false },
    imageLabel: { type: String, default: '' },
    provider: {
      type: String,
      enum: ['openai', 'gemini', 'publisher', 'official', 'none'],
      default: 'none'
    },
    model: { type: String, default: '' },
    storagePath: { type: String, default: '' },
    filename: { type: String, default: '' },
    publicUrl: { type: String, default: '' },
    mimeType: { type: String, default: '' },
    byteSize: { type: Number, default: 0 },
    prompt: { type: String, default: '' },
    rightsMetadata: {
      licenseNote: { type: String, default: '' },
      attributionRequired: { type: Boolean, default: true },
      sourceUrl: { type: String, default: '' },
      reusable: { type: Boolean, default: false }
    },
    sensitiveSafeMode: { type: Boolean, default: false },
    status: { type: String, enum: ['created', 'reused_publisher', 'skipped', 'failed'], default: 'skipped' },
    errorMessage: { type: String, default: '' },
    generatedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export const GeneratedVisual = mongoose.model('GeneratedVisual', generatedVisualSchema);
