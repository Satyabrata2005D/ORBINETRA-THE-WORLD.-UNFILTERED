import { env } from '../config/env.js';
import { canonicalizeUrl } from './normalizer.js';
import { classifyAIError, getGeminiClient, recordAIProviderStatus } from './aiConfigService.js';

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
 * Extracts grounded web citations strictly from Gemini Interactions API outputs
 * OR generateContent groundingMetadata.groundingChunks.
 */
export function extractGeminiCitations(result, apiMode = 'interactions') {
  const seen = new Set();
  const citations = [];

  const pushUrl = (rawUrl, title = '', origin = 'grounding', snippet = '') => {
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

  if (apiMode === 'interactions') {
    for (const out of result?.outputs || []) {
      if (out?.type === 'google_search_result' && Array.isArray(out?.result)) {
        for (const r of out.result) {
          if (r?.url) pushUrl(r.url, r.title || safeDomain(r.url), 'google_search_result', r.snippet || '');
        }
      }
      if (Array.isArray(out?.annotations)) {
        for (const ann of out.annotations) {
          if (ann?.url) pushUrl(ann.url, ann.title || safeDomain(ann.url), 'interaction_annotation');
        }
      }
      if (Array.isArray(out?.grounding_metadata?.grounding_chunks)) {
        for (const chunk of out.grounding_metadata.grounding_chunks) {
          if (chunk?.web?.uri) pushUrl(chunk.web.uri, chunk.web.title || safeDomain(chunk.web.uri), 'grounding_chunk');
        }
      }
    }
    if (Array.isArray(result?.grounding_metadata?.grounding_chunks)) {
      for (const chunk of result.grounding_metadata.grounding_chunks) {
        if (chunk?.web?.uri) pushUrl(chunk.web.uri, chunk.web.title || safeDomain(chunk.web.uri), 'grounding_chunk');
      }
    }
  } else {
    const candidate = result?.candidates?.[0];
    for (const chunk of candidate?.groundingMetadata?.groundingChunks || []) {
      if (chunk?.web?.uri) {
        pushUrl(chunk.web.uri, chunk.web.title || safeDomain(chunk.web.uri), 'grounding_chunk');
      }
    }
  }

  return citations;
}

function buildResearchPrompt({ countryName, countryCode, state, city, date, from, to, dateMode, category, language, keywords }) {
  const locationParts = [city, state, countryName && countryName !== 'All Countries' ? `${countryName} (${countryCode})` : 'Global'].filter(Boolean);
  const targetDateLabel = from && to && from !== to ? `${from} to ${to}` : (date || from || 'latest available date');
  const modeGuidance = dateMode === 'event'
    ? 'Focus specifically on incidents/events whose ACTUAL OCCURRENCE DATE matches the target date (even if reports were published later).'
    : 'Focus specifically on credible news articles PUBLISHED ON the target date.';

  return [
    'You are ORBINETRA Independent Google Search Research Analyst.',
    'Use Google Search grounding to investigate verifiable news reports and official records. DO NOT rely on memory alone and DO NOT invent URLs, quotes, casualty counts, or dates.',
    `Geographic focus: ${locationParts.join(', ')}`,
    `Target date window: ${targetDateLabel}`,
    `Date search mode: ${dateMode} — ${modeGuidance}`,
    category && category !== 'All' ? `Category focus: ${category}` : '',
    keywords ? `Specific topic/keywords: ${keywords}` : '',
    language ? `Preferred language: ${language} (also check local/official sources if relevant).` : '',
    'Look for official documents (court, police, government, regulatory filings) and credible national/regional/international reporting.',
    'Return strictly JSON matching this structure:',
    JSON.stringify({
      summary: 'Concise neutral synthesis based ONLY on search-grounded sources.',
      sources: [
        {
          url: 'EXACT grounded source URL',
          title: 'Headline or document title',
          publisherName: 'Publisher or institution name',
          publishedDate: 'YYYY-MM-DD or empty string if unknown',
          eventDate: 'YYYY-MM-DD or empty string if unknown',
          eventDateConfidence: 'confirmed | inferred | unknown',
          countryCode: countryCode && countryCode !== 'ALL' ? countryCode : '',
          state: state || '',
          city: city || '',
          snippet: 'Key factual excerpt <= 280 chars',
          isOfficialDocument: false
        }
      ],
      establishedFacts: ['Only facts backed by grounded sources'],
      allegations: ['Attributed allegations, if any'],
      unknownOrMissing: ['Unconfirmed or missing material facts'],
      disagreements: ['Any conflicting claims/dates/counts across sources']
    })
  ].filter(Boolean).join('\n');
}

export async function runGeminiWebResearch(params = {}, options = {}) {
  const startedAt = Date.now();
  const model = options.model || env.geminiModel;
  const client = options.client || getGeminiClient();

  if (!client) {
    return {
      attempted: false,
      ok: false,
      providerId: 'gemini',
      model,
      apiMode: '',
      state: 'UNCONFIGURED',
      statusCode: 503,
      errorMessage: 'GEMINI_API_KEY is not configured on the backend.',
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

  const prompt = buildResearchPrompt(params);
  let rawResult = null;
  let apiMode = 'interactions';
  let outputText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  try {
    // Primary path: Official Gemini Interactions API with { type: 'google_search' }
    if (typeof client.interactions?.create === 'function') {
      try {
        rawResult = await client.interactions.create({
          model,
          input: prompt,
          tools: [{ type: 'google_search' }]
        });
        outputText = rawResult.output_text || '';
        inputTokens = Number(rawResult?.usage?.input_tokens || rawResult?.usage?.total_input_tokens || 0);
        outputTokens = Number(rawResult?.usage?.output_tokens || rawResult?.usage?.total_output_tokens || 0);
      } catch (interErr) {
        const classifiedInter = classifyAIError(interErr, 'Gemini Interactions API');
        // Fall back to models.generateContent only if Interactions API route/method isn't supported for this model
        if (classifiedInter.state === 'MODEL_UNAVAILABLE' || /not supported|interactions/i.test(classifiedInter.message)) {
          apiMode = 'generateContent';
          rawResult = await client.models.generateContent({
            model,
            contents: prompt,
            config: { tools: [{ googleSearch: {} }] }
          });
          outputText = rawResult.text || '';
          inputTokens = Number(rawResult?.usageMetadata?.promptTokenCount || 0);
          outputTokens = Number(rawResult?.usageMetadata?.candidatesTokenCount || 0);
        } else {
          throw interErr;
        }
      }
    } else {
      apiMode = 'generateContent';
      rawResult = await client.models.generateContent({
        model,
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] }
      });
      outputText = rawResult.text || '';
      inputTokens = Number(rawResult?.usageMetadata?.promptTokenCount || 0);
      outputTokens = Number(rawResult?.usageMetadata?.candidatesTokenCount || 0);
    }

    const durationMs = Date.now() - startedAt;
    const rawCitations = extractGeminiCitations(rawResult, apiMode);
    const parsed = parseJsonBlock(outputText);
    const citationByCanonical = new Map(rawCitations.map((c) => [c.canonicalUrl, c]));

    const mergedSources = [];
    const seenCanonical = new Set();

    for (const s of parsed?.sources || []) {
      const canonical = canonicalizeUrl(s?.url || '');
      if (!canonical) continue;
      // Preserve grounding integrity: accept URLs confirmed in grounding metadata/annotations
      const verified = citationByCanonical.get(canonical);
      if (!verified) continue;
      seenCanonical.add(canonical);
      mergedSources.push({
        researchProvider: 'gemini',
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
        evidenceOrigin: `gemini_${apiMode}:${verified.origin}`
      });
    }

    for (const c of rawCitations) {
      if (seenCanonical.has(c.canonicalUrl)) continue;
      mergedSources.push({
        researchProvider: 'gemini',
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
        evidenceOrigin: `gemini_${apiMode}:${c.origin}`
      });
    }

    await recordAIProviderStatus('gemini_research', {
      ok: true,
      requests: 1,
      tokensUsed: inputTokens + outputTokens,
      name: 'Google Gemini API (Google Search Grounding)',
      kind: 'ai_research',
      docsUrl: 'https://ai.google.dev/gemini-api/docs/google-search'
    });

    return {
      attempted: true,
      ok: true,
      providerId: 'gemini',
      model,
      apiMode,
      state: mergedSources.length ? 'SUCCESS_WITH_RESULTS' : 'SUCCESS_NO_RESULTS',
      statusCode: 200,
      errorMessage: '',
      summary: String(parsed?.summary || outputText || '').slice(0, 1500),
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
    const classified = classifyAIError(err, 'Gemini API');
    await recordAIProviderStatus('gemini_research', {
      ok: false,
      state: classified.state,
      errorMessage: classified.message,
      requests: 1,
      name: 'Google Gemini API (Google Search Grounding)',
      kind: 'ai_research',
      docsUrl: 'https://ai.google.dev/gemini-api/docs/google-search'
    });
    return {
      attempted: true,
      ok: false,
      providerId: 'gemini',
      model,
      apiMode,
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

export async function probeGeminiAuth() {
  const client = getGeminiClient();
  if (!client) return { configured: false, authOk: false, state: 'UNCONFIGURED', message: 'GEMINI_API_KEY not set.' };
  try {
    const pager = await client.models.list();
    let count = 0;
    for await (const _ of pager) {
      count += 1;
      if (count >= 40) break;
    }
    return {
      configured: true,
      authOk: true,
      state: 'AUTHENTICATED',
      modelCount: count,
      configuredModel: env.geminiModel,
      configuredImageModel: env.geminiImageModel
    };
  } catch (err) {
    const classified = classifyAIError(err, 'Gemini');
    return { configured: true, authOk: false, state: classified.state, statusCode: classified.statusCode, message: classified.message };
  }
}
