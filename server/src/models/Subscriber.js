import mongoose from 'mongoose';

const subscriberSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    subscriptionType: { type: String, enum: ['region', 'breaking'], default: 'breaking', index: true },
    regionCode: { type: String, uppercase: true, trim: true, default: null, index: true },
    active: { type: Boolean, default: true, index: true },
    subscribedAt: { type: Date, default: Date.now },
    unsubscribedAt: { type: Date, default: null },
    lastNotifiedAt: { type: Date, default: null },
    notifiedArticleKeys: { type: [String], default: [] }
  },
  { timestamps: true }
);

subscriberSchema.index({ active: 1, subscriptionType: 1, regionCode: 1 });

export const Subscriber = mongoose.model('Subscriber', subscriberSchema);
