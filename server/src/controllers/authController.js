import { z } from 'zod';
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js';
import { User } from '../models/User.js';
import { PendingRegistration } from '../models/PendingRegistration.js';
import { AvatarUpload } from '../models/AvatarUpload.js';
import { PasswordReset } from '../models/PasswordReset.js';
import jwt from 'jsonwebtoken';
import { createToken, sessionCookieOptions } from '../utils/jwt.js';
import { databaseReady } from '../config/database.js';
import { env } from '../config/env.js';
import { getCountry } from '../data/countries.js';
import {
  calculateAgeYears,
  generateOpaqueToken,
  generateOtp,
  hashPassword,
  hashSecretValue,
  normalizeEmail,
  normalizeIdentifier,
  parseStrictIsoDate,
  safeEqualHex,
  verifyPasswordAndNeedsRehash
} from '../utils/security.js';
import { getEmailServiceStatus, sendOtpEmail } from '../services/emailService.js';
import { storeAvatarBuffer, validateAndProcessAvatar } from '../services/avatarStorageService.js';
import { generateUniqueUserId } from '../scripts/migrateUserAccounts.js';

let dummyPasswordHashPromise = null;
function getDummyPasswordHash() {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword('orbinetra-timing-guard-placeholder-00');
  }
  return dummyPasswordHashPromise;
}

const AVATAR_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const PENDING_REG_TTL_MS = 2 * 60 * 60 * 1000;
const COMPLETION_TOKEN_TTL_MS = 30 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

let callingCodesCache = null;
let callingCodesCacheAt = 0;

function unavailable(res) {
  return res.status(503).json({ message: 'Accounts require MongoDB. Connect the database and try again.' });
}

const requestOtpSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100, 'Full name must be 100 characters or fewer.'),
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  avatarUploadToken: z.string().trim().min(16, 'Please upload a profile photograph first.').max(128)
});

const resendOtpSchema = z.object({
  registrationId: z.string().trim().min(12).max(128)
});

const verifyOtpSchema = z.object({
  registrationId: z.string().trim().min(12).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits.')
});

const completeSchema = z.object({
  registrationId: z.string().trim().min(12).max(128),
  completionToken: z.string().trim().min(16).max(128),
  name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100).optional(),
  avatarUploadToken: z.string().trim().min(16).max(128).optional(),
  phoneNumber: z.string().trim().min(6, 'Please enter a valid phone number.').max(30),
  dateOfBirth: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Please enter a valid date of birth (YYYY-MM-DD).'),
  countryOfOrigin: z.string().trim().length(2, 'Please select your home country.'),
  password: z.string().min(12, 'Password must be at least 12 characters.').max(128, 'Password must be 128 characters or fewer.'),
  passwordConfirm: z.string().optional()
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254).optional(),
  email: z.string().trim().min(1).max(254).optional(),
  password: z.string().min(1, 'Please enter your password.').max(128)
}).refine((val) => Boolean(val.identifier || val.email), {
  message: 'Please enter your email address or ORBINETRA User ID.'
});

const forgotRequestSchema = z.object({
  identifier: z.string().trim().min(3, 'Please enter your email address or ORBINETRA User ID.').max(254)
});

const forgotVerifySchema = z.object({
  resetId: z.string().trim().min(12).max(128),
  otp: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits.')
});

const forgotResetSchema = z.object({
  resetId: z.string().trim().min(12).max(128),
  resetToken: z.string().trim().min(16).max(128),
  password: z.string().min(12, 'Password must be at least 12 characters.').max(128, 'Password must be 128 characters or fewer.'),
  passwordConfirm: z.string().optional()
});

export function validatePhoneE164(rawPhone) {
  const parsed = parsePhoneNumberFromString(String(rawPhone || '').trim());
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

export function validateDobAndAge(isoDate) {
  const dob = parseStrictIsoDate(isoDate);
  if (!dob) return { error: 'Please enter a valid calendar date of birth.' };
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (dob.getTime() > todayUtc.getTime()) {
    return { error: 'Date of birth cannot be in the future.' };
  }
  const age = calculateAgeYears(dob, todayUtc);
  if (age > 130) {
    return { error: 'Please enter a valid date of birth.' };
  }
  if (age < env.accountMinimumAgeYears) {
    return { error: `You must be at least ${env.accountMinimumAgeYears} years old to create an ORBINETRA account.` };
  }
  return { dob, age };
}

export function getCallingCodes(req, res) {
  const now = Date.now();
  if (!callingCodesCache || now - callingCodesCacheAt > 24 * 60 * 60 * 1000) {
    callingCodesCache = getCountries()
      .map((code) => {
        const meta = getCountry(code);
        if (!meta) return null;
        return {
          code,
          name: meta.name,
          flag: meta.flag,
          callingCode: `+${getCountryCallingCode(code)}`
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
    callingCodesCacheAt = now;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.json({ callingCodes: callingCodesCache, minimumAgeYears: env.accountMinimumAgeYears });
}

export async function uploadRegisterAvatar(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    if (!req.file?.buffer) {
      return res.status(400).json({ message: 'Please select a JPG, PNG, or WebP profile photograph.' });
    }

    const processed = await validateAndProcessAvatar(req.file.buffer, {
      cropX: req.body?.cropX,
      cropY: req.body?.cropY,
      zoom: req.body?.zoom
    });
    const stored = await storeAvatarBuffer(processed.buffer);
    const avatarUploadToken = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + AVATAR_TOKEN_TTL_MS);

    await AvatarUpload.create({
      tokenHash: hashSecretValue(avatarUploadToken, 'avatar_upload'),
      storageKey: stored.storageKey,
      url: stored.url,
      createdIp: req.ip || '',
      expiresAt
    });

    return res.status(201).json({
      avatarUploadToken,
      previewUrl: stored.url,
      expiresAt: expiresAt.toISOString(),
      storageProvider: env.avatarStorageProvider
    });
  } catch (error) {
    return next(error);
  }
}

export async function requestRegisterOtp(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const body = requestOtpSchema.parse(req.body);
    const email = normalizeEmail(body.email);

    const avatarRecord = await AvatarUpload.findOne({
      tokenHash: hashSecretValue(body.avatarUploadToken, 'avatar_upload'),
      consumedAt: null,
      expiresAt: { $gt: new Date() }
    }).lean();
    if (!avatarRecord) {
      return res.status(400).json({ message: 'Your uploaded profile photograph expired or was not found. Please upload it again.' });
    }

    // Strict duplicate-email rejection with actionable Sign In / Forgot Password guidance
    const alreadyRegistered = await User.exists({ email });
    if (alreadyRegistered) {
      return res.status(409).json({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'This email address is already associated with an ORBINETRA account. Please sign in or use Forgot Password.'
      });
    }

    const now = new Date();
    const recentPending = await PendingRegistration.findOne({
      email,
      completedAt: null,
      expiresAt: { $gt: now }
    }).sort({ createdAt: -1 }).lean();

    if (recentPending && now.getTime() - new Date(recentPending.lastOtpSentAt).getTime() < env.emailOtpResendSeconds * 1000) {
      const retryAfterSeconds = Math.ceil((env.emailOtpResendSeconds * 1000 - (now.getTime() - new Date(recentPending.lastOtpSentAt).getTime())) / 1000);
      return res.status(429).json({
        message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
        retryAfterSeconds
      });
    }

    // Invalidate all previous pending OTPs for this email before issuing a fresh code
    await PendingRegistration.deleteMany({ email, completedAt: null });

    const registrationId = generateOpaqueToken(18);
    const otp = generateOtp();
    const otpExpiresAt = new Date(now.getTime() + env.emailOtpTtlMinutes * 60 * 1000);
    const expiresAt = new Date(now.getTime() + PENDING_REG_TTL_MS);

    const pendingDoc = await PendingRegistration.create({
      registrationId,
      name: body.name,
      email,
      avatarStorageKey: avatarRecord.storageKey,
      avatarUrl: avatarRecord.url,
      otpHash: hashSecretValue(otp, `reg_otp:${registrationId}`),
      otpExpiresAt,
      otpAttempts: 0,
      lastOtpSentAt: now,
      createdIp: req.ip || '',
      expiresAt
    });

    let mailResult;
    try {
      mailResult = await sendOtpEmail({
        to: email,
        name: body.name,
        otp,
        purpose: 'register',
        ttlMinutes: env.emailOtpTtlMinutes
      });
    } catch (mailError) {
      await PendingRegistration.deleteOne({ _id: pendingDoc._id }).catch(() => {});
      return next(mailError);
    }

    return res.status(200).json({
      registrationId,
      expiresInSeconds: env.emailOtpTtlMinutes * 60,
      resendAfterSeconds: env.emailOtpResendSeconds,
      deliveryMode: mailResult?.mode || getEmailServiceStatus().mode,
      message: mailResult?.delivered
        ? 'A six-digit verification code has been sent to your email address.'
        : 'Development test mailer active: SMTP is not configured in .env yet.'
    });
  } catch (error) {
    return next(error);
  }
}

export async function resendRegisterOtp(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const { registrationId } = resendOtpSchema.parse(req.body);
    const now = new Date();

    const pending = await PendingRegistration.findOne({
      registrationId,
      completedAt: null,
      emailVerifiedAt: null,
      expiresAt: { $gt: now }
    }).select('+otpHash');

    if (!pending) {
      return res.status(400).json({ message: 'Verification session expired or invalid. Please request a new code.' });
    }

    const elapsedMs = now.getTime() - new Date(pending.lastOtpSentAt).getTime();
    if (elapsedMs < env.emailOtpResendSeconds * 1000) {
      const retryAfterSeconds = Math.ceil((env.emailOtpResendSeconds * 1000 - elapsedMs) / 1000);
      return res.status(429).json({
        message: `Please wait ${retryAfterSeconds} seconds before resending a code.`,
        retryAfterSeconds
      });
    }

    const otp = generateOtp();
    const prevHash = pending.otpHash;
    const prevSentAt = pending.lastOtpSentAt;
    const prevExpiresAt = pending.otpExpiresAt;
    const prevAttempts = pending.otpAttempts;

    pending.otpHash = hashSecretValue(otp, `reg_otp:${registrationId}`);
    pending.otpExpiresAt = new Date(now.getTime() + env.emailOtpTtlMinutes * 60 * 1000);
    pending.otpAttempts = 0;
    pending.lastOtpSentAt = now;
    await pending.save();

    let mailResult;
    try {
      mailResult = await sendOtpEmail({
        to: pending.email,
        name: pending.name,
        otp,
        purpose: 'register',
        ttlMinutes: env.emailOtpTtlMinutes
      });
    } catch (mailError) {
      pending.otpHash = prevHash;
      pending.lastOtpSentAt = prevSentAt;
      pending.otpExpiresAt = prevExpiresAt;
      pending.otpAttempts = prevAttempts;
      await pending.save().catch(() => {});
      return next(mailError);
    }

    return res.status(200).json({
      registrationId,
      expiresInSeconds: env.emailOtpTtlMinutes * 60,
      resendAfterSeconds: env.emailOtpResendSeconds,
      deliveryMode: mailResult?.mode || getEmailServiceStatus().mode,
      message: 'A new six-digit verification code has been sent.'
    });
  } catch (error) {
    return next(error);
  }
}

export async function verifyRegisterOtp(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const { registrationId, otp } = verifyOtpSchema.parse(req.body);
    const now = new Date();

    const pending = await PendingRegistration.findOneAndUpdate(
      {
        registrationId,
        completedAt: null,
        emailVerifiedAt: null,
        expiresAt: { $gt: now },
        otpExpiresAt: { $gt: now },
        otpAttempts: { $lt: env.emailOtpMaxAttempts }
      },
      { $inc: { otpAttempts: 1 } },
      { returnDocument: 'after' }
    ).select('+otpHash');

    if (!pending) {
      const existing = await PendingRegistration.findOne({
        registrationId,
        completedAt: null,
        emailVerifiedAt: null,
        expiresAt: { $gt: now }
      }).select('otpAttempts otpExpiresAt').lean();
      if (!existing) {
        return res.status(400).json({ message: 'Invalid or expired verification code.' });
      }
      if (new Date(existing.otpExpiresAt).getTime() <= now.getTime()) {
        return res.status(400).json({ message: 'This verification code has expired. Please request a new code.' });
      }
      return res.status(429).json({ message: 'Maximum verification attempts reached. Please request a new code.' });
    }

    const expected = hashSecretValue(otp, `reg_otp:${registrationId}`);
    if (!safeEqualHex(expected, pending.otpHash)) {
      const attemptsRemaining = Math.max(0, env.emailOtpMaxAttempts - pending.otpAttempts);
      return res.status(400).json({
        message: attemptsRemaining > 0
          ? `Incorrect verification code. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`
          : 'Maximum verification attempts reached. Please request a new code.',
        attemptsRemaining
      });
    }

    const completionToken = generateOpaqueToken(24);
    const consumed = await PendingRegistration.findOneAndUpdate(
      { _id: pending._id, emailVerifiedAt: null, otpHash: { $ne: 'consumed' } },
      {
        $set: {
          otpHash: 'consumed',
          emailVerifiedAt: now,
          completionTokenHash: hashSecretValue(completionToken, 'reg_complete'),
          completionTokenExpiresAt: new Date(now.getTime() + COMPLETION_TOKEN_TTL_MS)
        }
      },
      { returnDocument: 'after' }
    );
    if (!consumed) {
      return res.status(400).json({ message: 'This verification code has already been used. Please request a new code.' });
    }

    return res.status(200).json({
      verified: true,
      completionToken,
      email: pending.email,
      message: 'Email address verified successfully.'
    });
  } catch (error) {
    return next(error);
  }
}

export async function completeRegistration(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const body = completeSchema.parse(req.body);

    if (body.passwordConfirm !== undefined && body.password !== body.passwordConfirm) {
      return res.status(400).json({ message: 'Passwords do not match.' });
    }

    const normalizedPhone = validatePhoneE164(body.phoneNumber);
    if (!normalizedPhone) {
      return res.status(400).json({ message: 'Please enter a valid international phone number including its country dialing code.' });
    }

    const dobCheck = validateDobAndAge(body.dateOfBirth);
    if (dobCheck.error) {
      return res.status(400).json({ message: dobCheck.error });
    }

    const country = getCountry(body.countryOfOrigin);
    if (!country) {
      return res.status(400).json({ message: 'Please select a valid home country.' });
    }

    const now = new Date();
    const completionTokenHash = hashSecretValue(body.completionToken, 'reg_complete');
    const pending = await PendingRegistration.findOneAndUpdate(
      {
        registrationId: body.registrationId,
        emailVerifiedAt: { $ne: null },
        completedAt: null,
        completionTokenHash,
        completionTokenExpiresAt: { $gt: now }
      },
      {
        $set: { completedAt: now, completionTokenHash: null }
      },
      { returnDocument: 'after' }
    );

    if (!pending) {
      return res.status(400).json({ message: 'Registration verification expired or was already used. Please restart verification.' });
    }

    const restoreCompletion = async () => {
      await PendingRegistration.updateOne(
        { _id: pending._id },
        { $set: { completedAt: null, completionTokenHash } }
      ).catch(() => {});
    };

    const exists = await User.exists({ email: pending.email });
    if (exists) {
      return res.status(409).json({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'This email address is already associated with an ORBINETRA account. Please sign in or use Forgot Password.'
      });
    }

    let finalAvatarKey = pending.avatarStorageKey;
    let finalAvatarUrl = pending.avatarUrl;

    if (body.avatarUploadToken) {
      const replacementAvatar = await AvatarUpload.findOne({
        tokenHash: hashSecretValue(body.avatarUploadToken, 'avatar_upload'),
        consumedAt: null,
        expiresAt: { $gt: now }
      }).lean();
      if (replacementAvatar) {
        finalAvatarKey = replacementAvatar.storageKey;
        finalAvatarUrl = replacementAvatar.url;
      }
    }

    const claimedAvatar = await AvatarUpload.findOneAndUpdate(
      { storageKey: finalAvatarKey, consumedAt: null },
      { $set: { consumedAt: now } },
      { returnDocument: 'after' }
    );
    if (!claimedAvatar) {
      await restoreCompletion();
      return res.status(400).json({ message: 'Your uploaded profile photograph was already used or expired. Please restart registration.' });
    }

    let userId;
    let created;
    try {
      userId = await generateUniqueUserId();
      created = await User.create({
        userId,
        name: body.name || pending.name,
        email: pending.email,
        emailVerifiedAt: pending.emailVerifiedAt,
        avatarUrl: finalAvatarUrl,
        avatarStorageKey: finalAvatarKey,
        phoneNumber: normalizedPhone,
        dateOfBirth: dobCheck.dob,
        countryOfOrigin: country.code,
        password: body.password,
        accountStatus: 'active',
        onboardingComplete: true,
        preferences: {
          preferredCountry: country.code
        }
      });
    } catch (createError) {
      await AvatarUpload.updateOne({ _id: claimedAvatar._id }, { $set: { consumedAt: null } }).catch(() => {});
      if (createError?.code === 11000 && Object.keys(createError.keyPattern || {})[0] === 'email') {
        return res.status(409).json({
          code: 'EMAIL_ALREADY_REGISTERED',
          message: 'This email address is already associated with an ORBINETRA account. Please sign in or use Forgot Password.'
        });
      }
      await restoreCompletion();
      throw createError;
    }

    const hydrated = await User.findById(created._id).select('+phoneNumber +dateOfBirth +avatarStorageKey +tokenVersion');
    res.cookie('session', createToken(hydrated.id, hydrated.tokenVersion || 0), sessionCookieOptions());
    return res.status(201).json({ user: hydrated.ownProfile() });
  } catch (error) {
    return next(error);
  }
}

export function legacyRegisterRemoved(req, res) {
  return res.status(410).json({
    message: 'Direct registration has been replaced by ORBINETRA’s seven-step email OTP verification wizard.',
    code: 'USE_OTP_REGISTRATION'
  });
}

export async function login(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const body = loginSchema.parse(req.body);
    const { type, value } = normalizeIdentifier(body.identifier || body.email);

    const query = type === 'userId' ? { userId: value } : { email: value };
    const user = await User.findOne(query).select('+password +phoneNumber +dateOfBirth +avatarStorageKey +tokenVersion');

    let check;
    if (user) {
      check = await user.verifyPasswordWithUpgrade(body.password);
    } else {
      await verifyPasswordAndNeedsRehash(body.password, await getDummyPasswordHash()).catch(() => {});
      check = { valid: false, needsUpgrade: false };
    }

    if (!user || !check.valid) {
      return res.status(401).json({ message: 'Invalid credentials.' });
    }

    if (user.accountStatus === 'suspended') {
      return res.status(403).json({ message: 'This account has been suspended. Please contact support.' });
    }
    if (user.accountStatus === 'pending' || !user.emailVerifiedAt) {
      return res.status(403).json({
        message: 'Please verify your email address before signing in.',
        code: 'EMAIL_NOT_VERIFIED'
      });
    }

    // Transparently upgrade legacy bcryptjs hashes to Argon2id on successful login
    if (check.needsUpgrade) {
      user.password = body.password;
      await user.save();
    }

    res.cookie('session', createToken(user.id, user.tokenVersion || 0), sessionCookieOptions());
    return res.json({ user: user.ownProfile() });
  } catch (error) {
    return next(error);
  }
}

export async function requestForgotPasswordOtp(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const { identifier } = forgotRequestSchema.parse(req.body);
    const { type, value } = normalizeIdentifier(identifier);
    const query = type === 'userId' ? { userId: value } : { email: value };
    const now = new Date();

    const neutral = (resetId, mode) => ({
      resetId,
      expiresInSeconds: env.emailOtpTtlMinutes * 60,
      resendAfterSeconds: env.emailOtpResendSeconds,
      deliveryMode: mode,
      message: 'If an eligible account exists, a password reset code has been sent.'
    });

    const user = await User.findOne(query).select('_id name email accountStatus emailVerifiedAt').lean();
    if (!user || user.accountStatus === 'suspended') {
      return res.status(200).json(neutral(generateOpaqueToken(18), getEmailServiceStatus().mode));
    }

    const recentReset = await PasswordReset.findOne({
      userRef: user._id,
      usedAt: null,
      expiresAt: { $gt: now }
    }).sort({ createdAt: -1 }).lean();

    if (recentReset && now.getTime() - new Date(recentReset.lastOtpSentAt).getTime() < env.emailOtpResendSeconds * 1000) {
      // Return identical neutral 200 payload to prevent account enumeration via 429 timing/status
      return res.status(200).json(neutral(generateOpaqueToken(18), getEmailServiceStatus().mode));
    }

    // Invalidate previous unused password-reset OTPs for this account before issuing a new one
    await PasswordReset.deleteMany({ userRef: user._id, usedAt: null });

    const resetId = generateOpaqueToken(18);
    const otp = generateOtp();
    const doc = await PasswordReset.create({
      resetId,
      userRef: user._id,
      email: user.email,
      otpHash: hashSecretValue(otp, `reset_otp:${resetId}`),
      otpExpiresAt: new Date(now.getTime() + env.emailOtpTtlMinutes * 60 * 1000),
      otpAttempts: 0,
      lastOtpSentAt: now,
      expiresAt: new Date(now.getTime() + RESET_TTL_MS)
    });

    let mailResult;
    try {
      mailResult = await sendOtpEmail({
        to: user.email,
        name: user.name,
        otp,
        purpose: 'reset',
        ttlMinutes: env.emailOtpTtlMinutes
      });
    } catch (mailError) {
      await PasswordReset.deleteOne({ _id: doc._id }).catch(() => {});
      return next(mailError);
    }

    return res.status(200).json(neutral(resetId, mailResult?.mode || getEmailServiceStatus().mode));
  } catch (error) {
    return next(error);
  }
}

export async function verifyForgotPasswordOtp(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const { resetId, otp } = forgotVerifySchema.parse(req.body);
    const now = new Date();

    const record = await PasswordReset.findOneAndUpdate(
      {
        resetId,
        usedAt: null,
        verifiedAt: null,
        expiresAt: { $gt: now },
        otpExpiresAt: { $gt: now },
        otpAttempts: { $lt: env.emailOtpMaxAttempts }
      },
      { $inc: { otpAttempts: 1 } },
      { returnDocument: 'after' }
    ).select('+otpHash');

    if (!record) {
      const existing = await PasswordReset.findOne({
        resetId,
        usedAt: null,
        verifiedAt: null,
        expiresAt: { $gt: now }
      }).select('otpAttempts otpExpiresAt').lean();
      if (!existing) {
        return res.status(400).json({ message: 'Invalid or expired reset code.' });
      }
      if (new Date(existing.otpExpiresAt).getTime() <= now.getTime()) {
        return res.status(400).json({ message: 'This reset code has expired. Please request a new one.' });
      }
      return res.status(429).json({ message: 'Maximum verification attempts reached. Please request a new reset code.' });
    }

    const expected = hashSecretValue(otp, `reset_otp:${resetId}`);
    if (!safeEqualHex(expected, record.otpHash)) {
      return res.status(400).json({ message: 'Incorrect reset code.' });
    }

    const resetToken = generateOpaqueToken(24);
    const consumed = await PasswordReset.findOneAndUpdate(
      { _id: record._id, verifiedAt: null, otpHash: { $ne: 'consumed' } },
      {
        $set: {
          otpHash: 'consumed',
          verifiedAt: now,
          resetTokenHash: hashSecretValue(resetToken, 'pwd_reset'),
          resetTokenExpiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS)
        }
      },
      { returnDocument: 'after' }
    );
    if (!consumed) {
      return res.status(400).json({ message: 'This reset code has already been used. Please request a new one.' });
    }

    return res.status(200).json({ verified: true, resetToken });
  } catch (error) {
    return next(error);
  }
}

export async function resetPassword(req, res, next) {
  try {
    if (!databaseReady()) return unavailable(res);
    const body = forgotResetSchema.parse(req.body);
    if (body.passwordConfirm !== undefined && body.password !== body.passwordConfirm) {
      return res.status(400).json({ message: 'Passwords do not match.' });
    }

    const now = new Date();
    const record = await PasswordReset.findOneAndUpdate(
      {
        resetId: body.resetId,
        verifiedAt: { $ne: null },
        usedAt: null,
        resetTokenHash: hashSecretValue(body.resetToken, 'pwd_reset'),
        resetTokenExpiresAt: { $gt: now }
      },
      { $set: { usedAt: now, resetTokenHash: null } },
      { returnDocument: 'after' }
    );

    if (!record) {
      return res.status(400).json({ message: 'Password reset token is invalid, expired, or already used.' });
    }

    const user = await User.findById(record.userRef).select('+password +tokenVersion');
    if (!user || user.accountStatus === 'suspended') {
      return res.status(400).json({ message: 'Password reset could not be completed.' });
    }

    user.password = body.password;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    if (!user.emailVerifiedAt) {
      user.emailVerifiedAt = now;
      if (user.accountStatus === 'pending') user.accountStatus = 'active';
    }
    await user.save();

    return res.status(200).json({ message: 'Password updated successfully. You can now sign in with your new password.' });
  } catch (error) {
    return next(error);
  }
}

export async function logout(req, res) {
  const token = req.cookies?.session;
  if (token && databaseReady()) {
    try {
      const payload = jwt.verify(token, env.jwtSecret);
      if (payload?.sub) {
        await User.updateOne({ _id: payload.sub }, { $inc: { tokenVersion: 1 } });
      }
    } catch {
      // Expired/invalid cookie still cleared cleanly
    }
  }
  res.clearCookie('session', { ...sessionCookieOptions(), maxAge: undefined });
  res.status(204).end();
}

export function me(req, res) {
  res.json({ user: req.user.ownProfile() });
}
