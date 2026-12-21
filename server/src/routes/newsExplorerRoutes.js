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
router.post('/refresh', optionalAuth, refreshLimiter, refreshNews);
router.get('/countries', listCountries);
router.get('/priority-countries', listPriorityCountries);
router.get('/priority-feed', priorityFeed);
router.get('/country/:countryCode', byCountryParam);
router.get('/by-country/:countryCode', byCountryParam);
router.get('/by-date', explore);
router.get('/by-event-date', byEventDate);
router.get('/date-range', explore);
router.get('/date-availability', dateAvailability);
router.post('/archive/refresh', optionalAuth, refreshLimiter, refreshHistoricalDate);
router.get('/explore', explore);
router.get('/archive', explore);

export default router;
