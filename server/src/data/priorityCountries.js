import { getCountry } from './countries.js';

export const PRIORITY_DATA_METADATA = {
  economies: {
    source: 'IMF World Economic Outlook',
    vintage: 'October 2026',
    metric: 'Projected 2026 nominal GDP (USD trillion)',
    note: 'Rankings reflect projected nominal GDP size, not stock-market valuation, and are not permanent.'
  },
  conflictIndex: {
    source: 'ACLED Conflict Index',
    vintage: '2026',
    reportingPeriod: '2026 Index Edition (trailing 12-month political violence, danger to civilians, geographic spread, and armed-group fragmentation)',
    note: 'Watchlist inclusion indicates editorial monitoring priority—not an automated claim that active conventional war is underway.'
  },
  geopoliticalWatch: {
    source: 'ORBINETRA Editorial Desk',
    vintage: '2026',
    note: 'Additional regional and international security monitoring priorities. No ACLED rank is assigned.'
  }
};

export const CONFLICT_KEYWORDS_REGEX = /\b(war|wars|warfare|armed conflict|military|airstrike|airstrikes|missile|missiles|drone attack|drone strike|shelling|artillery|troops|invasion|offensive|frontline|ceasefire|truce|peace talks|border tension|border clash|insurgent|insurgency|militant|militants|rebel|rebels|civil unrest|coup|junta|sanction|sanctions|embargo|security crisis|humanitarian|displacement|refugee|refugees|hostage|blockade|nato|defense force|defence force|rocket|bombing|explosion|attack on)\b/i;

export const PRIORITY_COUNTRY_GROUPS = [
  {
    id: 'top-economies',
    title: 'Top Global Economies',
    shortTitle: 'Top 20 Economies',
    subtitle: 'IMF WEO October 2026 projected nominal GDP (USD trillion)',
    source: PRIORITY_DATA_METADATA.economies.source,
    vintage: PRIORITY_DATA_METADATA.economies.vintage,
    metric: PRIORITY_DATA_METADATA.economies.metric,
    countries: [
      { code: 'US', rank: 1, gdpTrillion: 32.64, monitoringType: 'economy' },
      { code: 'CN', rank: 2, gdpTrillion: 21.55, monitoringType: 'economy' },
      { code: 'DE', rank: 3, gdpTrillion: 5.47, monitoringType: 'economy' },
      { code: 'JP', rank: 4, gdpTrillion: 4.34, monitoringType: 'economy' },
      { code: 'GB', rank: 5, gdpTrillion: 4.27, monitoringType: 'economy' },
      { code: 'IN', rank: 6, gdpTrillion: 4.06, monitoringType: 'economy' },
      { code: 'FR', rank: 7, gdpTrillion: 3.55, monitoringType: 'economy' },
      { code: 'RU', rank: 8, gdpTrillion: 2.86, monitoringType: 'economy' },
      { code: 'IT', rank: 9, gdpTrillion: 2.70, monitoringType: 'economy' },
      { code: 'BR', rank: 10, gdpTrillion: 2.65, monitoringType: 'economy' },
      { code: 'CA', rank: 11, gdpTrillion: 2.49, monitoringType: 'economy' },
      { code: 'KR', rank: 12, gdpTrillion: 2.25, monitoringType: 'economy' },
      { code: 'MX', rank: 13, gdpTrillion: 2.18, monitoringType: 'economy' },
      { code: 'AU', rank: 14, gdpTrillion: 2.11, monitoringType: 'economy' },
      { code: 'ES', rank: 15, gdpTrillion: 2.09, monitoringType: 'economy' },
      { code: 'TR', rank: 16, gdpTrillion: 1.82, monitoringType: 'economy' },
      { code: 'ID', rank: 17, gdpTrillion: 1.48, monitoringType: 'economy' },
      { code: 'NL', rank: 18, gdpTrillion: 1.42, monitoringType: 'economy' },
      { code: 'SA', rank: 19, gdpTrillion: 1.34, monitoringType: 'economy' },
      { code: 'CH', rank: 20, gdpTrillion: 1.14, monitoringType: 'economy' }
    ]
  },
  {
    id: 'conflict-watch',
    title: 'Conflict & Security Watch',
    shortTitle: 'ACLED Conflict Index 2026',
    subtitle: 'Initial ACLED 2026 Conflict Index top-ten monitoring list',
    source: PRIORITY_DATA_METADATA.conflictIndex.source,
    vintage: PRIORITY_DATA_METADATA.conflictIndex.vintage,
    reportingPeriod: PRIORITY_DATA_METADATA.conflictIndex.reportingPeriod,
    countries: [
      { code: 'MM', conflictRank: 1, monitoringType: 'conflict-index' },
      { code: 'NG', conflictRank: 2, monitoringType: 'conflict-index' },
      { code: 'YE', conflictRank: 3, monitoringType: 'conflict-index' },
      { code: 'PS', conflictRank: 4, monitoringType: 'conflict-index' },
      { code: 'CM', conflictRank: 5, monitoringType: 'conflict-index' },
      { code: 'PK', conflictRank: 6, monitoringType: 'conflict-index' },
      { code: 'SY', conflictRank: 7, monitoringType: 'conflict-index' },
      { code: 'HT', conflictRank: 8, monitoringType: 'conflict-index' },
      { code: 'UA', conflictRank: 9, monitoringType: 'conflict-index' },
      { code: 'BR', conflictRank: 10, monitoringType: 'conflict-index' }
    ]
  },
  {
    id: 'geopolitical-watch',
    title: 'Additional Geopolitical Watch',
    shortTitle: 'Geopolitical Watch',
    subtitle: 'Additional editorial regional and international security priorities',
    source: PRIORITY_DATA_METADATA.geopoliticalWatch.source,
    vintage: PRIORITY_DATA_METADATA.geopoliticalWatch.vintage,
    countries: [
      { code: 'IL', monitoringType: 'geopolitical-watch' },
      { code: 'IR', monitoringType: 'geopolitical-watch' },
      { code: 'SD', monitoringType: 'geopolitical-watch' },
      { code: 'LB', monitoringType: 'geopolitical-watch' },
      { code: 'CD', monitoringType: 'geopolitical-watch' },
      { code: 'IQ', monitoringType: 'geopolitical-watch' }
    ]
  }
];

function hydrateEntry(entry, group) {
  const base = getCountry(entry.code);
  if (!base) {
    throw new Error(`Priority country code "${entry.code}" does not exist in canonical countries dataset.`);
  }
  return {
    code: base.code,
    name: base.name,
    flag: base.flag,
    region: base.region,
    aliases: base.aliases || [],
    groupId: group.id,
    monitoringType: entry.monitoringType,
    dataSource: group.source,
    dataVintage: group.vintage,
    ...(typeof entry.rank === 'number' ? { rank: entry.rank, gdpRank: entry.rank } : {}),
    ...(typeof entry.gdpTrillion === 'number' ? { gdpTrillion: entry.gdpTrillion } : {}),
    ...(typeof entry.conflictRank === 'number' ? { conflictRank: entry.conflictRank } : {}),
    ...(group.reportingPeriod ? { reportingPeriod: group.reportingPeriod } : {})
  };
}

export const HYDRATED_PRIORITY_GROUPS = PRIORITY_COUNTRY_GROUPS.map((group) => ({
  id: group.id,
  title: group.title,
  shortTitle: group.shortTitle,
  subtitle: group.subtitle,
  source: group.source,
  vintage: group.vintage,
  ...(group.metric ? { metric: group.metric } : {}),
  ...(group.reportingPeriod ? { reportingPeriod: group.reportingPeriod } : {}),
  countries: group.countries.map((entry) => hydrateEntry(entry, group))
}));

// Merged metadata per unique ISO code (e.g., BR holds both gdpRank=10 and conflictRank=10)
const uniqueMap = new Map();
for (const group of HYDRATED_PRIORITY_GROUPS) {
  for (const country of group.countries) {
    const existing = uniqueMap.get(country.code);
    if (!existing) {
      uniqueMap.set(country.code, {
        code: country.code,
        name: country.name,
        flag: country.flag,
        region: country.region,
        aliases: country.aliases,
        groups: [group.id],
        monitoringTypes: [country.monitoringType],
        ...(country.gdpRank !== undefined ? { rank: country.gdpRank, gdpRank: country.gdpRank, gdpTrillion: country.gdpTrillion, economySource: group.source, economyVintage: group.vintage } : {}),
        ...(country.conflictRank !== undefined ? { conflictRank: country.conflictRank, conflictSource: group.source, conflictVintage: group.vintage, reportingPeriod: group.reportingPeriod } : {})
      });
    } else {
      if (!existing.groups.includes(group.id)) existing.groups.push(group.id);
      if (!existing.monitoringTypes.includes(country.monitoringType)) existing.monitoringTypes.push(country.monitoringType);
      if (country.gdpRank !== undefined) {
        existing.rank = country.gdpRank;
        existing.gdpRank = country.gdpRank;
        existing.gdpTrillion = country.gdpTrillion;
        existing.economySource = group.source;
        existing.economyVintage = group.vintage;
      }
      if (country.conflictRank !== undefined) {
        existing.conflictRank = country.conflictRank;
        existing.conflictSource = group.source;
        existing.conflictVintage = group.vintage;
        existing.reportingPeriod = group.reportingPeriod;
      }
    }
  }
}

export const UNIQUE_PRIORITY_COUNTRIES = Array.from(uniqueMap.values());
export const PRIORITY_COUNTRY_CODES = UNIQUE_PRIORITY_COUNTRIES.map((c) => c.code);
export const PRIORITY_COUNTRY_MAP = uniqueMap;

// Two display sections for the primary selector & homepage overview (conflict-watch combines ACLED + geopolitical-watch)
export const PRIORITY_SELECTOR_GROUPS = [
  {
    id: 'top-economies',
    title: 'Top Global Economies',
    source: PRIORITY_DATA_METADATA.economies.source,
    vintage: PRIORITY_DATA_METADATA.economies.vintage,
    countries: HYDRATED_PRIORITY_GROUPS[0].countries
  },
  {
    id: 'conflict-watch',
    title: 'Conflict & Security Watch',
    source: `${PRIORITY_DATA_METADATA.conflictIndex.source} + ${PRIORITY_DATA_METADATA.geopoliticalWatch.source}`,
    vintage: PRIORITY_DATA_METADATA.conflictIndex.vintage,
    countries: [
      ...HYDRATED_PRIORITY_GROUPS[1].countries,
      ...HYDRATED_PRIORITY_GROUPS[2].countries
    ]
  }
];

export function isPriorityCountry(code) {
  return uniqueMap.has(String(code || '').toUpperCase());
}

export function getPriorityMeta(code) {
  return uniqueMap.get(String(code || '').toUpperCase()) || null;
}

export function getPriorityCountriesPayload() {
  return {
    success: true,
    total: UNIQUE_PRIORITY_COUNTRIES.length,
    metadata: PRIORITY_DATA_METADATA,
    groups: HYDRATED_PRIORITY_GROUPS,
    selectorGroups: PRIORITY_SELECTOR_GROUPS,
    countries: UNIQUE_PRIORITY_COUNTRIES,
    generatedAt: new Date().toISOString()
  };
}
