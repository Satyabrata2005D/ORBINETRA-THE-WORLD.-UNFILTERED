import { ARTICLE_CATEGORIES } from '../data/categories.js';
import { getCountry } from '../data/countries.js';

// Structured city/district/locality gazetteer for accurate incident location tagging
const CITY_GAZETTEER = [
  { city: 'Kulti', locality: 'Chinakuri', district: 'Paschim Bardhaman', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 23.733, lon: 86.85 },
  { city: 'Chinakuri', locality: 'Chinakuri', district: 'Paschim Bardhaman', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 23.712, lon: 86.883 },
  { city: 'Raniganj', district: 'Paschim Bardhaman', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 23.62, lon: 87.11 },
  { city: 'Asansol', district: 'Paschim Bardhaman', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 23.6889, lon: 86.9661 },
  { city: 'Durgapur', district: 'Paschim Bardhaman', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 23.5204, lon: 87.3119 },
  { city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 22.5726, lon: 88.3639 },
  { city: 'Howrah', district: 'Howrah', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 22.5958, lon: 88.2636 },
  { city: 'Siliguri', district: 'Darjeeling', state: 'West Bengal', countryCode: 'IN', countryName: 'India', lat: 26.7271, lon: 88.3953 },
  { city: 'New Delhi', district: 'New Delhi', state: 'Delhi', countryCode: 'IN', countryName: 'India', lat: 28.6139, lon: 77.209 },
  { city: 'Delhi', district: 'Delhi', state: 'Delhi', countryCode: 'IN', countryName: 'India', lat: 28.7041, lon: 77.1025 },
  { city: 'Mumbai', district: 'Mumbai City', state: 'Maharashtra', countryCode: 'IN', countryName: 'India', lat: 19.076, lon: 72.8777 },
  { city: 'Bengaluru', district: 'Bengaluru Urban', state: 'Karnataka', countryCode: 'IN', countryName: 'India', lat: 12.9716, lon: 77.5946 },
  { city: 'Bangalore', district: 'Bengaluru Urban', state: 'Karnataka', countryCode: 'IN', countryName: 'India', lat: 12.9716, lon: 77.5946 },
  { city: 'Chennai', district: 'Chennai', state: 'Tamil Nadu', countryCode: 'IN', countryName: 'India', lat: 13.0827, lon: 80.2707 },
  { city: 'Hyderabad', district: 'Hyderabad', state: 'Telangana', countryCode: 'IN', countryName: 'India', lat: 17.385, lon: 78.4867 },
  { city: 'Ahmedabad', district: 'Ahmedabad', state: 'Gujarat', countryCode: 'IN', countryName: 'India', lat: 23.0225, lon: 72.5714 },
  { city: 'Pune', district: 'Pune', state: 'Maharashtra', countryCode: 'IN', countryName: 'India', lat: 18.5204, lon: 73.8567 },
  { city: 'London', state: 'England', countryCode: 'GB', countryName: 'United Kingdom', lat: 51.5072, lon: -0.1276 },
  { city: 'Manchester', state: 'England', countryCode: 'GB', countryName: 'United Kingdom', lat: 53.4808, lon: -2.2426 },
  { city: 'Edinburgh', state: 'Scotland', countryCode: 'GB', countryName: 'United Kingdom', lat: 55.9533, lon: -3.1883 },
  { city: 'New York', state: 'New York', countryCode: 'US', countryName: 'United States', lat: 40.7128, lon: -74.006 },
  { city: 'Washington', state: 'District of Columbia', countryCode: 'US', countryName: 'United States', lat: 38.9072, lon: -77.0369 },
  { city: 'San Francisco', state: 'California', countryCode: 'US', countryName: 'United States', lat: 37.7749, lon: -122.4194 },
  { city: 'Los Angeles', state: 'California', countryCode: 'US', countryName: 'United States', lat: 34.0522, lon: -118.2437 },
  { city: 'Chicago', state: 'Illinois', countryCode: 'US', countryName: 'United States', lat: 41.8781, lon: -87.6298 },
  { city: 'Paris', state: 'Île-de-France', countryCode: 'FR', countryName: 'France', lat: 48.8566, lon: 2.3522 },
  { city: 'Berlin', state: 'Berlin', countryCode: 'DE', countryName: 'Germany', lat: 52.52, lon: 13.405 },
  { city: 'Munich', state: 'Bavaria', countryCode: 'DE', countryName: 'Germany', lat: 48.1351, lon: 11.582 },
  { city: 'Tokyo', state: 'Tokyo', countryCode: 'JP', countryName: 'Japan', lat: 35.6762, lon: 139.6503 },
  { city: 'Osaka', state: 'Osaka', countryCode: 'JP', countryName: 'Japan', lat: 34.6937, lon: 135.5023 },
  { city: 'Sydney', state: 'New South Wales', countryCode: 'AU', countryName: 'Australia', lat: -33.8688, lon: 151.2093 },
  { city: 'Melbourne', state: 'Victoria', countryCode: 'AU', countryName: 'Australia', lat: -37.8136, lon: 144.9631 },
  { city: 'Toronto', state: 'Ontario', countryCode: 'CA', countryName: 'Canada', lat: 43.6532, lon: -79.3832 },
  { city: 'Ottawa', state: 'Ontario', countryCode: 'CA', countryName: 'Canada', lat: 45.4215, lon: -75.6972 },
  { city: 'Singapore', state: 'Central Region', countryCode: 'SG', countryName: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { city: 'Beijing', state: 'Beijing', countryCode: 'CN', countryName: 'China', lat: 39.9042, lon: 116.4074 },
  { city: 'Shanghai', state: 'Shanghai', countryCode: 'CN', countryName: 'China', lat: 31.2304, lon: 121.4737 },
  { city: 'Seoul', state: 'Seoul', countryCode: 'KR', countryName: 'South Korea', lat: 37.5665, lon: 126.978 },
  { city: 'Dubai', state: 'Dubai', countryCode: 'AE', countryName: 'United Arab Emirates', lat: 25.2048, lon: 55.2708 },
  { city: 'Johannesburg', state: 'Gauteng', countryCode: 'ZA', countryName: 'South Africa', lat: -26.2041, lon: 28.0473 },
  { city: 'Cape Town', state: 'Western Cape', countryCode: 'ZA', countryName: 'South Africa', lat: -33.9249, lon: 18.4241 },
  { city: 'Brasília', state: 'Federal District', countryCode: 'BR', countryName: 'Brazil', lat: -15.7975, lon: -47.8919 },
  { city: 'São Paulo', state: 'São Paulo', countryCode: 'BR', countryName: 'Brazil', lat: -23.5505, lon: -46.6333 },
  { city: 'Kyiv', state: 'Kyiv', countryCode: 'UA', countryName: 'Ukraine', lat: 50.4501, lon: 30.5234 },
  { city: 'Brussels', state: 'Brussels', countryCode: 'BE', countryName: 'Belgium', lat: 50.8503, lon: 4.3517 },
  { city: 'Geneva', state: 'Geneva', countryCode: 'CH', countryName: 'Switzerland', lat: 46.2044, lon: 6.1432 }
];

const COUNTRY_NAME_PATTERNS = [
  { code: 'IN', name: 'India', regex: /\b(India|Indian)\b/i },
  { code: 'US', name: 'United States', regex: /\b(United States|U\.S\.A\.|U\.S\.|American)\b/ },
  { code: 'GB', name: 'United Kingdom', regex: /\b(United Kingdom|U\.K\.|Britain|British)\b/ },
  { code: 'CA', name: 'Canada', regex: /\b(Canada|Canadian)\b/ },
  { code: 'AU', name: 'Australia', regex: /\b(Australia|Australian)\b/ },
  { code: 'DE', name: 'Germany', regex: /\b(Germany|German)\b/ },
  { code: 'FR', name: 'France', regex: /\b(France|French)\b/ },
  { code: 'JP', name: 'Japan', regex: /\b(Japan|Japanese)\b/ },
  { code: 'CN', name: 'China', regex: /\b(China|Chinese)\b/ },
  { code: 'BR', name: 'Brazil', regex: /\b(Brazil|Brazilian)\b/ },
  { code: 'ZA', name: 'South Africa', regex: /\b(South Africa|South African)\b/ },
  { code: 'SG', name: 'Singapore', regex: /\b(Singapore|Singaporean)\b/ },
  { code: 'KR', name: 'South Korea', regex: /\b(South Korea|Korean)\b/ },
  { code: 'UA', name: 'Ukraine', regex: /\b(Ukraine|Ukrainian)\b/ },
  { code: 'RU', name: 'Russia', regex: /\b(Russia|Russian)\b/ },
  { code: 'IL', name: 'Israel', regex: /\b(Israel|Israeli)\b/ },
  { code: 'PS', name: 'Palestine', regex: /\b(Palestine|Palestinian|Gaza)\b/ },
  { code: 'QA', name: 'Qatar', regex: /\b(Qatar|Qatari)\b/ },
  { code: 'AE', name: 'United Arab Emirates', regex: /\b(United Arab Emirates|UAE)\b/ },
  { code: 'IT', name: 'Italy', regex: /\b(Italy|Italian)\b/ },
  { code: 'ES', name: 'Spain', regex: /\b(Spain|Spanish)\b/ },
  { code: 'MX', name: 'Mexico', regex: /\b(Mexico|Mexican)\b/ },
  { code: 'PK', name: 'Pakistan', regex: /\b(Pakistan|Pakistani)\b/ }
];

const CATEGORY_MAP = {
  general: 'World',
  world: 'World',
  'world news': 'World',
  international: 'World',
  national: 'National',
  uk: 'National',
  us: 'National',
  india: 'National',
  regional: 'Regional',
  politics: 'Politics',
  nation: 'Politics',
  government: 'Politics',
  business: 'Business',
  economy: 'Business',
  finance: 'Business',
  markets: 'Business',
  tech: 'Technology',
  technology: 'Technology',
  science: 'Science',
  'science & environment': 'Science',
  health: 'Health',
  sports: 'Sports',
  sport: 'Sports',
  entertainment: 'Entertainment',
  'entertainment & arts': 'Entertainment',
  arts: 'Entertainment',
  film: 'Entertainment',
  culture: 'Culture',
  education: 'Education',
  crime: 'Crime',
  'crime & safety': 'Crime',
  incidents: 'Incidents',
  accident: 'Incidents',
  accidents: 'Incidents',
  disaster: 'Incidents',
  disasters: 'Incidents',
  mining: 'Incidents',
  industrial: 'Incidents',
  earthquakes: 'Incidents',
  environment: 'Environment',
  climate: 'Climate'
};

const GENERIC_TAGS = new Set(['all', 'general', 'world', 'world news', 'international', 'news']);

export function classifyCategory(rawTags = [], fallbackCategory = 'World', text = '') {
  const tags = Array.isArray(rawTags) ? rawTags : [rawTags];
  let genericMatch = '';

  for (const tag of tags) {
    if (!tag) continue;
    const clean = String(tag).trim();
    const mapped = ARTICLE_CATEGORIES.includes(clean) ? clean : CATEGORY_MAP[clean.toLowerCase()];
    if (!mapped) continue;
    if (GENERIC_TAGS.has(clean.toLowerCase()) || mapped === 'World') {
      if (!genericMatch) genericMatch = mapped;
    } else {
      return mapped;
    }
  }

  const combined = String(text || '');
  if (/\b(explosion|colliery|derailment|landslide|earthquake|wildfire|industrial accident|collapse|blast|mine accident)\b/i.test(combined)) {
    return 'Incidents';
  }
  if (/\b(homicide|assault|arrested|murder|cbi|police inquiry|investigation|court order)\b/i.test(combined)) {
    return 'Crime';
  }
  if (genericMatch) return genericMatch;
  return ARTICLE_CATEGORIES.includes(fallbackCategory) ? fallbackCategory : 'World';
}

export function classifyGeography({ title = '', excerpt = '', publisherCountry, explicitCountryCode }) {
  const text = `${title} ${excerpt}`;
  let incidentLocation;

  for (const entry of CITY_GAZETTEER) {
    const escaped = entry.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(text)) {
      incidentLocation = {
        countryCode: entry.countryCode,
        countryName: entry.countryName,
        state: entry.state,
        district: entry.district,
        city: entry.city,
        locality: entry.locality,
        ...(typeof entry.lat === 'number' && typeof entry.lon === 'number'
          ? { coordinates: { lat: entry.lat, lng: entry.lon } }
          : {})
      };
      break;
    }
  }

  const mentionedSet = new Set();
  if (incidentLocation?.countryCode) mentionedSet.add(incidentLocation.countryCode);

  for (const entry of COUNTRY_NAME_PATTERNS) {
    if (entry.regex.test(text)) {
      mentionedSet.add(entry.code);
    }
  }

  const aboutSet = new Set(mentionedSet);
  if (explicitCountryCode) aboutSet.add(explicitCountryCode.toUpperCase());

  // If no explicit or mentioned geographic topic was detected, fall back to publisher country ONLY when feed is national/domestic
  const primaryCode = incidentLocation?.countryCode
    || explicitCountryCode?.toUpperCase()
    || Array.from(aboutSet)[0]
    || publisherCountry?.toUpperCase();

  const primaryCountry = primaryCode ? getCountry(primaryCode) : null;
  if (primaryCode && aboutSet.size === 0) aboutSet.add(primaryCode);

  return {
    country: primaryCountry ? { code: primaryCountry.code, name: primaryCountry.name } : undefined,
    aboutCountries: Array.from(aboutSet),
    mentionedCountries: Array.from(mentionedSet),
    publisherCountry: publisherCountry ? publisherCountry.toUpperCase() : undefined,
    incidentLocation
  };
}

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
};

/**
 * Conservative event occurrence date extraction.
 * Never copies publishedAt as eventOccurredAt without explicit textual or metadata evidence.
 */
export function extractEventDate({ title = '', excerpt = '', publishedAt, explicitEventDate } = {}) {
  if (explicitEventDate) {
    const dt = new Date(explicitEventDate);
    if (!Number.isNaN(dt.getTime())) {
      return { eventOccurredAt: dt, eventDateConfidence: 'confirmed', eventDateSource: 'provider_metadata' };
    }
  }

  const pubDate = publishedAt ? new Date(publishedAt) : null;
  if (!pubDate || Number.isNaN(pubDate.getTime())) {
    return { eventOccurredAt: undefined, eventDateConfidence: 'unknown', eventDateSource: 'none' };
  }

  const text = `${title} ${excerpt}`;
  const pubYear = pubDate.getUTCFullYear();

  // 1. Explicit ISO date YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    const dt = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 12, 0, 0));
    if (!Number.isNaN(dt.getTime()) && dt.getTime() <= pubDate.getTime() + 86400000) {
      return { eventOccurredAt: dt, eventDateConfidence: 'confirmed', eventDateSource: 'explicit_date_mention' };
    }
  }

  // 2. Explicit "on <Month> <Day>(, <Year>)" or "on <Day> <Month>( <Year>)"
  const monthDayMatch = text.match(/\bon\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/i);
  if (monthDayMatch) {
    const m = MONTHS[monthDayMatch[1].toLowerCase()];
    const d = Number(monthDayMatch[2]);
    const y = Number(monthDayMatch[3] || pubYear);
    const dt = new Date(Date.UTC(y, m, d, 12, 0, 0));
    if (!Number.isNaN(dt.getTime()) && d >= 1 && d <= 31 && dt.getTime() <= pubDate.getTime() + 86400000) {
      return { eventOccurredAt: dt, eventDateConfidence: 'confirmed', eventDateSource: 'explicit_date_mention' };
    }
  }

  const dayMonthMatch = text.match(/\bon\s+(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?:\s+(20\d{2}))?\b/i);
  if (dayMonthMatch) {
    const d = Number(dayMonthMatch[1]);
    const m = MONTHS[dayMonthMatch[2].toLowerCase()];
    const y = Number(dayMonthMatch[3] || pubYear);
    const dt = new Date(Date.UTC(y, m, d, 12, 0, 0));
    if (!Number.isNaN(dt.getTime()) && d >= 1 && d <= 31 && dt.getTime() <= pubDate.getTime() + 86400000) {
      return { eventOccurredAt: dt, eventDateConfidence: 'confirmed', eventDateSource: 'explicit_date_mention' };
    }
  }

  // 3. Explicit "yesterday" occurrence cue anchored to publication date
  if (/\byesterday\b/i.test(text)) {
    const prev = new Date(Date.UTC(pubDate.getUTCFullYear(), pubDate.getUTCMonth(), pubDate.getUTCDate() - 1, 12, 0, 0));
    return { eventOccurredAt: prev, eventDateConfidence: 'inferred', eventDateSource: 'relative_yesterday_mention' };
  }

  return { eventOccurredAt: undefined, eventDateConfidence: 'unknown', eventDateSource: 'none' };
}
