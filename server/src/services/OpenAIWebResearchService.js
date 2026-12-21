import { env } from '../config/env.js';
import { canonicalizeUrl } from './normalizer.js';
import { classifyAIError, getOpenAIClient, recordAIProviderStatus } from './aiConfigService.js';

function safeDomain(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function parseJsonBlock(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Extracts verified URL citations strictly from OpenAI Responses API tool/annotation outputs.
 * Never trusts ungrounded URLs generated solely inside free-form prose.
 */
export function extractOpenAICitations(response) {
  const seen = new Set();
  const citations = [];

  const pushUrl = (rawUrl, title = '', origin = 'url_citation', snippet = '') => {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
    const canonical = canonicalizeUrl(rawUrl);
    if (!canonical || seen.has(canonical)) return;
    seen.add(canonical);
    citations.push({
      sourceUrl: rawUrl,
      canonicalUrl: canonical,
      domain: safeDomain(canonical),
      title: String(title || '').trim(),
      snippet: String(snippet || '').trim(),
      origin,
      citationVerified: true
    });
  };

  for (const item of response?.output || []) {
    // Hosted web_search_call sources list
    if (item?.type === 'web_search_call' && Array.isArray(item?.action?.sources)) {
      for (const src of item.action.sources) {
        if (src?.url) pushUrl(src.url, src.title || safeDomain(src.url), 'web_search_call_source');
      }
    }
    // Message content URL citation annotations
    if (item?.type === 'message' && Array.isArray(item?.content)) {
      for (const block of item.content) {
        for (const ann of block?.annotations || []) {
          if (ann?.type === 'url_citation' && ann?.url) {
            pushUrl(ann.url, ann.title || safeDomain(ann.url), 'url_citation');
          }
        }
      }
    }
  }

  return citations;
}

function buildResearchPrompt({ countryName, countryCode, state, city, date, from, to, dateMode, category, language, keywords }) {
  const locationParts = [city, state, countryName && countryName !== 'All Countries' ? `${countryName} (${countryCode})` : 'Global'].filter(Boolean);
  const targetDateLabel = from && to && from !== to ? `${from} to ${to}` : (date || from || 'latest available date');
  const modeGuidance = dateMode === 'event'
    ? 'Focus specifically on incidents/events whose ACTUAL OCCURRENCE DATE matches the target date (even if publisher articles were published on later dates).'
    : 'Focus specifically on credible news articles PUBLISHED ON the target date.';

  return [
    'You are ORBINETRA Independent Web Research Analyst.',
    'Use the web_search tool to investigate real, verifiable news and official records. DO NOT answer from memory alone and DO NOT invent URLs, headlines, quotes, casualty counts, or dates.',
    `Geographic focus: ${locationParts.join(', ')}`,
    `Target date window: ${targetDateLabel}`,
    `Date search mode: ${dateMode} — ${modeGuidance}`,
    category && category !== 'All' ? `Category focus: ${category}` : '',
    keywords ? `Specific topic/keywords: ${keywords}` : '',
    language ? `Preferred language: ${language} (also check local/official English or native-language reports if needed).` : '',
    'Search both: (1) official primary records (government, police, court, disaster management, regulatory filings), and (2) reputable national/regional/international news publishers.',
    'Return strictly JSON (no commentary outside JSON) matching this shape:',
    JSON.stringify({
      summary: 'Brief neutral synthesis based ONLY on retrieved sources.',
      sources: [
        {
          url: 'EXACT URL returned by web_search',
          title: 'Exact or faithful headline',
          publisherName: 'Publisher or institution name',
          publishedDate: 'YYYY-MM-DD or empty string if unknown',
          eventDate: 'YYYY-MM-DD or empty string if unknown',
          eventDateConfidence: 'confirmed | inferred | unknown',
          countryCode: countryCode && countryCode !== 'ALL' ? countryCode : '',
          state: state || '',
          city: city || '',
          snippet: 'Key factual excerpt <= 280 chars grounded in the source',
          isOfficialDocument: false
        }
      ],
      establishedFacts: ['Only facts explicitly supported by retrieved sources'],
      allegations: ['Reported allegations attributed to sources, if any'],
      unknownOrMissing: ['Material facts not confirmed by retrieved sources'],
      disagreements: ['Conflicting dates, figures, or claims across sources, if any']
    })
  ].filter(Boolean).join('\n');
}

export async function runOpenAIWebResearch(params = {}, options = {}) {
  const startedAt = Date.now();
  const model = options.model || env.openaiModel;
  const client = options.client || getOpenAIClient();

  if (!client) {
    return {
      attempted: false,
      ok: false,
      providerId: 'openai',
      model,
      state: 'UNCONFIGURED',
      statusCode: 503,
      errorMessage: 'OPENAI_API_KEY is not configured on the backend.',
      summary: '',
      sources: [],
      establishedFacts: [],
      allegations: [],
      unknownOrMissing: [],
      disagreements: [],
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0
    };
  }

  try {
    const prompt = buildResearchPrompt(params);
    const webSearchTool = {
      type: 'web_search',
      search_context_size: 'medium'
    };
    if (params.countryCode && params.countryCode !== 'ALL' && params.countryCode.length === 2) {
      webSearchTool.user_location = {
        type: 'approximate',
        country: params.countryCode.toUpperCase(),
        ...(params.city ? { city: params.city } : {}),
        ...(params.state ? { region: params.state } : {})
      };
    }

    const response = await client.responses.create({
      model,
      tools: [webSearchTool],
      input: prompt
    });

    const durationMs = Date.now() - startedAt;
    const rawCitations = extractOpenAICitations(response);
    const parsed = parseJsonBlock(response.output_text || '');
    const citationByCanonical = new Map(rawCitations.map((c) => [c.canonicalUrl, c]));

    // Cross-verify structured sources against actual tool citation annotations!
    const mergedSources = [];
    const seenCanonical = new Set();

    for (const s of parsed?.sources || []) {
      const canonical = canonicalizeUrl(s?.url || '');
      if (!canonical) continue;
      // Accept only URLs grounded in tool annotations/sources — reject hallucinated URLs!
      const verified = citationByCanonical.get(canonical);
      if (!verified) continue;
      seenCanonical.add(canonical);
      mergedSources.push({
        researchProvider: 'openai',
        sourceUrl: verified.sourceUrl,
        canonicalUrl: canonical,
        publisherName: s.publisherName || verified.domain || 'Web Source',
        domain: verified.domain,
        title: s.title || verified.title || verified.domain,
        snippet: String(s.snippet || verified.snippet || '').slice(0, 1200),
        publishedDateText: String(s.publishedDate || ''),
        eventDateText: String(s.eventDate || ''),
        eventDateConfidence: ['confirmed', 'inferred', 'unknown'].includes(s.eventDateConfidence) ? s.eventDateConfidence : 'unknown',
        isOfficialDocument: Boolean(s.isOfficialDocument),
        countryCode: (() => {
          const rawCc = String(s.countryCode || params.countryCode || '').toUpperCase();
          return /^[A-Z]{2}$/.test(rawCc) ? rawCc : '';
        })(),
        state: String(s.state || params.state || ''),
        city: String(s.city || params.city || ''),
        citationVerified: true,
        evidenceOrigin: `openai_responses:${verified.origin}`
      });
    }

    // Also include tool citations not listed in the JSON block
    for (const c of rawCitations) {
      if (seenCanonical.has(c.canonicalUrl)) continue;
      mergedSources.push({
        researchProvider: 'openai',
        sourceUrl: c.sourceUrl,
        canonicalUrl: c.canonicalUrl,
        publisherName: c.domain || 'Web Source',
        domain: c.domain,
        title: c.title || c.domain,
        snippet: c.snippet || '',
        publishedDateText: '',
        eventDateText: '',
        eventDateConfidence: 'unknown',
        isOfficialDocument: false,
        countryCode: params.countryCode && params.countryCode !== 'ALL' ? params.countryCode : '',
        state: params.state || '',
        city: params.city || '',
        citationVerified: true,
        evidenceOrigin: `openai_responses:${c.origin}`
      });
    }

    const inputTokens = Number(response?.usage?.input_tokens || 0);
    const outputTokens = Number(response?.usage?.output_tokens || 0);

    await recordAIProviderStatus('openai_research', {
      ok: true,
      requests: 1,
      tokensUsed: inputTokens + outputTokens,
      name: 'OpenAI Responses API (Web Search)',
      kind: 'ai_research',
      docsUrl: 'https://developers.openai.com/api/docs/guides/tools-web-search'
    });

    return {
      attempted: true,
      ok: true,
      providerId: 'openai',
      model,
      state: mergedSources.length ? 'SUCCESS_WITH_RESULTS' : 'SUCCESS_NO_RESULTS',
      statusCode: 200,
      errorMessage: '',
      summary: String(parsed?.summary || response.output_text || '').slice(0, 1500),
      sources: mergedSources,
      establishedFacts: Array.isArray(parsed?.establishedFacts) ? parsed.establishedFacts.map(String).slice(0, 15) : [],
      allegations: Array.isArray(parsed?.allegations) ? parsed.allegations.map(String).slice(0, 15) : [],
      unknownOrMissing: Array.isArray(parsed?.unknownOrMissing) ? parsed.unknownOrMissing.map(String).slice(0, 15) : [],
      disagreements: Array.isArray(parsed?.disagreements) ? parsed.disagreements.map(String).slice(0, 10) : [],
      inputTokens,
      outputTokens,
      durationMs
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const classified = classifyAIError(err, 'OpenAI Responses API');
    await recordAIProviderStatus('openai_research', {
      ok: false,
      state: classified.state,
      errorMessage: classified.message,
      requests: 1,
      name: 'OpenAI Responses API (Web Search)',
      kind: 'ai_research',
      docsUrl: 'https://developers.openai.com/api/docs/guides/tools-web-search'
    });
    return {
      attempted: true,
      ok: false,
      providerId: 'openai',
      model,
      state: classified.state,
      statusCode: classified.statusCode,
      errorMessage: classified.message,
      summary: '',
      sources: [],
      establishedFacts: [],
      allegations: [],
      unknownOrMissing: [],
      disagreements: [],
      inputTokens: 0,
      outputTokens: 0,
      durationMs
    };
  }
}

export async function probeOpenAIAuth() {
  const client = getOpenAIClient();
  if (!client) return { configured: false, authOk: false, state: 'UNCONFIGURED', message: 'OPENAI_API_KEY not set.' };
  try {
    const list = await client.models.list();
    return {
      configured: true,
      authOk: true,
      state: 'AUTHENTICATED',
      modelCount: (list.data || []).length,
      configuredModel: env.openaiModel,
      configuredImageModel: env.openaiImageModel
    };
  } catch (err) {
    const classified = classifyAIError(err, 'OpenAI');
    return { configured: true, authOk: false, state: classified.state, statusCode: classified.statusCode, message: classified.message };
  }
}
