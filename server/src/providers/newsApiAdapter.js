import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';
import { executeWithResilience } from './providerResilience.js';

const NEWSAPI_CATEGORY_MAP = {
  Business: 'business',
  Entertainment: 'entertainment',
  Health: 'health',
  Science: 'science',
  Sports: 'sports',
  Technology: 'technology',
  World: 'general',
  Politics: 'general',
  National: 'general'
};

export const newsApiProviderMeta = {
  providerId: 'newsapi',
  name: 'NewsAPI.org v2',
  kind: 'aggregator_api',
  docsUrl: 'https://newsapi.org/docs/v2',
  dailyLimit: 100,
  supportsHistorical: false,
  archiveStartDate: null,
  notes: 'Developer tier: 100 req/day, localhost/dev only, 24h delay, ~30-day lookback (returns HTTP 426 for older dates). Business plan required for production & 5-year history.'
};

export async function fetchFromNewsApi({ country, startIso, endIso, query, category = 'All', language = 'en', live = true, scope = 'all' } = {}) {
  if (!env.newsApiKey) return [];

  const hasCountry = Boolean(country?.code && country.code !== 'ALL');
  const useHeadlines = live && scope !== 'about' && hasCountry;
  const url = new URL(`https://newsapi.org/v2/${useHeadlines ? 'top-headlines' : 'everything'}`);
  url.searchParams.set('pageSize', '20');

  if (useHeadlines) {
    url.searchParams.set('country', country.code.toLowerCase());
    const mapped = NEWSAPI_CATEGORY_MAP[category];
    if (mapped && mapped !== 'general') url.searchParams.set('category', mapped);
    if (query) url.searchParams.set('q', query);
  } else {
    const terms = [];
    if (query) terms.push(query);
    if (hasCountry) terms.push(`"${country.name}"`);
    if (category && category !== 'All') terms.push(category);
    url.searchParams.set('q', terms.join(' AND ') || 'world');
    if (startIso) url.searchParams.set('from', startIso);
    if (endIso) url.searchParams.set('to', endIso);
    url.searchParams.set('sortBy', 'publishedAt');
    if (language && language !== 'all') url.searchParams.set('language', language);
  }

  return executeWithResilience({
    providerId: 'newsapi',
    providerName: 'NewsAPI.org v2',
    cacheKey: url.toString(),
    countryCode: hasCountry ? country.code : null,
    cacheTtlMs: live ? 5 * 60 * 1000 : 15 * 60 * 1000,
    fn: async () => {
      let response;
      try {
        response = await fetch(url, {
          headers: { Accept: 'application/json', 'X-Api-Key': env.newsApiKey },
          signal: AbortSignal.timeout(8000)
        });
      } catch (err) {
        throw new ProviderError({
          state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
          statusCode: 503,
          providerId: 'newsapi',
          providerName: 'NewsAPI.org v2',
          message: `NewsAPI.org connection error: ${err.message}`
        });
      }

      const rawText = await response.text();
      let payload = {};
      try { payload = JSON.parse(rawText); } catch { payload = {}; }

      if (!response.ok) {
        throw classifyProviderHttpError({
          providerId: 'newsapi',
          providerName: 'NewsAPI.org v2',
          status: response.status,
          payload,
          rawText,
          retryAfter: response.headers?.get?.('retry-after') || null
        });
      }

      return (payload.articles || [])
        .filter((item) => item?.title && item.title !== '[Removed]' && item.url && !String(item.url).includes('removed.com'))
        .map((item) => normalizeArticleRecord({
          providerId: 'newsapi',
          providerName: 'NewsAPI.org v2',
          providerArticleId: item.url,
          title: item.title,
          url: item.url,
          excerpt: item.description,
          content: item.content || item.description,
          imageUrl: item.urlToImage,
          publishedAt: item.publishedAt,
          author: item.author || item.source?.name,
          rawCategories: [category === 'All' ? 'World' : category],
          defaultCategory: category === 'All' ? 'World' : category,
          publisherName: item.source?.name || 'Global Wire',
          publisherCountry: useHeadlines && hasCountry ? country.code : undefined,
          explicitCountryCode: hasCountry ? country.code : undefined,
          language: 'en'
        }))
        .filter(Boolean);
    }
  });
}
