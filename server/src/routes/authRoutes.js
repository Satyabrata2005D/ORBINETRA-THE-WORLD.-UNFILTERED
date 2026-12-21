import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import {
  completeRegistration,
  getCallingCodes,
  legacyRegisterRemoved,
  login,
  logout,
  me,
  requestForgotPasswordOtp,
  requestRegisterOtp,
  resendRegisterOtp,
  resetPassword,
  uploadRegisterAvatar,
  verifyForgotPasswordOtp,
  verifyRegisterOtp
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { MAX_AVATAR_BYTES } from '../services/avatarStorageService.js';
import { env } from '../config/env.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AVATAR_BYTES, files: 1 }
});

const isTest = env.nodeEnv === 'test';
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 300 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many verification code requests. Please wait a few minutes.' }
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 300 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many sign-in attempts. Please wait a few minutes.' }
});
const avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 300 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many image uploads. Please wait a few minutes.' }
});

router.get('/calling-codes', getCallingCodes);
router.post('/register/avatar', avatarLimiter, upload.single('avatar'), uploadRegisterAvatar);
router.post('/register/request-otp', otpLimiter, requestRegisterOtp);
router.post('/register/resend-otp', otpLimiter, resendRegisterOtp);
router.post('/register/verify-otp', otpLimiter, verifyRegisterOtp);
router.post('/register/complete', otpLimiter, completeRegistration);
router.post('/register', legacyRegisterRemoved);

router.post('/login', loginLimiter, login);
router.post('/forgot-password/request-otp', otpLimiter, requestForgotPasswordOtp);
router.post('/forgot-password/verify-otp', otpLimiter, verifyForgotPasswordOtp);
router.post('/forgot-password/reset', otpLimiter, resetPassword);

router.post('/logout', logout);
router.get('/me', requireAuth, me);

export default router;
