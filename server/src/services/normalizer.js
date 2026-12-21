import crypto from 'node:crypto';
import { slugify } from '../utils/slugify.js';
import { classifyCategory, classifyGeography, extractEventDate } from './classifier.js';

const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'at_medium', 'at_campaign'];

export function safeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function canonicalizeUrl(rawUrl) {
  const valid = safeHttpUrl(rawUrl);
  if (!valid) return '';
  try {
    const url = new URL(valid);
    TRACKING_PARAMS.forEach((param) => url.searchParams.delete(param));
    url.hash = '';
    const str = url.toString();
    return str.endsWith('/') && url.pathname !== '/' ? str.slice(0, -1) : str;
  } catch {
    return valid;
  }
}

export function stripHtml(input = '') {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeHeadline(title = '') {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function estimateReadingTime(text = '') {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.min(20, Math.max(2, Math.round(words / 180) || 2));
}

export function normalizeArticleRecord({
  providerId,
  providerName,
  providerArticleId,
  title,
  url,
  excerpt,
  content,
  imageUrl,
  publishedAt,
  author,
  rawCategories = [],
  defaultCategory = 'World',
  publisherName,
  publisherCountry,
  explicitCountryCode,
  language = 'en',
  keywords = [],
  explicitEventDate
}) {
  const cleanTitle = stripHtml(title).replace(/\s+-\s+[^-]+$/, '').trim().slice(0, 280);
  const canonicalUrl = canonicalizeUrl(url);
  if (!cleanTitle || !canonicalUrl) return null;

  const parsedDate = publishedAt ? new Date(publishedAt) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime())) return null;

  // Reject future-dated noise beyond 15 minutes clock skew
  if (parsedDate.getTime() > Date.now() + 15 * 60 * 1000) return null;

  const cleanExcerpt = stripHtml(excerpt) || `Read original reporting from ${publisherName || 'the publisher'}.`;
  const cleanContent = stripHtml(content || cleanExcerpt);
  const normHeadline = normalizeHeadline(cleanTitle);
  const publishedKey = parsedDate.toISOString().slice(0, 10);

  const articleId = crypto
    .createHash('sha256')
    .update(canonicalUrl || `${providerId}:${providerArticleId || normHeadline}:${publishedKey}`)
    .digest('hex')
    .slice(0, 24);

  const category = classifyCategory(rawCategories, defaultCategory, `${cleanTitle} ${cleanExcerpt}`);
  const geo = classifyGeography({
    title: cleanTitle,
    excerpt: cleanExcerpt,
    publisherCountry,
    explicitCountryCode
  });

  const eventDate = extractEventDate({
    title: cleanTitle,
    excerpt: cleanExcerpt,
    publishedAt: parsedDate,
    explicitEventDate
  });

  const slugBase = slugify(cleanTitle) || 'story';
  const slug = `${slugBase}-${articleId.slice(0, 6)}`;
  const validImage = safeHttpUrl(imageUrl);

  // Only articles published within the last 12 hours can be marked Breaking
  const ageMs = Date.now() - parsedDate.getTime();
  const isFresh12h = ageMs <= 12 * 60 * 60 * 1000;
  const isBreaking = isFresh12h && (category === 'Breaking' || /\b(breaking|urgent)\b/i.test(cleanTitle));

  return {
    articleId,
    canonicalUrl,
    providerArticleId: String(providerArticleId || canonicalUrl).slice(0, 240),
    normalizedHeadline: normHeadline,
    title: cleanTitle,
    slug,
    excerpt: cleanExcerpt.slice(0, 700),
    content: cleanContent,
    category,
    country: geo.country,
    aboutCountries: geo.aboutCountries,
    mentionedCountries: geo.mentionedCountries,
    publisherCountry: geo.publisherCountry,
    incidentLocation: geo.incidentLocation,
    source: {
      name: stripHtml(publisherName) || 'Global Publisher',
      url: canonicalUrl,
      country: geo.publisherCountry
    },
    author: stripHtml(author) || stripHtml(publisherName) || 'Staff Desk',
    imageUrl: validImage,
    language: String(language || 'en').toLowerCase().slice(0, 5),
    keywords: Array.from(new Set([
      ...keywords.map((k) => stripHtml(k).toLowerCase()).filter(Boolean),
      category.toLowerCase(),
      ...(geo.country?.name ? [geo.country.name.toLowerCase()] : [])
    ])).slice(0, 12),
    publishedAt: parsedDate,
    eventOccurredAt: eventDate.eventOccurredAt,
    eventDateConfidence: eventDate.eventDateConfidence,
    eventDateSource: eventDate.eventDateSource,
    provider: {
      id: providerId,
      name: providerName,
      rawCategory: Array.isArray(rawCategories) ? rawCategories.filter(Boolean).join(', ') : String(rawCategories || ''),
      independentlyFactChecked: false
    },
    readingTime: estimateReadingTime(`${cleanExcerpt} ${cleanContent}`),
    breaking: isBreaking,
    isDemo: false,
    trendScore: Math.max(1, Math.round(100 - Math.min(95, ageMs / (60 * 60 * 1000))))
  };
}
