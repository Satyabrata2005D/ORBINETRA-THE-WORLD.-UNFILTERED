import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { NewsProviderInterface } from './providerInterface.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';
import { executeWithResilience } from './providerResilience.js';

const WNA_CATEGORY_MAP = {
  Politics: 'politics',
  Business: 'business',
  Technology: 'technology',
  Science: 'science',
  Health: 'health',
  Sports: 'sports',
  Entertainment: 'entertainment',
  Education: 'education',
  Environment: 'environment',
  Culture: 'culture',
  Climate: 'environment'
};

export const worldNewsApiProviderMeta = {
  providerId: 'worldnewsapi',
  name: 'World News API',
  kind: 'aggregator_api',
  docsUrl: 'https://worldnewsapi.com/docs/',
  dailyLimit: 50,
  supportsHistorical: true,
  archiveStartDate: null,
  supportsEventSearch: false,
  notes: 'Free plan: 50 quota points/day across 210+ countries via /search-news & /top-news (30-day archive lookback on Free/Starter plan).'
};

function parsePublishDateUtc(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  // World News API commonly returns "YYYY-MM-DD HH:mm:ss" in UTC without Z suffix
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace(' ', 'T')}Z`;
  }
  return trimmed;
}

function publisherFromUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '');
    return host || 'World News Source';
  } catch {
    return 'World News Source';
  }
}

function normalizeWorldNewsItem(item, { country, category = 'All' } = {}) {
  const authorName = Array.isArray(item.authors) && item.authors.length
    ? item.authors.filter(Boolean).join(', ')
    : item.author;

  const sourceCountry = typeof item.source_country === 'string' && item.source_country.length === 2
    ? item.source_country.toUpperCase()
    : undefined;

  return normalizeArticleRecord({
    providerId: 'worldnewsapi',
    providerName: 'World News API',
    providerArticleId: item.id ? String(item.id) : item.url,
    title: item.title,
    url: item.url,
    excerpt: item.summary || (item.text ? String(item.text).slice(0, 480) : item.title),
    content: item.text || item.summary || item.title,
    imageUrl: item.image,
    publishedAt: parsePublishDateUtc(item.publish_date),
    author: authorName || publisherFromUrl(item.url),
    rawCategories: [item.category, category === 'All' ? 'World' : category].filter(Boolean),
    defaultCategory: category === 'All' ? 'World' : category,
    publisherName: publisherFromUrl(item.url),
    publisherCountry: sourceCountry,
    explicitCountryCode: (country?.code && country.code !== 'ALL') ? country.code : sourceCountry,
    language: item.language || 'en'
  });
}

export class WorldNewsApiProvider extends NewsProviderInterface {
  constructor() {
    super(worldNewsApiProviderMeta);
  }

  isConfigured() {
    return Boolean(env.worldNewsApiKey);
  }

  async getJson(url) {
    if (!this.isConfigured()) {
      throw new ProviderError({
        state: RESPONSE_STATES.AUTHENTICATION_ERROR,
        statusCode: 401,
        providerId: this.providerId,
        providerName: this.name,
        message: 'WORLD_NEWS_API_KEY is not configured on the server.'
      });
    }

    let response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'x-api-key': env.worldNewsApiKey
        },
        signal: AbortSignal.timeout(15000)
      });
    } catch (err) {
      throw new ProviderError({
        state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
        statusCode: 503,
        providerId: this.providerId,
        providerName: this.name,
        message: `World News API connection error: ${err.message}`
      });
    }

    const rawText = await response.text();
    let payload = {};
    try { payload = JSON.parse(rawText); } catch { payload = {}; }

    if (!response.ok || payload?.status === 'failure') {
      const vendorStatus = Number(payload?.code);
      const mappedStatus = !response.ok
        ? response.status
        : (Number.isInteger(vendorStatus) && vendorStatus >= 400 && vendorStatus <= 599 ? vendorStatus : 400);
      throw classifyProviderHttpError({
        providerId: this.providerId,
        providerName: this.name,
        status: mappedStatus,
        payload,
        rawText,
        retryAfter: response.headers?.get?.('retry-after') || null
      });
    }

    return {
      payload,
      quotaLeft: response.headers.get('x-api-quota-left'),
      quotaUsed: response.headers.get('x-api-quota-used')
    };
  }

  async fetchArticles({ country, startIso, endIso, query, category = 'All', language = 'en', live = true, scope = 'all', page = 1, limit = 10 } = {}) {
    const hasCountry = Boolean(country?.code && country.code !== 'ALL');
    const number = Math.min(20, Math.max(1, Number(limit) || 10));
    const offset = (Math.max(1, Number(page) || 1) - 1) * number;

    const useTopNews = Boolean(live && hasCountry && !query && category === 'All' && scope !== 'about' && !startIso && language !== 'all');
    const url = new URL(`https://api.worldnewsapi.com/${useTopNews ? 'top-news' : 'search-news'}`);

    if (useTopNews) {
      url.searchParams.set('source-country', country.code.toLowerCase());
      url.searchParams.set('language', language || 'en');
    } else {
      if (language && language !== 'all') url.searchParams.set('language', language);
      url.searchParams.set('number', String(number));
      if (offset > 0) url.searchParams.set('offset', String(offset));
      url.searchParams.set('sort', 'publish-time');
      url.searchParams.set('sort-direction', 'DESC');

      if (hasCountry) {
        if (scope === 'published_in') {
          url.searchParams.set('source-country', country.code.toLowerCase());
        } else if (scope === 'about') {
          url.searchParams.set('text', query ? `${country.name} ${query}` : country.name);
        } else {
          url.searchParams.set('source-country', country.code.toLowerCase());
        }
      }

      if (query && !(hasCountry && scope === 'about')) {
        url.searchParams.set('text', query);
      }

      const mappedCat = WNA_CATEGORY_MAP[category];
      if (mappedCat) {
        url.searchParams.set('categories', mappedCat);
      } else if (category && !['All', 'Breaking', 'World', 'National', 'Regional'].includes(category) && !url.searchParams.has('text')) {
        url.searchParams.set('text', category);
      }

      if (startIso) url.searchParams.set('earliest-publish-date', `${startIso} 00:00:00`);
      if (endIso) url.searchParams.set('latest-publish-date', `${endIso} 23:59:59`);
    }

    return executeWithResilience({
      providerId: this.providerId,
      providerName: this.name,
      cacheKey: url.toString(),
      countryCode: hasCountry ? country.code : null,
      cacheTtlMs: live ? 5 * 60 * 1000 : 15 * 60 * 1000,
      fn: async () => {
        const { payload, quotaLeft, quotaUsed } = await this.getJson(url);
        const rawNews = useTopNews
          ? (payload?.top_news || []).flatMap((cluster) => cluster.news || [])
          : (payload?.news || []);

        const articles = rawNews
          .slice(0, number)
          .map((item) => normalizeWorldNewsItem(item, { country, category }))
          .filter(Boolean);

        return {
          articles,
          totalResults: payload?.available || articles.length,
          quotaLeft: quotaLeft !== null ? Number(quotaLeft) : null,
          quotaUsed: quotaUsed !== null ? Number(quotaUsed) : null
        };
      }
    });
  }
}

export const worldNewsApiProvider = new WorldNewsApiProvider();
