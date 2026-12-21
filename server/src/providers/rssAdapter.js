import { XMLParser } from 'fast-xml-parser';
import { OFFICIAL_RSS_FEEDS } from './rssFeeds.js';
import { normalizeArticleRecord, safeHttpUrl } from '../services/normalizer.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true
});

function extractText(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') return val['#text'] || val['@_href'] || '';
  return String(val);
}

function extractImageUrl(item) {
  const mediaThumb = item['media:thumbnail'];
  if (Array.isArray(mediaThumb) && mediaThumb[0]?.['@_url']) return safeHttpUrl(mediaThumb[0]['@_url']);
  if (mediaThumb?.['@_url']) return safeHttpUrl(mediaThumb['@_url']);

  const mediaContent = item['media:content'];
  if (Array.isArray(mediaContent) && mediaContent[0]?.['@_url']) return safeHttpUrl(mediaContent[0]['@_url']);
  if (mediaContent?.['@_url']) return safeHttpUrl(mediaContent['@_url']);

  const enclosure = item.enclosure;
  if (enclosure?.['@_url'] && String(enclosure['@_type'] || '').startsWith('image')) {
    return safeHttpUrl(enclosure['@_url']);
  }

  const html = extractText(item.description) + ' ' + extractText(item['content:encoded']);
  const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch?.[1]) return safeHttpUrl(imgMatch[1]);
  return '';
}

function extractLink(item) {
  if (typeof item.link === 'string') return item.link;
  if (Array.isArray(item.link)) {
    const alt = item.link.find((l) => l['@_rel'] === 'alternate') || item.link[0];
    return alt?.['@_href'] || extractText(alt);
  }
  return extractText(item.link) || extractText(item.guid);
}

function extractCategories(item) {
  if (!item.category) return [];
  const arr = Array.isArray(item.category) ? item.category : [item.category];
  return arr.map((c) => extractText(c)).filter(Boolean);
}

export async function fetchSingleRssFeed(feed, { limit = 12 } = {}) {
  const response = await fetch(feed.rssUrl, {
    headers: {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      'User-Agent': 'ORBINETRA/1.0 (+official-rss-aggregator)'
    },
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`Feed ${feed.sourceId} returned HTTP ${response.status}`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > 3 * 1024 * 1024) {
    throw new Error(`Feed ${feed.sourceId} exceeded 3 MB XML limit.`);
  }
  const xml = await response.text();
  if (xml.length > 3 * 1024 * 1024) {
    throw new Error(`Feed ${feed.sourceId} exceeded 3 MB XML limit.`);
  }
  const parsed = parser.parse(xml);

  const rawItems = parsed?.rss?.channel?.item
    || parsed?.feed?.entry
    || parsed?.['rdf:RDF']?.item
    || [];

  const items = (Array.isArray(rawItems) ? rawItems : [rawItems]).slice(0, limit);
  const normalized = [];

  for (const item of items) {
    if (!item) continue;
    const title = extractText(item.title);
    const link = extractLink(item);
    const description = extractText(item.description) || extractText(item.summary) || '';
    const pubDate = extractText(item.pubDate) || extractText(item.published) || extractText(item.updated) || extractText(item['dc:date']);
    const author = extractText(item['dc:creator']) || extractText(item.author?.name || item.author) || feed.name;
    const guid = extractText(item.guid) || extractText(item.id) || link;

    const record = normalizeArticleRecord({
      providerId: 'rss',
      providerName: 'Official Publisher RSS',
      providerArticleId: guid,
      title,
      url: link,
      excerpt: description,
      content: description,
      imageUrl: extractImageUrl(item),
      publishedAt: pubDate,
      author,
      rawCategories: extractCategories(item),
      defaultCategory: feed.defaultCategory,
      publisherName: feed.name,
      publisherCountry: feed.countryCode,
      explicitCountryCode: (feed.defaultCategory === 'National' || feed.defaultCategory === 'Regional') ? feed.countryCode : undefined,
      language: feed.language,
      keywords: extractCategories(item)
    });

    if (record) normalized.push(record);
  }

  return normalized;
}

export async function fetchAllRssFeeds({ feeds = OFFICIAL_RSS_FEEDS, perFeedLimit = 10 } = {}) {
  const results = [];
  const errors = [];
  const sourceReports = [];
  const CONCURRENCY = 8;

  for (let offset = 0; offset < feeds.length; offset += CONCURRENCY) {
    const batch = feeds.slice(offset, offset + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (feed) => {
        const articles = await fetchSingleRssFeed(feed, { limit: perFeedLimit });
        return { feed, articles };
      })
    );

    for (let i = 0; i < settled.length; i += 1) {
      const feed = batch[i];
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') {
        results.push(...outcome.value.articles);
        sourceReports.push({ feed, ok: true, count: outcome.value.articles.length });
      } else {
        const msg = outcome.reason?.message || 'RSS fetch failed';
        errors.push({ provider: 'rss', source: feed.sourceId, message: msg });
        sourceReports.push({ feed, ok: false, count: 0, error: msg });
      }
    }
  }

  return { articles: results, errors, sourceReports };
}
