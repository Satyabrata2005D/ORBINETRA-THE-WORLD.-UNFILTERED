import { z } from 'zod';
import { FILTER_CATEGORIES } from '../data/categories.js';
import { getArticle, getTrendingArticles, listArticles, refreshFromProvider } from '../services/newsService.js';

const querySchema = z.object({
  category: z.enum(FILTER_CATEGORIES).optional(),
  query: z.string().trim().max(100).optional(),
  sort: z.enum(['latest', 'trending']).optional(),
  breaking: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(30).optional()
});

export async function list(req, res, next) {
  try {
    const parsed = querySchema.parse(req.query);
    const result = await listArticles({
      ...parsed,
      breaking: parsed.breaking === 'true'
    });
    res.json(result);
  } catch (error) { next(error); }
}

export async function getOne(req, res, next) {
  try {
    const article = await getArticle(req.params.slug);
    if (!article) return res.status(404).json({ message: 'Article not found.' });
    return res.json({ article });
  } catch (error) { return next(error); }
}

export async function trending(req, res, next) {
  try { res.json({ articles: await getTrendingArticles() }); } catch (error) { next(error); }
}

export async function refresh(req, res, next) {
  try { res.json(await refreshFromProvider()); } catch (error) { next(error); }
}
