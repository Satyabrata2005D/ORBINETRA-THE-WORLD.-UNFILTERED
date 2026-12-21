import mongoose from 'mongoose';

const pendingRegistrationSchema = new mongoose.Schema(
  {
    registrationId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    avatarStorageKey: { type: String, required: true },
    avatarUrl: { type: String, required: true },
    otpHash: { type: String, required: true, select: false },
    otpExpiresAt: { type: Date, required: true },
    otpAttempts: { type: Number, default: 0 },
    lastOtpSentAt: { type: Date, required: true },
    emailVerifiedAt: { type: Date, default: null },
    completionTokenHash: { type: String, default: null, select: false },
    completionTokenExpiresAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    createdIp: { type: String, default: '' },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

// MongoDB TTL index automatically purges expired temporary registrations
pendingRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PendingRegistration = mongoose.model('PendingRegistration', pendingRegistrationSchema);
