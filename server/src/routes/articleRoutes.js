import { Router } from 'express';
import { getOne, list, refresh, trending } from '../controllers/articleController.js';
import { requireAuth, allowRoles } from '../middleware/auth.js';

const router = Router();

router.get('/', list);
router.get('/trending', trending);
router.post('/refresh', requireAuth, allowRoles('editor', 'admin'), refresh);
router.get('/:slug', getOne);

export default router;
