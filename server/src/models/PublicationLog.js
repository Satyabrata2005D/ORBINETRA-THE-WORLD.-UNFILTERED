import mongoose from 'mongoose';

const publicationLogSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true, unique: true, index: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', index: true },
    eventId: { type: String, sparse: true, index: true },
    jobId: { type: String, index: true },
    action: {
      type: String,
      enum: ['AUTO_PUBLISHED', 'EDITOR_APPROVED_PUBLISHED', 'QUEUED_FOR_REVIEW', 'REJECTED', 'UPDATED', 'RETRACTED', 'BLOCKED'],
      required: true
    },
    actor: { type: String, default: 'system' },
    previousStatus: { type: String, default: '' },
    nextStatus: { type: String, default: '' },
    reason: { type: String, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed },
    timestamp: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

publicationLogSchema.index({ timestamp: -1 });

export const PublicationLog = mongoose.model('PublicationLog', publicationLogSchema);
