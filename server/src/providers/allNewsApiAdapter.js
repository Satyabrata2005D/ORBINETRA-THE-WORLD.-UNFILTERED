import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { NewsProviderInterface } from './providerInterface.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';
import { executeWithResilience } from './providerResilience.js';

export const allNewsApiProviderMeta = {
  providerId: 'allnewsapi',
  name: 'AllNewsAPI',
  kind: 'aggregator_api',
  docsUrl: 'https://allnewsapi.com/docs',
  dailyLimit: 50,
  supportsHistorical: true,
  archiveStartDate: null,
  supportsEventSearch: false,
  notes: 'Free plan: 50 req/day, up to 5 items/request, 30-day archive window, keyword search across 244 countries (country/category/lang query parameters and >30-day history require paid tier).'
};

function parsePublishedAt(raw) {
  if (!raw) return null;
  let isoLike = String(raw).trim().replace(/^(\d{4}-\d{2}-\d{2})\s+/, '$1T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(isoLike)) {
    isoLike = `${isoLike}Z`;
  }
  const dt = new Date(isoLike);
  return Number.isNaN(dt.getTime()) ? null : isoLike;
}

function normalizeAllNewsItem(item, { country, category = 'All' } = {}) {
  const authorName = Array.isArray(item.authors)
    ? item.authors.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean).join(', ')
    : item.author;

  const itemCountry = typeof item.country === 'string' && item.country.length === 2
    ? item.country.toUpperCase()
    : undefined;

  return normalizeArticleRecord({
    providerId: 'allnewsapi',
    providerName: 'AllNewsAPI',
    providerArticleId: item.url,
    title: item.title,
    url: item.url,
    excerpt: item.description,
    content: item.content || item.description,
    imageUrl: item.image,
    publishedAt: parsePublishedAt(item.publishedAt || item.published_at || item.date),
    author: authorName || item.source?.name,
    rawCategories: [item.category, category === 'All' ? 'World' : category].filter(Boolean),
    defaultCategory: category === 'All' ? 'World' : category,
    publisherName: item.source?.name || 'AllNewsAPI Wire',
    publisherCountry: itemCountry,
    explicitCountryCode: (country?.code && country.code !== 'ALL') ? country.code : itemCountry,
    language: item.lang || 'en'
  });
}

export class AllNewsApiProvider extends NewsProviderInterface {
  constructor() {
    super(allNewsApiProviderMeta);
  }

  isConfigured() {
    return Boolean(env.allNewsApiKey);
  }

  async fetchJson(url) {
    if (!this.isConfigured()) {
      throw new ProviderError({
        state: RESPONSE_STATES.AUTHENTICATION_ERROR,
        statusCode: 401,
        providerId: this.providerId,
        providerName: this.name,
        message: 'ALLNEWSAPI_KEY is not configured on the server.'
      });
    }

    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(9000)
      });
    } catch (err) {
      throw new ProviderError({
        state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
        statusCode: 503,
        providerId: this.providerId,
        providerName: this.name,
        message: `AllNewsAPI connection error: ${err.message}`
      });
    }

    const rawText = await response.text();
    let payload = {};
    try { payload = JSON.parse(rawText); } catch { payload = {}; }

    if (!response.ok) {
      throw classifyProviderHttpError({
        providerId: this.providerId,
        providerName: this.name,
        status: response.status,
        payload,
        rawText,
        retryAfter: response.headers?.get?.('retry-after') || null
      });
    }

    return payload;
  }

  async fetchArticles({ country, startIso, endIso, query, category = 'All', live = true, scope = 'all', page = 1, limit = 5 } = {}) {
    const hasCountry = Boolean(country?.code && country.code !== 'ALL');
    const maxItems = Math.min(5, Math.max(1, Number(limit) || 5));

    // Use Free-tier compatible endpoints cleanly without wasting quota on rejected query parameters:
    // - Unfiltered live headlines -> /headlines?apikey=...&max=...
    // - Country/category/keyword/recent-date queries -> /search?apikey=...&q=...&max=...
    const terms = [];
    if (query) terms.push(query);
    if (hasCountry && scope !== 'published_in') terms.push(`"${country.name}"`);
    else if (hasCountry && scope === 'published_in') terms.push(country.name);
    if (category && category !== 'All' && category !== 'Breaking') terms.push(category);

    const searchQuery = terms.join(' ').trim();
    const useHeadlinesOnly = Boolean(live && !searchQuery && !startIso && !endIso);

    const url = new URL(`https://api.allnewsapi.com/${useHeadlinesOnly ? 'headlines' : 'search'}`);
    url.searchParams.set('apikey', env.allNewsApiKey);
    url.searchParams.set('max', String(maxItems));

    if (!useHeadlinesOnly) {
      url.searchParams.set('q', searchQuery || 'world');
      if (page > 1) url.searchParams.set('page', String(page));
      if (startIso) url.searchParams.set('startDate', startIso);
      if (endIso) url.searchParams.set('endDate', endIso);
    }

    const cacheUrl = new URL(url.toString());
    cacheUrl.searchParams.delete('apikey');

    return executeWithResilience({
      providerId: this.providerId,
      providerName: this.name,
      cacheKey: cacheUrl.toString(),
      countryCode: hasCountry ? country.code : null,
      cacheTtlMs: live ? 5 * 60 * 1000 : 15 * 60 * 1000,
      fn: async () => {
        const payload = await this.fetchJson(url);
        const rawArticles = payload?.articles || payload?.data || payload?.results || [];
        const articles = rawArticles
          .map((item) => normalizeAllNewsItem(item, { country, category }))
          .filter(Boolean);

        return {
          articles,
          totalResults: payload?.totalArticles || articles.length
        };
      }
    });
  }
}

export const allNewsApiProvider = new AllNewsApiProvider();
