import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { NewsProviderInterface } from './providerInterface.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';

const MEDIASTACK_CAT_MAP = {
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

export const mediastackProviderMeta = {
  providerId: 'mediastack',
  name: 'APILayer Mediastack',
  kind: 'aggregator_api',
  docsUrl: 'https://docs.apilayer.com/mediastack/docs/api-documentation',
  dailyLimit: 0,
  supportsHistorical: true,
  archiveStartDate: null,
  supportsEventSearch: false,
  notes: 'Live & historical news (up to 5 years on paid Mediastack plans). Activated via MEDIASTACK_API_KEY or APILAYER_MEDIASTACK_ENABLED=true when subscribed to Mediastack.'
};

export class MediaStackProvider extends NewsProviderInterface {
  constructor() {
    super(mediastackProviderMeta);
  }

  isConfigured() {
    return Boolean(env.mediastackApiKey);
  }

  async fetchArticles({ country, startIso, endIso, query, category = 'All', language = 'en', scope = 'all', page = 1, limit = 20 } = {}) {
    if (!this.isConfigured()) {
      throw new ProviderError({
        state: RESPONSE_STATES.AUTHENTICATION_ERROR,
        statusCode: 401,
        providerId: this.providerId,
        providerName: this.name,
        message: 'Mediastack is not configured (current APILAYER_API_KEY belongs to Aviationstack).'
      });
    }

    const url = new URL('https://api.apilayer.net/mediastack/v1/news');
    url.searchParams.set('access_key', env.mediastackApiKey);
    const numLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    url.searchParams.set('limit', String(numLimit));
    if (page > 1) url.searchParams.set('offset', String((page - 1) * numLimit));
    url.searchParams.set('sort', 'published_desc');

    if (language && language !== 'all') url.searchParams.set('languages', language);
    if (country?.code && country.code !== 'ALL' && scope !== 'about') {
      url.searchParams.set('countries', country.code.toLowerCase());
    }
    const terms = [];
    if (query) terms.push(query);
    if (country?.name && country.code !== 'ALL' && scope === 'about') terms.push(country.name);
    if (terms.length) url.searchParams.set('keywords', terms.join(' '));
    if (MEDIASTACK_CAT_MAP[category]) url.searchParams.set('categories', MEDIASTACK_CAT_MAP[category]);
    if (startIso && endIso) {
      url.searchParams.set('date', startIso === endIso ? startIso : `${startIso},${endIso}`);
    } else if (startIso) {
      url.searchParams.set('date', startIso);
    }

    let response;
    try {
      response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    } catch (err) {
      throw new ProviderError({
        state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
        statusCode: 503,
        providerId: this.providerId,
        providerName: this.name,
        message: `Mediastack connection error: ${err.message}`
      });
    }

    const rawText = await response.text();
    let payload = {};
    try { payload = JSON.parse(rawText); } catch { payload = {}; }

    if (!response.ok || payload?.error) {
      const errCode = String(payload?.error?.code || '').toLowerCase();
      const mappedStatus = !response.ok
        ? response.status
        : (errCode.includes('rate_limit') || errCode.includes('usage_limit') ? 429
          : (errCode.includes('invalid_access_key') || errCode.includes('inactive_user') ? 401 : 400));
      throw classifyProviderHttpError({
        providerId: this.providerId,
        providerName: this.name,
        status: mappedStatus,
        payload: payload?.error ? { message: payload.error.message || payload.error.code } : payload,
        rawText
      });
    }

    const articles = (payload?.data || [])
      .map((item) => normalizeArticleRecord({
        providerId: this.providerId,
        providerName: this.name,
        providerArticleId: item.url,
        title: item.title,
        url: item.url,
        excerpt: item.description,
        content: item.description,
        imageUrl: item.image,
        publishedAt: item.published_at,
        author: item.author || item.source,
        rawCategories: [item.category, category === 'All' ? 'World' : category],
        defaultCategory: category === 'All' ? 'World' : category,
        publisherName: item.source || 'Mediastack Source',
        publisherCountry: item.country ? String(item.country).toUpperCase() : undefined,
        explicitCountryCode: (country?.code && country.code !== 'ALL') ? country.code : (item.country ? String(item.country).toUpperCase() : undefined),
        language: item.language || 'en'
      }))
      .filter(Boolean);

    return { articles, totalResults: payload?.pagination?.total || articles.length };
  }
}

export const mediastackProvider = new MediaStackProvider();
