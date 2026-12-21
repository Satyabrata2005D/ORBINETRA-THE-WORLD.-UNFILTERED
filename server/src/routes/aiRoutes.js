import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { allowRoles, optionalAuth, requireAuth } from '../middleware/auth.js';
import {
  approveArticle,
  generateArticleEndpoint,
  generateImageEndpoint,
  getAIProviderStatus,
  getAIProviderUsage,
  getArticleVerification,
  getEditorialPending,
  getEditorialQueue,
  getResearchJob,
  getResearchJobSources,
  getResearchJobVerification,
  listResearchJobs,
  patchAISettings,
  rejectArticle,
  retractArticle,
  runVerification,
  serveGeneratedImage,
  startResearchJob
} from '../controllers/aiController.js';

const router = Router();

const aiJobLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'AI research rate limit reached. Please wait before starting another job.' }
});

// Research jobs (restricted to editor/admin to protect API spend & prevent unpublished draft exposure)
router.post('/ai-research/start', requireAuth, allowRoles('editor', 'admin'), aiJobLimiter, startResearchJob);
router.get('/ai-research/jobs', requireAuth, allowRoles('editor', 'admin'), listResearchJobs);
router.get('/ai-research/:jobId', requireAuth, allowRoles('editor', 'admin'), getResearchJob);
router.get('/ai-research/:jobId/sources', requireAuth, allowRoles('editor', 'admin'), getResearchJobSources);
router.get('/ai-research/:jobId/verification', requireAuth, allowRoles('editor', 'admin'), getResearchJobVerification);

// Verification
router.post('/ai-verification/run', requireAuth, allowRoles('editor', 'admin'), runVerification);
router.get('/ai-verification/:articleId', optionalAuth, getArticleVerification);

// AI Articles & Editorial Approval
router.post('/ai-articles/generate', requireAuth, allowRoles('editor', 'admin'), aiJobLimiter, generateArticleEndpoint);
router.post('/ai-articles/:articleId/approve', requireAuth, allowRoles('editor', 'admin'), approveArticle);
router.post('/ai-articles/:articleId/reject', requireAuth, allowRoles('editor', 'admin'), rejectArticle);
router.post('/ai-articles/:articleId/retract', requireAuth, allowRoles('editor', 'admin'), retractArticle);

// AI Images & Safe Delivery
router.post('/ai-images/generate', requireAuth, allowRoles('editor', 'admin'), aiJobLimiter, generateImageEndpoint);
router.get('/ai-images/file/:filename', serveGeneratedImage);

// Editorial Review Queue
router.get('/editorial/queue', requireAuth, allowRoles('editor', 'admin'), getEditorialQueue);
router.get('/editorial/pending', requireAuth, allowRoles('editor', 'admin'), getEditorialPending);

// AI Provider Health, Usage & Admin Settings
router.get('/ai/providers/status', optionalAuth, getAIProviderStatus);
router.get('/ai/providers/usage', requireAuth, allowRoles('editor', 'admin'), getAIProviderUsage);
router.get('/ai/settings', requireAuth, allowRoles('admin'), getAIProviderStatus);
router.patch('/ai/settings', requireAuth, allowRoles('admin'), patchAISettings);

export default router;
