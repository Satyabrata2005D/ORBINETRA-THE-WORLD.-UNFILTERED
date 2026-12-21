import mongoose from 'mongoose';

const reviewHistorySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    actor: { type: String, required: true },
    notes: { type: String, default: '' },
    at: { type: Date, default: Date.now }
  },
  { _id: false }
);

const editorialReviewSchema = new mongoose.Schema(
  {
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', required: true, unique: true, index: true },
    eventId: { type: String, sparse: true, index: true },
    jobId: { type: String, index: true },
    status: {
      type: String,
      enum: ['EDITOR_REVIEW', 'APPROVED', 'REJECTED', 'RETRACTED'],
      default: 'EDITOR_REVIEW',
      index: true
    },
    riskLevel: { type: String, enum: ['low', 'high', 'sensitive'], default: 'high' },
    sensitivityFlags: [{ type: String }],
    autoPublishBlockedReasons: [{ type: String }],
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewerEmail: { type: String, default: '' },
    decisionNotes: { type: String, default: '' },
    reviewedAt: { type: Date },
    history: { type: [reviewHistorySchema], default: [] }
  },
  { timestamps: true }
);

export const EditorialReview = mongoose.model('EditorialReview', editorialReviewSchema);
