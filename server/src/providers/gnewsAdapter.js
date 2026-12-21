import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';
import { executeWithResilience } from './providerResilience.js';

const GNEWS_CATEGORY_MAP = {
  All: 'general',
  Breaking: 'general',
  World: 'world',
  National: 'nation',
  Regional: 'nation',
  Politics: 'nation',
  Business: 'business',
  Technology: 'technology',
  Science: 'science',
  Health: 'health',
  Sports: 'sports',
  Entertainment: 'entertainment',
  Education: 'general',
  Crime: 'general',
  Environment: 'science',
  Culture: 'entertainment',
  Climate: 'science'
};

export const gnewsProviderMeta = {
  providerId: 'gnews',
  name: 'GNews API v4',
  kind: 'aggregator_api',
  docsUrl: 'https://gnews.io/docs/v4',
  dailyLimit: 100,
  supportsHistorical: true,
  archiveStartDate: null,
  notes: 'Free tier: 100 req/day, 12h delay, 30-day historical window only (strips older articles with articlesRemovedFromResponse). Paid plans unlock archive since 2020.'
};

export async function fetchFromGnews({ country, startIso, endIso, query, category = 'All', language = 'en', live = true, scope = 'all' } = {}) {
  if (!env.gnewsApiKey) return [];

  const useHeadlines = live && scope !== 'about';
  const url = new URL(`https://gnews.io/api/v4/${useHeadlines ? 'top-headlines' : 'search'}`);
  if (language && language !== 'all') url.searchParams.set('lang', language);
  url.searchParams.set('max', '10');

  if (useHeadlines) {
    if (country?.code && country.code !== 'ALL') url.searchParams.set('country', country.code.toLowerCase());
    url.searchParams.set('category', GNEWS_CATEGORY_MAP[category] || 'general');
    if (query) url.searchParams.set('q', query);
  } else {
    const terms = [];
    if (country?.name && country.code !== 'ALL' && scope !== 'published_in') terms.push(`"${country.name}"`);
    if (query) terms.push(query);
    if (category && category !== 'All') terms.push(category);
    url.searchParams.set('q', terms.join(' AND ') || 'world');
    if (country?.code && country.code !== 'ALL' && scope === 'published_in') {
      url.searchParams.set('country', country.code.toLowerCase());
    }
    if (startIso) url.searchParams.set('from', `${startIso}T00:00:00Z`);
    if (endIso) url.searchParams.set('to', `${endIso}T23:59:59Z`);
  }

  const cacheKey = url.toString();
  return executeWithResilience({
    providerId: 'gnews',
    providerName: 'GNews API v4',
    cacheKey,
    countryCode: country?.code || null,
    cacheTtlMs: live ? 5 * 60 * 1000 : 15 * 60 * 1000,
    fn: async () => {
      let response;
      try {
        response = await fetch(url, {
          headers: { Accept: 'application/json', 'X-Api-Key': env.gnewsApiKey },
          signal: AbortSignal.timeout(9000)
        });
      } catch (err) {
        throw new ProviderError({
          state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
          statusCode: 503,
          providerId: 'gnews',
          providerName: 'GNews API v4',
          message: `GNews connection error: ${err.message}`
        });
      }

      const rawText = await response.text();
      let payload = {};
      try { payload = JSON.parse(rawText); } catch { payload = {}; }

      if (!response.ok) {
        throw classifyProviderHttpError({
          providerId: 'gnews',
          providerName: 'GNews API v4',
          status: response.status,
          payload,
          rawText,
          retryAfter: response.headers?.get?.('retry-after') || null
        });
      }

      const removedNotice = payload?.articlesRemovedFromResponse?.historicalArticles?.message;
      if ((!payload.articles || payload.articles.length === 0) && removedNotice) {
        throw new ProviderError({
          state: RESPONSE_STATES.PLAN_RESTRICTION,
          statusCode: 426,
          providerId: 'gnews',
          providerName: 'GNews API v4',
          message: removedNotice,
          details: { totalArticlesMatchedBeforeFilter: payload.totalArticles || 0 }
        });
      }

      return (payload.articles || [])
        .map((item) => normalizeArticleRecord({
          providerId: 'gnews',
          providerName: 'GNews API v4',
          providerArticleId: item.url,
          title: item.title,
          url: item.url,
          excerpt: item.description,
          content: item.content || item.description,
          imageUrl: item.image,
          publishedAt: item.publishedAt,
          author: item.source?.name || 'GNews Publisher',
          rawCategories: [category === 'All' ? 'World' : category],
          defaultCategory: category === 'All' ? 'World' : category,
          publisherName: item.source?.name || 'Global Wire',
          publisherCountry: scope === 'published_in' && country?.code !== 'ALL' ? country?.code : undefined,
          explicitCountryCode: country?.code && country.code !== 'ALL' ? country.code : undefined,
          language: 'en'
        }))
        .filter(Boolean);
    }
  });
}
