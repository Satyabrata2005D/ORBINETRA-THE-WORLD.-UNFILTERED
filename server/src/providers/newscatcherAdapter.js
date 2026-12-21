import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { NewsProviderInterface } from './providerInterface.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';
import { executeWithResilience } from './providerResilience.js';

export const newscatcherProviderMeta = {
  providerId: 'newscatcher',
  name: 'NewsCatcher API v3',
  kind: 'aggregator_api',
  docsUrl: 'https://www.newscatcherapi.com/docs/v3',
  dailyLimit: 0,
  supportsHistorical: true,
  archiveStartDate: null,
  supportsEventSearch: false,
  notes: 'NewsCatcher v3 (/api/search and /api/latest_headlines) using x-api-token header. Historical window depends on subscription tier.'
};

export class NewsCatcherProvider extends NewsProviderInterface {
  constructor() {
    super(newscatcherProviderMeta);
  }

  isConfigured() {
    return Boolean(env.newscatcherApiKey);
  }

  async postJson(endpoint, body) {
    if (!this.isConfigured()) {
      throw new ProviderError({
        state: RESPONSE_STATES.AUTHENTICATION_ERROR,
        statusCode: 401,
        providerId: this.providerId,
        providerName: this.name,
        message: 'NEWSCATCHER_API_KEY is not configured on the server.'
      });
    }

    let response;
    try {
      response = await fetch(`https://v3-api.newscatcherapi.com/api/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-token': env.newscatcherApiKey
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
      });
    } catch (err) {
      throw new ProviderError({
        state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
        statusCode: 503,
        providerId: this.providerId,
        providerName: this.name,
        message: `NewsCatcher connection failed: ${err.message}`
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

  async fetchArticles({ country, startIso, endIso, query, category = 'All', language = 'en', live = true, scope = 'all', page = 1, limit = 20 } = {}) {
    const hasCountry = Boolean(country?.code && country.code !== 'ALL');
    const useLatest = Boolean(live && !query && (!startIso || startIso === endIso));

    const endpoint = useLatest ? 'latest_headlines' : 'search';
    const body = {
      ...(language && language !== 'all' ? { lang: [language] } : {}),
      page,
      page_size: Math.min(50, limit)
    };

    if (!useLatest) {
      const terms = [];
      if (query) terms.push(query);
      if (hasCountry && scope !== 'published_in') terms.push(`"${country.name}"`);
      if (category && category !== 'All') terms.push(category);
      body.q = terms.join(' AND ') || 'world';
      body.sort_by = 'date';
      if (startIso) body.from_ = `${startIso} 00:00:00`;
      if (endIso) body.to_ = `${endIso} 23:59:59`;
    } else {
      body.when = '24h';
    }

    if (hasCountry && scope !== 'about') {
      body.countries = [country.code.toUpperCase()];
    }

    return executeWithResilience({
      providerId: this.providerId,
      providerName: this.name,
      cacheKey: `${endpoint}::${JSON.stringify(body)}`,
      countryCode: hasCountry ? country.code : null,
      cacheTtlMs: live ? 5 * 60 * 1000 : 15 * 60 * 1000,
      fn: async () => {
        const payload = await this.postJson(endpoint, body);
        const items = payload?.articles || [];

        const articles = items
          .map((item) => normalizeArticleRecord({
            providerId: this.providerId,
            providerName: this.name,
            providerArticleId: item.id || item._id || item.link,
            title: item.title,
            url: item.link,
            excerpt: item.summary || item.excerpt || item.description || item.title,
            content: item.content || item.summary || item.excerpt || item.title,
            imageUrl: item.media,
            publishedAt: item.published_date,
            author: item.author || (Array.isArray(item.authors) ? item.authors[0] : '') || item.name_source,
            rawCategories: [item.topic, category],
            defaultCategory: category && category !== 'All' ? category : 'World',
            publisherName: item.name_source || item.clean_url || 'NewsCatcher Publisher',
            publisherCountry: item.country || (hasCountry && scope !== 'about' ? country.code : undefined),
            explicitCountryCode: hasCountry ? country.code : undefined,
            language: item.language || 'en'
          }))
          .filter(Boolean);

        return {
          articles,
          totalResults: payload?.total_hits || articles.length
        };
      }
    });
  }
}

export const newscatcherProvider = new NewsCatcherProvider();
