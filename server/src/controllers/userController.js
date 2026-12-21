import mongoose from 'mongoose';
import { z } from 'zod';
import { Article } from '../models/Article.js';
import { User } from '../models/User.js';
import { ARTICLE_CATEGORIES } from '../data/categories.js';
import { getCountry } from '../data/countries.js';
import { normalizeEmail } from '../utils/security.js';
import { createToken, sessionCookieOptions } from '../utils/jwt.js';
import { deleteAvatarByKey, storeAvatarBuffer, validateAndProcessAvatar } from '../services/avatarStorageService.js';
import { validateDobAndAge, validatePhoneE164 } from './authController.js';

const IMMUTABLE_EMAIL_MSG = 'Your verified email address is permanently linked to your ORBINETRA account and cannot be changed.';

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100, 'Full name must be 100 characters or fewer.').optional(),
  phoneNumber: z.string().trim().min(6).max(30).optional(),
  dateOfBirth: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  countryOfOrigin: z.string().trim().length(2).optional()
});

const preferencesSchema = z.object({
  theme: z.enum(['emerald', 'midnight']).optional(),
  preferredCategories: z.array(z.enum(ARTICLE_CATEGORIES)).max(16).optional(),
  preferredCountry: z.string().trim().length(2).transform((v) => v.toUpperCase()).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  enable3D: z.boolean().optional(),
  reducedMotion: z.boolean().optional(),
  skipIntro: z.boolean().optional()
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12, 'New password must be at least 12 characters.').max(128),
  newPasswordConfirm: z.string().optional()
});

export async function bookmarks(req, res, next) {
  try {
    await req.user.populate({
      path: 'bookmarks',
      match: {
        isDemo: { $ne: true },
        $or: [{ editorialStatus: { $in: ['PUBLISHED', 'UPDATED'] } }, { editorialStatus: { $exists: false } }]
      },
      options: { sort: { publishedAt: -1 } }
    });
    res.json({ articles: req.user.bookmarks });
  } catch (error) { next(error); }
}

export async function toggleBookmark(req, res, next) {
  try {
    const { articleId } = req.params;
    const visibilityMatch = {
      isDemo: { $ne: true },
      $or: [{ editorialStatus: { $in: ['PUBLISHED', 'UPDATED'] } }, { editorialStatus: { $exists: false } }]
    };
    const article = mongoose.isValidObjectId(articleId)
      ? await Article.findOne({ _id: articleId, ...visibilityMatch }).select('_id').lean()
      : await Article.findOne({ slug: articleId, ...visibilityMatch }).select('_id').lean();

    if (!article) return res.status(404).json({ message: 'Article not found.' });

    const targetId = article._id;
    const alreadySaved = req.user.bookmarks.some((id) => id.equals(targetId));
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      alreadySaved ? { $pull: { bookmarks: targetId } } : { $addToSet: { bookmarks: targetId } },
      { returnDocument: 'after' }
    ).select('bookmarks');
    res.json({ saved: !alreadySaved, bookmarks: updated?.bookmarks || [] });
  } catch (error) { next(error); }
}

export async function updateProfile(req, res, next) {
  try {
    if (req.body && ('userId' in req.body || 'role' in req.body || 'accountStatus' in req.body)) {
      return res.status(403).json({
        code: 'IDENTITY_FIELD_IMMUTABLE',
        message: 'ORBINETRA User ID, role, and account status cannot be modified.'
      });
    }
    if (req.body && 'email' in req.body && normalizeEmail(req.body.email) !== req.user.email) {
      return res.status(403).json({
        code: 'EMAIL_IMMUTABLE',
        message: IMMUTABLE_EMAIL_MSG
      });
    }

    const updates = profileSchema.parse(req.body);
    if (updates.name !== undefined) req.user.name = updates.name;
    if (updates.phoneNumber !== undefined) {
      const e164 = validatePhoneE164(updates.phoneNumber);
      if (!e164) return res.status(400).json({ message: 'Please enter a valid international phone number.' });
      req.user.phoneNumber = e164;
    }
    if (updates.dateOfBirth !== undefined) {
      const dobCheck = validateDobAndAge(updates.dateOfBirth);
      if (dobCheck.error) return res.status(400).json({ message: dobCheck.error });
      req.user.dateOfBirth = dobCheck.dob;
    }
    if (updates.countryOfOrigin !== undefined) {
      const country = getCountry(updates.countryOfOrigin);
      if (!country) return res.status(400).json({ message: 'Please select a valid home country.' });
      req.user.countryOfOrigin = country.code;
    }

    req.user.onboardingComplete = Boolean(
      req.user.avatarUrl
      && req.user.phoneNumber
      && req.user.dateOfBirth
      && req.user.countryOfOrigin
      && req.user.emailVerifiedAt
    );

    await req.user.save();
    res.json({ user: req.user.ownProfile() });
  } catch (error) { next(error); }
}

export async function updateAvatar(req, res, next) {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ message: 'Please select a JPG, PNG, or WebP profile photograph.' });
    }
    const processed = await validateAndProcessAvatar(req.file.buffer, {
      cropX: req.body?.cropX,
      cropY: req.body?.cropY,
      zoom: req.body?.zoom
    });
    const stored = await storeAvatarBuffer(processed.buffer);
    const oldKey = req.user.avatarStorageKey;

    req.user.avatarUrl = stored.url;
    req.user.avatarStorageKey = stored.storageKey;
    req.user.onboardingComplete = Boolean(
      req.user.avatarUrl
      && req.user.phoneNumber
      && req.user.dateOfBirth
      && req.user.countryOfOrigin
      && req.user.emailVerifiedAt
    );
    await req.user.save();

    if (oldKey && oldKey !== stored.storageKey) {
      await deleteAvatarByKey(oldKey).catch(() => {});
    }

    return res.json({ user: req.user.ownProfile() });
  } catch (error) { next(error); }
}

export async function changePassword(req, res, next) {
  try {
    const body = changePasswordSchema.parse(req.body);
    if (body.newPasswordConfirm !== undefined && body.newPassword !== body.newPasswordConfirm) {
      return res.status(400).json({ message: 'New passwords do not match.' });
    }
    const user = await User.findById(req.user._id).select('+password +tokenVersion');
    const check = await user.verifyPasswordWithUpgrade(body.currentPassword);
    if (!check.valid) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }
    user.password = body.newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    res.cookie('session', createToken(user.id, user.tokenVersion), sessionCookieOptions());
    return res.json({ message: 'Password updated successfully.' });
  } catch (error) { next(error); }
}

export function emailImmutableBlocked(req, res) {
  return res.status(403).json({
    code: 'EMAIL_IMMUTABLE',
    message: IMMUTABLE_EMAIL_MSG
  });
}

export async function updatePreferences(req, res, next) {
  try {
    const updates = preferencesSchema.parse(req.body);
    if (updates.preferredCountry && !getCountry(updates.preferredCountry)) {
      return res.status(400).json({ message: 'Invalid preferred country code.' });
    }
    if (updates.timezone) {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: updates.timezone });
      } catch {
        return res.status(400).json({ message: 'Invalid timezone identifier.' });
      }
    }
    req.user.preferences = {
      ...(req.user.preferences?.toObject ? req.user.preferences.toObject() : req.user.preferences),
      ...updates
    };
    await req.user.save();
    res.json({ user: req.user.ownProfile() });
  } catch (error) { next(error); }
}
