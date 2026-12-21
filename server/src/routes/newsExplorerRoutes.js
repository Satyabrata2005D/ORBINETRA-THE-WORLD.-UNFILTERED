import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { allowRoles, optionalAuth, requireAuth } from '../middleware/auth.js';
import { list } from '../controllers/articleController.js';
import {
  byCountryParam,
  byEventDate,
  dateAvailability,
  explore,
  latest,
  listCountries,
  listPriorityCountries,
  priorityFeed,
  refreshHistoricalDate,
  refreshNews,
  search,
  sources,
  streamUpdates,
  syncStatus
} from '../controllers/newsExplorerController.js';

const router = Router();

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Refresh rate limit reached. Please wait a few minutes.' }
});

router.get('/', list);
router.get('/latest', latest);
router.get('/search', search);
router.get('/sources', sources);
router.get('/sync-status', optionalAuth, syncStatus);
router.get('/stream', optionalAuth, streamUpdates);
router.post('/refresh', requireAuth, allowRoles('editor', 'admin'), refreshLimiter, refreshNews);
router.get('/countries', listCountries);
router.get('/priority-countries', listPriorityCountries);
router.get('/priority-feed', priorityFeed);
router.get('/country/:countryCode', optionalAuth, byCountryParam);
router.get('/by-country/:countryCode', optionalAuth, byCountryParam);
router.get('/by-date', optionalAuth, explore);
router.get('/by-event-date', optionalAuth, byEventDate);
router.get('/date-range', optionalAuth, explore);
router.get('/date-availability', dateAvailability);
router.post('/archive/refresh', requireAuth, allowRoles('editor', 'admin'), refreshLimiter, refreshHistoricalDate);
router.get('/explore', optionalAuth, explore);
router.get('/archive', optionalAuth, explore);

export default router;
