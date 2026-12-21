import mongoose from 'mongoose';
import { hashPassword, normalizeEmail, verifyPasswordAndNeedsRehash } from '../utils/security.js';
import { decryptField, encryptField, isEncryptedValue, isFieldEncryptionConfigured } from '../utils/fieldEncryption.js';

const preferencesSchema = new mongoose.Schema(
  {
    theme: { type: String, enum: ['emerald', 'midnight'], default: 'emerald' },
    preferredCategories: [{ type: String, trim: true }],
    preferredCountry: { type: String, uppercase: true, trim: true, default: 'US' },
    timezone: { type: String, trim: true, default: 'UTC' },
    enable3D: { type: Boolean, default: true },
    reducedMotion: { type: Boolean, default: false },
    skipIntro: { type: Boolean, default: false }
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    userId: { type: String, unique: true, sparse: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    emailVerifiedAt: { type: Date, default: null },
    avatarUrl: { type: String, default: null },
    avatarStorageKey: { type: String, default: null, select: false },
    phoneNumber: { type: String, default: null, select: false },
    dateOfBirth: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
    countryOfOrigin: { type: String, uppercase: true, trim: true, default: null },
    password: { type: String, required: true, minlength: 8, select: false },
    role: { type: String, enum: ['reader', 'editor', 'admin'], default: 'reader' },
    tokenVersion: { type: Number, default: 0, select: false },
    accountStatus: { type: String, enum: ['pending', 'active', 'suspended'], default: 'active', index: true },
    onboardingComplete: { type: Boolean, default: false },
    bookmarks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Article' }],
    preferences: { type: preferencesSchema, default: () => ({}) }
  },
  { timestamps: true }
);

// Snapshot immutable identity fields on load so save() can enforce immutability strictly.
userSchema.post('init', function snapshotImmutableFields(doc) {
  doc.$locals.originalEmail = normalizeEmail(doc.email);
  doc.$locals.originalUserId = doc.userId || null;
});

userSchema.pre('save', function enforceImmutableIdentity() {
  if (!this.isNew) {
    if (this.isModified('email') && this.$locals.originalEmail && normalizeEmail(this.email) !== this.$locals.originalEmail) {
      const err = new Error('Your verified email address is permanently linked to your ORBINETRA account and cannot be changed.');
      err.statusCode = 403;
      err.code = 'EMAIL_IMMUTABLE';
      throw err;
    }
    if (this.isModified('userId') && this.$locals.originalUserId && this.userId !== this.$locals.originalUserId) {
      const err = new Error('Your ORBINETRA User ID is permanent and cannot be changed.');
      err.statusCode = 403;
      err.code = 'USER_ID_IMMUTABLE';
      throw err;
    }
  }
});

function inspectUpdateForImmutableFields(update) {
  if (!update) return null;
  const stages = Array.isArray(update) ? update : [update];
  for (const stage of stages) {
    if (!stage || typeof stage !== 'object') continue;
    const buckets = [
      stage,
      stage.$set,
      stage.$unset,
      stage.$setOnInsert,
      stage.$rename
    ].filter((b) => b && typeof b === 'object');
    for (const bucket of buckets) {
      if ('email' in bucket) return 'EMAIL_IMMUTABLE';
      if ('userId' in bucket) return 'USER_ID_IMMUTABLE';
    }
    if (stage.$rename && typeof stage.$rename === 'object') {
      const values = Object.values(stage.$rename);
      if (values.includes('email')) return 'EMAIL_IMMUTABLE';
      if (values.includes('userId')) return 'USER_ID_IMMUTABLE';
    }
  }
  return null;
}

function blockImmutableUpdates() {
  const code = inspectUpdateForImmutableFields(this.getUpdate());
  if (code === 'EMAIL_IMMUTABLE') {
    const err = new Error('Your verified email address is permanently linked to your ORBINETRA account and cannot be changed.');
    err.statusCode = 403;
    err.code = 'EMAIL_IMMUTABLE';
    throw err;
  }
  if (code === 'USER_ID_IMMUTABLE') {
    const err = new Error('Your ORBINETRA User ID is permanent and cannot be changed.');
    err.statusCode = 403;
    err.code = 'USER_ID_IMMUTABLE';
    throw err;
  }
}

userSchema.pre('findOneAndUpdate', blockImmutableUpdates);
userSchema.pre('updateOne', blockImmutableUpdates);
userSchema.pre('updateMany', blockImmutableUpdates);
userSchema.pre('findOneAndReplace', blockImmutableUpdates);
userSchema.pre('replaceOne', blockImmutableUpdates);

userSchema.pre('save', async function hashPasswordHook() {
  if (this.isModified('password')) {
    if (typeof this.password !== 'string' || (!this.password.startsWith('$argon2') && !/^\$2[aby]\$/.test(this.password))) {
      this.password = await hashPassword(this.password);
    }
  }
  if (this.isModified('phoneNumber') && this.phoneNumber && !isEncryptedValue(this.phoneNumber) && isFieldEncryptionConfigured()) {
    this.phoneNumber = encryptField(this.phoneNumber);
  }
  if (this.isModified('dateOfBirth') && this.dateOfBirth && !isEncryptedValue(this.dateOfBirth) && isFieldEncryptionConfigured()) {
    const dobIso = this.dateOfBirth instanceof Date && !Number.isNaN(this.dateOfBirth.getTime())
      ? this.dateOfBirth.toISOString().slice(0, 10)
      : String(this.dateOfBirth).slice(0, 10);
    this.dateOfBirth = encryptField(dobIso);
  }
});

userSchema.methods.comparePassword = async function comparePassword(candidate) {
  const res = await verifyPasswordAndNeedsRehash(candidate, this.password);
  return res.valid;
};

userSchema.methods.verifyPasswordWithUpgrade = function verifyPasswordWithUpgrade(candidate) {
  return verifyPasswordAndNeedsRehash(candidate, this.password);
};

userSchema.methods.publicProfile = function publicProfile() {
  return {
    id: this._id,
    userId: this.userId || null,
    name: this.name,
    avatarUrl: this.avatarUrl || null,
    countryOfOrigin: this.countryOfOrigin || null,
    role: this.role,
    accountStatus: this.accountStatus || 'active',
    emailVerified: Boolean(this.emailVerifiedAt),
    onboardingComplete: Boolean(this.onboardingComplete),
    createdAt: this.createdAt
  };
};

userSchema.methods.ownProfile = function ownProfile() {
  const rawPhone = decryptField(this.phoneNumber);
  const rawDob = decryptField(this.dateOfBirth);
  const dob = rawDob && /^\d{4}-\d{2}-\d{2}/.test(rawDob) ? rawDob.slice(0, 10) : null;
  const prefs = this.preferences?.toObject ? this.preferences.toObject() : (this.preferences || {});
  const hasAllProfileFields = Boolean(this.avatarUrl && rawPhone && dob && this.countryOfOrigin);

  return {
    id: this._id,
    userId: this.userId || null,
    name: this.name,
    email: this.email,
    emailVerified: Boolean(this.emailVerifiedAt),
    emailVerifiedAt: this.emailVerifiedAt || null,
    avatarUrl: this.avatarUrl || null,
    phoneNumber: rawPhone || null,
    dateOfBirth: dob,
    countryOfOrigin: this.countryOfOrigin || null,
    role: this.role,
    accountStatus: this.accountStatus || 'active',
    onboardingComplete: Boolean(this.onboardingComplete && hasAllProfileFields),
    requiresEmailVerification: !this.emailVerifiedAt,
    requiresOnboardingCompletion: !hasAllProfileFields,
    preferences: {
      theme: prefs.theme || 'emerald',
      preferredCategories: Array.isArray(prefs.preferredCategories) ? prefs.preferredCategories : [],
      preferredCountry: prefs.preferredCountry || this.countryOfOrigin || 'US',
      timezone: prefs.timezone || 'UTC',
      enable3D: prefs.enable3D !== false,
      reducedMotion: Boolean(prefs.reducedMotion),
      skipIntro: Boolean(prefs.skipIntro)
    },
    bookmarksCount: Array.isArray(this.bookmarks) ? this.bookmarks.length : 0,
    createdAt: this.createdAt
  };
};

export const User = mongoose.model('User', userSchema);
