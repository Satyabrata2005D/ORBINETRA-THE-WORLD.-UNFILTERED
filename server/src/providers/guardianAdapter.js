import { env } from '../config/env.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';

export const guardianProviderMeta = {
  providerId: 'guardian',
  name: 'The Guardian Open Platform',
  kind: 'publisher_api',
  docsUrl: 'https://open-platform.theguardian.com/documentation/',
  dailyLimit: 500,
  supportsHistorical: true,
  archiveStartDate: '1999-01-01',
  notes: 'Developer tier: 500 calls/day (1 req/sec), non-commercial, deep historical archive since 1999.'
};

export async function fetchFromGuardian({ country, startIso, endIso, query, category = 'All' } = {}) {
  if (!env.guardianApiKey) return [];

  const url = new URL('https://content.guardianapis.com/search');
  url.searchParams.set('api-key', env.guardianApiKey);
  url.searchParams.set('page-size', '20');
  url.searchParams.set('order-by', 'newest');
  url.searchParams.set('show-fields', 'trailText,thumbnail,byline');

  const terms = [];
  if (query) terms.push(query);
  if (country?.name && country.code !== 'ALL') terms.push(`"${country.name}"`);
  if (terms.length) url.searchParams.set('q', terms.join(' AND '));

  if (category && category !== 'All') {
    const sectionMap = {
      World: 'world',
      Politics: 'politics',
      Business: 'business',
      Technology: 'technology',
      Science: 'science',
      Sports: 'sport',
      Entertainment: 'culture',
      Education: 'education',
      Environment: 'environment',
      Health: 'society',
      Culture: 'culture',
      Climate: 'environment'
    };
    if (sectionMap[category]) url.searchParams.set('section', sectionMap[category]);
  }

  if (startIso) url.searchParams.set('from-date', startIso);
  if (endIso) url.searchParams.set('to-date', endIso);

  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch (err) {
    throw new ProviderError({
      state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
      statusCode: 503,
      providerId: 'guardian',
      providerName: 'The Guardian Open Platform',
      message: `Guardian API connection error: ${err.message}`
    });
  }

  const rawText = await response.text();
  let payload = {};
  try { payload = JSON.parse(rawText); } catch { payload = {}; }

  if (!response.ok) {
    throw classifyProviderHttpError({
      providerId: 'guardian',
      providerName: 'The Guardian Open Platform',
      status: response.status,
      payload,
      rawText
    });
  }

  const results = payload?.response?.results || [];
  return results
    .map((item) => normalizeArticleRecord({
      providerId: 'guardian',
      providerName: 'The Guardian Open Platform',
      providerArticleId: item.id,
      title: item.webTitle,
      url: item.webUrl,
      excerpt: item.fields?.trailText || item.webTitle,
      content: item.fields?.trailText || item.webTitle,
      imageUrl: item.fields?.thumbnail || '',
      publishedAt: item.webPublicationDate,
      author: item.fields?.byline || 'The Guardian',
      rawCategories: [item.sectionName, category],
      defaultCategory: 'World',
      publisherName: 'The Guardian',
      publisherCountry: 'GB',
      explicitCountryCode: country?.code && country.code !== 'ALL' ? country.code : undefined,
      language: 'en'
    }))
    .filter(Boolean);
}
