import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import {
  bookmarks,
  changePassword,
  emailImmutableBlocked,
  toggleBookmark,
  updateAvatar,
  updatePreferences,
  updateProfile
} from '../controllers/userController.js';
import { requireAuth } from '../middleware/auth.js';
import { MAX_AVATAR_BYTES } from '../services/avatarStorageService.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AVATAR_BYTES, files: 1 }
});

const avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 200 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many photo uploads. Please wait a few minutes.' }
});

const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 200 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password change attempts. Please wait a few minutes.' }
});

router.use(requireAuth);
router.get('/bookmarks', bookmarks);
router.post('/bookmarks/:articleId', toggleBookmark);
router.patch('/profile', updateProfile);
router.post('/avatar', avatarLimiter, upload.single('avatar'), updateAvatar);
router.patch('/password', passwordLimiter, changePassword);
router.post('/email/request-otp', emailImmutableBlocked);
router.post('/email/verify', emailImmutableBlocked);
router.patch('/preferences', updatePreferences);

export default router;
