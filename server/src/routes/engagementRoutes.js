import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import {
  getNewsletterStatus,
  submitContact,
  subscribeNewsletter,
  unsubscribeAuthenticated,
  unsubscribeByToken
} from '../controllers/engagementController.js';

const router = Router();

const engagementLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 200 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many submissions. Please wait a few minutes and try again.' }
});

router.post('/contact', engagementLimiter, submitContact);
router.get('/newsletter/status', optionalAuth, getNewsletterStatus);
router.post('/newsletter', engagementLimiter, optionalAuth, subscribeNewsletter);
router.post('/newsletter/unsubscribe', requireAuth, unsubscribeAuthenticated);
router.get('/newsletter/unsubscribe', unsubscribeByToken);

export default router;
