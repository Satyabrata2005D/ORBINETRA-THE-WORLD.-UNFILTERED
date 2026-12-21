import { canonicalizeUrl, normalizeHeadline } from './normalizer.js';
import { getCountry } from '../data/countries.js';

const TIER_A_DOMAIN_PATTERNS = [
  /\.gov$/i,
  /\.gov\.[a-z]{2,3}$/i,
  /\.nic\.in$/i,
  /\.edu$/i,
  /\.ac\.in$/i,
  /(^|\.)(who\.int|un\.org|supremecourt\.gov|sci\.gov\.in|nhrc\.nic\.in|pib\.gov\.in|ndma\.gov\.in|sec\.gov|bseindia\.com|nseindia\.com|coalindia\.in|rbi\.org\.in|imf\.org|worldbank\.org|europa\.eu|parliament\.uk|congress\.gov)$/i
];

const TIER_B_DOMAINS = new Set([
  'reuters.com', 'apnews.com', 'afp.com', 'bbc.com', 'bbc.co.uk',
  'thehindu.com', 'indianexpress.com', 'hindustantimes.com', 'timesofindia.indiatimes.com',
  'indiatimes.com', 'ndtv.com', 'telegraphindia.com', 'anandabazar.com',
  'economictimes.indiatimes.com', 'livemint.com', 'business-standard.com',
  'deccanherald.com', 'scroll.in', 'theprint.in', 'thewire.in', 'ptinews.com', 'aniin.com',
  'dw.com', 'france24.com', 'aljazeera.com', 'theguardian.com', 'nytimes.com',
  'washingtonpost.com', 'wsj.com', 'ft.com', 'bloomberg.com', 'cnbc.com', 'cnn.com',
  'npr.org', 'pbs.org', 'cbc.ca', 'abc.net.au', 'channelnewsasia.com', 'nhk.or.jp',
  'straitstimes.com', 'japantimes.co.jp', 'lemonde.fr', 'spiegel.de', 'politico.com',
  'statetimes.in', 'millenniumpost.in', 'tribuneindia.com', 'news18.com', 'indiatoday.in'
]);

const REJECTED_DOMAINS = [
  /(^|\.)(x\.com|twitter\.com|facebook\.com|instagram\.com|tiktok\.com|reddit\.com|quora\.com|youtube\.com|youtu\.be|pinterest\.[a-z.]+|t\.me|telegram\.org|whatsapp\.com|medium\.com|blogspot\.[a-z.]+|wordpress\.com|substack\.com|tumblr\.com|4chan\.org|8kun\.top)$/i
];

const SENSITIVITY_RULES = [
  { flag: 'sexual_assault', pattern: /\b(rape|sexual assault|sexual violence|molestation|gang[- ]?rape|sexual harassment|rg kar)\b/i },
  { flag: 'criminal_allegation', pattern: /\b(accused|charged with|indicted|arrested for|alleged murder|homicide|manslaughter|fraud allegation|extortion|bribery)\b/i },
  { flag: 'deaths_casualties', pattern: /\b(killed|dead|deaths?|fatalit(y|ies)|casualt(y|ies)|died|body found|murdered|slain|toll)\b/i },
  { flag: 'disaster_major_accident', pattern: /\b(explosion|blast|colliery|mine collapse|earthquake|tsunami|flood|cyclone|hurricane|wildfire|derailment|plane crash|landslide|stampede|disaster|fire kills)\b/i },
  { flag: 'children_vulnerable', pattern: /\b(minor|child abuse|children killed|schoolgirl|schoolboy|infant|toddler|juvenile|kidnapped child)\b/i },
  { flag: 'election_claim', pattern: /\b(election fraud|ballot rigging|stolen election|vote tampering|voting machine|poll manipulation)\b/i },
  { flag: 'ongoing_investigation', pattern: /\b(under investigation|cbi probe|police investigation|ongoing probe|judicial inquiry|sit formed|forensic inquiry|court hearing|charge[- ]?sheet)\b/i },
  { flag: 'public_health_emergency', pattern: /\b(pandemic|epidemic|outbreak|public health emergency|virus spread|lockdown|quarantine|contamination)\b/i },
  { flag: 'unverified_allegation', pattern: /\b(unverified|unconfirmed|rumou?r|allegedly|claims without evidence|anonymous source|social media claim)\b/i },
  { flag: 'financial_market_sensitive', pattern: /\b(bankruptcy|insolvency|defaulted|trading halt|market crash|insider trading|regulatory fine|earnings restatement|sebi notice|sec charges)\b/i }
];

function extractDomain(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function classifySourceTier(source = {}) {
  const domain = String(source.domain || extractDomain(source.canonicalUrl || source.sourceUrl || '')).toLowerCase();
  if (!domain || !/^https?:\/\//i.test(source.sourceUrl || source.canonicalUrl || '')) {
    return { tier: 'REJECTED', isOfficialDocument: false, reason: 'Missing or invalid source URL.' };
  }

  for (const rx of REJECTED_DOMAINS) {
    if (rx.test(domain)) {
      return { tier: 'REJECTED', isOfficialDocument: false, reason: 'Social platform, anonymous forum, or unattributed blog domain.' };
    }
  }

  // Never trust untrusted LLM-emitted isOfficialDocument flag to bypass domain verification.
  if (TIER_A_DOMAIN_PATTERNS.some((rx) => rx.test(domain))) {
    return { tier: 'A', isOfficialDocument: true, reason: 'Official government, judicial, regulatory, or institutional domain.' };
  }

  const rootMatch = Array.from(TIER_B_DOMAINS).find((d) => domain === d || domain.endsWith(`.${d}`));
  if (rootMatch) {
    return { tier: 'B', isOfficialDocument: false, reason: `Recognized journalism publisher (${rootMatch}).` };
  }

  return { tier: 'C', isOfficialDocument: false, reason: 'Identifiable third-party or specialist source requiring additional corroboration.' };
}

function headlineTokenOverlap(a, b) {
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'amid', 'says', 'said', 'report', 'news', 'near', 'about']);
  const tokA = new Set(normalizeHeadline(a).split(' ').filter((w) => w.length >= 3 && !stop.has(w)));
  const tokB = new Set(normalizeHeadline(b).split(' ').filter((w) => w.length >= 3 && !stop.has(w)));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let shared = 0;
  for (const w of tokA) if (tokB.has(w)) shared += 1;
  return shared / Math.min(tokA.size, tokB.size);
}

function detectWireOrigin(text = '') {
  const t = String(text || '');
  if (/\b(PTI|Press Trust of India)\b/i.test(t)) return 'wire:pti';
  if (/\b(ANI|Asian News International)\b/i.test(t)) return 'wire:ani';
  if (/\b(Reuters)\b/i.test(t)) return 'wire:reuters';
  if (/\b(Associated Press|\bAP\b)\b/.test(t)) return 'wire:ap';
  if (/\b(AFP|Agence France-Presse)\b/i.test(t)) return 'wire:afp';
  return '';
}

function parseIsoDateCandidate(val) {
  if (!val) return '';
  const str = String(val).trim();
  const iso = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() >= 2010 && parsed.getUTCFullYear() <= 2030) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

export function detectSensitivityFlags(text = '') {
  const flags = [];
  for (const rule of SENSITIVITY_RULES) {
    if (rule.pattern.test(text)) flags.push(rule.flag);
  }
  return flags;
}

/**
 * Deterministic fact-verification and independent-source corroboration engine.
 * Never allows duplicate/syndicated copies across OpenAI + Gemini to masquerade
 * as two independent confirmations.
 */
export function evaluateEvidenceBundle({
  rawSources = [],
  researchFindings = [],
  queryContext = {}
}) {
  const tierCounts = { A: 0, B: 0, C: 0, rejected: 0 };
  const annotatedSources = [];
  const seenCanonical = new Set();

  // 1. Canonicalize & classify each source tier
  for (const src of rawSources) {
    const canonical = canonicalizeUrl(src.canonicalUrl || src.sourceUrl || '');
    const domain = src.domain || extractDomain(canonical);
    const tierInfo = classifySourceTier({ ...src, canonicalUrl: canonical, domain });
    const normTitle = normalizeHeadline(src.title || '');
    const dedupKey = `${src.researchProvider || 'unknown'}::${canonical || normTitle}`;
    if (seenCanonical.has(dedupKey)) continue;
    seenCanonical.add(dedupKey);

    const publishedIso = parseIsoDateCandidate(src.publishedDateText || src.publishedAt);
    const eventIso = parseIsoDateCandidate(src.eventDateText || src.eventOccurredAt);
    const wire = detectWireOrigin(`${src.publisherName || ''} ${src.title || ''} ${src.snippet || ''}`);

    annotatedSources.push({
      ...src,
      canonicalUrl: canonical || src.sourceUrl,
      domain,
      normalizedTitle: normTitle,
      qualityTier: tierInfo.tier,
      tierReason: tierInfo.reason,
      isOfficialDocument: Boolean(src.isOfficialDocument || tierInfo.isOfficialDocument),
      publishedDateText: publishedIso,
      eventDateText: eventIso,
      wireOrigin: wire
    });
  }

  // 2. Collapse syndicated/duplicate sources across providers into independent source clusters
  const credibleSources = annotatedSources.filter((s) => s.qualityTier !== 'REJECTED');
  tierCounts.rejected = annotatedSources.length - credibleSources.length;

  const clusters = [];
  for (const src of credibleSources) {
    let matchedCluster = null;

    for (const cluster of clusters) {
      const rep = cluster.representative;
      const sameCanonical = src.canonicalUrl && rep.canonicalUrl && src.canonicalUrl === rep.canonicalUrl;
      const sameDomain = src.domain && rep.domain && src.domain === rep.domain;
      const highHeadlineOverlap = src.normalizedTitle && rep.normalizedTitle
        && headlineTokenOverlap(src.normalizedTitle, rep.normalizedTitle) >= 0.85;
      const sameWire = Boolean(src.wireOrigin && rep.wireOrigin && src.wireOrigin === rep.wireOrigin);

      // Same URL, same publisher domain, or identical syndicated wire copy = 1 underlying source!
      if (sameCanonical || sameDomain || (sameWire && highHeadlineOverlap) || (highHeadlineOverlap && src.wireOrigin)) {
        matchedCluster = cluster;
        break;
      }
      // Near-identical headline (>92% overlap) with identical date even without wire tag likely syndication
      if (highHeadlineOverlap && headlineTokenOverlap(src.normalizedTitle, rep.normalizedTitle) >= 0.92 && src.publishedDateText && src.publishedDateText === rep.publishedDateText) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.members.push(src);
      src.syndicationClusterKey = matchedCluster.clusterKey;
      // Upgrade representative if new source is higher tier (e.g., Tier A over Tier B)
      const rank = { A: 3, B: 2, C: 1 };
      if ((rank[src.qualityTier] || 0) > (rank[matchedCluster.representative.qualityTier] || 0)) {
        matchedCluster.representative = src;
      }
    } else {
      const clusterKey = src.domain || src.wireOrigin || `cluster-${clusters.length + 1}`;
      src.syndicationClusterKey = clusterKey;
      clusters.push({ clusterKey, representative: src, members: [src] });
    }
  }

  for (const cluster of clusters) {
    const t = cluster.representative.qualityTier;
    if (t === 'A' || t === 'B' || t === 'C') tierCounts[t] += 1;
  }

  const independentRepresentatives = clusters.map((c) => c.representative);
  const tierAOrBCount = tierCounts.A + tierCounts.B;
  const uniqueIndependentSources = independentRepresentatives.length;
  const syndicatedCollapsedCount = Math.max(0, credibleSources.length - uniqueIndependentSources);

  // 3. Corroboration rule evaluation (Phase 5)
  const officialPlusIndependentPassed = tierCounts.A >= 1 && (tierCounts.B >= 1 || tierCounts.C >= 1 || tierCounts.A >= 2);
  const corroborationPassed = tierAOrBCount >= 2 || officialPlusIndependentPassed;

  // 4. Event date consensus & disagreement detection
  const eventDates = Array.from(new Set(
    credibleSources
      .filter((s) => s.eventDateText && s.eventDateConfidence !== 'unknown')
      .map((s) => s.eventDateText)
  )).sort();

  const contradictions = [];
  let eventDateConsensus = { dateIso: '', confidence: 'unknown', reportedDates: eventDates };
  if (eventDates.length === 1) {
    const hasConfirmed = credibleSources.some((s) => s.eventDateText === eventDates[0] && s.eventDateConfidence === 'confirmed');
    eventDateConsensus = {
      dateIso: eventDates[0],
      confidence: hasConfirmed ? 'confirmed' : 'inferred',
      reportedDates: eventDates
    };
  } else if (eventDates.length > 1) {
    eventDateConsensus = {
      dateIso: eventDates[0],
      confidence: 'disputed',
      reportedDates: eventDates
    };
    contradictions.push(`Conflicting event occurrence dates reported across sources: ${eventDates.join(', ')}.`);
  }

  // Merge model-reported disagreements without concealing them
  for (const f of researchFindings) {
    for (const d of f?.disagreements || []) {
      const txt = String(d || '').trim();
      if (txt && !contradictions.includes(txt)) contradictions.push(txt);
    }
  }

  // 5. Location consensus
  const countryCode = String(
    queryContext.countryCode && queryContext.countryCode !== 'ALL'
      ? queryContext.countryCode
      : (independentRepresentatives.find((s) => s.countryCode)?.countryCode || '')
  ).toUpperCase();
  const countryMeta = countryCode ? getCountry(countryCode) : null;
  const state = queryContext.state || independentRepresentatives.find((s) => s.state)?.state || '';
  const city = queryContext.city || independentRepresentatives.find((s) => s.city)?.city || '';
  const locationConsensus = {
    countryCode,
    countryName: countryMeta?.name || queryContext.countryName || countryCode,
    state,
    city,
    reliable: Boolean(countryCode && countryCode !== 'ALL')
  };

  // 6. Sensitivity & risk evaluation (Phase 8 mandatory human review rules)
  const combinedText = [
    queryContext.keywords || '',
    queryContext.category || '',
    ...credibleSources.map((s) => `${s.title} ${s.snippet}`),
    ...researchFindings.map((f) => f?.summary || '')
  ].join(' ');
  const sensitivityFlags = detectSensitivityFlags(combinedText);
  const riskLevel = sensitivityFlags.some((f) => ['sexual_assault', 'children_vulnerable', 'deaths_casualties', 'disaster_major_accident', 'criminal_allegation'].includes(f))
    ? 'sensitive'
    : (sensitivityFlags.length > 0 || contradictions.length > 0 ? 'high' : 'low');

  // 7. Separate established facts, allegations, and unknowns
  const establishedFacts = [];
  const allegations = [];
  const unknownOrMissing = [];
  for (const f of researchFindings) {
    for (const item of f?.establishedFacts || []) {
      if (item && !establishedFacts.includes(item)) establishedFacts.push(item);
    }
    for (const item of f?.allegations || []) {
      if (item && !allegations.includes(item)) allegations.push(item);
    }
    for (const item of f?.unknownOrMissing || []) {
      if (item && !unknownOrMissing.includes(item)) unknownOrMissing.push(item);
    }
  }
  if (eventDateConsensus.confidence === 'unknown') {
    unknownOrMissing.push('Event occurrence date could not be confirmed from available cited sources.');
  }

  // 8. Build claim traceability
  const allUrls = independentRepresentatives.map((s) => s.sourceUrl);
  const claimTraceability = [
    ...establishedFacts.slice(0, 12).map((claim) => ({
      claim,
      classification: corroborationPassed && contradictions.length === 0 ? 'VERIFIED_FACT' : 'PUBLISHED_CLAIM',
      sourceUrls: allUrls.slice(0, 5)
    })),
    ...allegations.slice(0, 8).map((claim) => ({
      claim,
      classification: 'UNCONFIRMED_REPORT',
      sourceUrls: allUrls.slice(0, 5)
    }))
  ];

  // 9. Verdict & auto-publish eligibility
  const autoPublishBlockedReasons = [];
  let verdict = 'UNVERIFIED';
  let evidenceClassification = 'UNCONFIRMED_REPORT';

  if (annotatedSources.length === 0 || uniqueIndependentSources === 0) {
    verdict = tierCounts.rejected > 0 ? 'REJECTED' : 'UNVERIFIED';
    evidenceClassification = 'UNCONFIRMED_REPORT';
    autoPublishBlockedReasons.push('No credible independent sources found.');
  } else if (contradictions.length > 0) {
    verdict = 'DISPUTED';
    evidenceClassification = 'DEVELOPING_INCIDENT';
    autoPublishBlockedReasons.push('Conflicting claims or dates exist across cited sources.');
  } else if (corroborationPassed) {
    verdict = 'VERIFIED';
    evidenceClassification = 'VERIFIED_FACT';
  } else {
    verdict = 'NEEDS_VERIFICATION';
    evidenceClassification = 'PUBLISHED_CLAIM';
    autoPublishBlockedReasons.push(`Requires at least 2 independent Tier A/B sources (or 1 Tier A + 1 independent report); found ${tierCounts.A} Tier A, ${tierCounts.B} Tier B, ${tierCounts.C} Tier C.`);
  }

  if (sensitivityFlags.length > 0) {
    autoPublishBlockedReasons.push(`Sensitive editorial topic requires human review: ${sensitivityFlags.join(', ')}.`);
  }
  if (!locationConsensus.reliable) {
    autoPublishBlockedReasons.push('Geographic classification is not sufficiently reliable.');
  }
  if (allUrls.length === 0) {
    autoPublishBlockedReasons.push('Original source links are missing.');
  }
  if (verdict !== 'VERIFIED') {
    autoPublishBlockedReasons.push(`Verification verdict is ${verdict}.`);
  }

  const autoPublishEligible = autoPublishBlockedReasons.length === 0 && riskLevel === 'low';

  return {
    annotatedSources,
    independentRepresentatives,
    verdict,
    evidenceClassification,
    totalRawSources: annotatedSources.length,
    uniqueIndependentSources,
    syndicatedCollapsedCount,
    tierCounts,
    independentSourceUrls: allUrls,
    independentPublishers: independentRepresentatives.map((s) => s.publisherName || s.domain),
    corroborationPassed,
    officialPlusIndependentPassed,
    eventDateConsensus,
    locationConsensus,
    establishedFacts: establishedFacts.slice(0, 15),
    allegations: allegations.slice(0, 15),
    unknownOrMissing: unknownOrMissing.slice(0, 15),
    contradictions: contradictions.slice(0, 10),
    claimTraceability,
    sensitivityFlags,
    riskLevel,
    autoPublishEligible,
    autoPublishBlockedReasons,
    verifiedAt: new Date()
  };
}
