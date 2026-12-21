import mongoose from 'mongoose';

const avatarUploadSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    storageKey: { type: String, required: true, index: true },
    url: { type: String, required: true },
    createdIp: { type: String, default: '' },
    consumedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

avatarUploadSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AvatarUpload = mongoose.model('AvatarUpload', avatarUploadSchema);
