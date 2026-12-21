import { env } from '../config/env.js';
import { ARTICLE_CATEGORIES } from '../data/categories.js';
import { classifyAIError, getGeminiClient, getOpenAIClient, recordAIProviderStatus } from './aiConfigService.js';

export const AI_ARTICLE_DISCLOSURE = 'AI-assisted summary based on cited published sources.';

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
 * Checks generated text for suspicious quoted strings or fabricated numbers not present
 * anywhere in the cited source evidence corpus.
 */
export function auditGeneratedClaims({ generatedText = '', evidenceSources = [] }) {
  const warnings = [];
  const corpus = evidenceSources.map((s) => `${s.title || ''} ${s.snippet || ''} ${s.publisherName || ''}`).join(' ').toLowerCase();

  // Check multi-word direct quotes "..."
  const quoteMatches = String(generatedText).match(/"([^"]{18,})"/g) || [];
  for (const rawQ of quoteMatches) {
    const inner = rawQ.slice(1, -1).toLowerCase().trim();
    if (inner === AI_ARTICLE_DISCLOSURE.toLowerCase()) continue;
    const sample = inner.slice(0, 24);
    if (sample && !corpus.includes(sample)) {
      warnings.push(`Potential ungrounded direct quote detected: ${rawQ.slice(0, 60)}...`);
    }
  }

  // Check large numeric figures (casualties / financial amounts)
  const numericMatches = String(generatedText).match(/\b\d{2,}(?:,\d{3})*\b/g) || [];
  for (const num of numericMatches) {
    // Ignore calendar years 1990-2035
    const n = Number(num.replace(/,/g, ''));
    if (n >= 1990 && n <= 2035) continue;
    if (!corpus.includes(num.toLowerCase()) && !corpus.includes(String(n))) {
      warnings.push(`Numeric figure "${num}" not directly verified in source excerpts; requires human verification.`);
    }
  }

  return {
    passed: warnings.length === 0,
    warnings: Array.from(new Set(warnings)).slice(0, 10)
  };
}

function buildArticlePrompt({ verification, evidenceSources, queryContext }) {
  const evidenceBlock = evidenceSources.slice(0, 12).map((s, idx) => (
    `[${idx + 1}] (${s.qualityTier}) ${s.publisherName} — ${s.title}\nURL: ${s.sourceUrl}\nPublished: ${s.publishedDateText || 'unknown'} | Event Date: ${s.eventDateText || 'unknown'} (${s.eventDateConfidence || 'unknown'})\nExcerpt: ${s.snippet || '(no excerpt provided)'}`
  )).join('\n\n');

  const validCategories = ARTICLE_CATEGORIES.join(', ');

  return [
    'You are ORBINETRA Senior Editorial Desk.',
    'Draft a neutral, factual, professional news article strictly from the VERIFIED evidence below.',
    'CRITICAL NON-NEGOTIABLE RULES:',
    '- NEVER invent names, direct quotes, casualty counts, incident times, financial amounts, medical findings, or official statements.',
    '- Separate established facts from attributed allegations and explicitly note what remains unknown or disputed.',
    '- Do NOT present uncertain claims as definitive facts.',
    '- Do NOT write in the voice of an on-the-ground eyewitness reporter.',
    '- Keep neutral journalistic tone, no sensational or clickbait headlines.',
    `Event location context: ${[queryContext.city, queryContext.state, queryContext.countryName].filter(Boolean).join(', ') || 'Global'}`,
    `Verification verdict: ${verification.verdict}`,
    verification.contradictions?.length ? `Disagreements to preserve explicitly: ${verification.contradictions.join(' | ')}` : '',
    verification.unknownOrMissing?.length ? `Unknown/missing details to acknowledge: ${verification.unknownOrMissing.join(' | ')}` : '',
    `Allowed categories: ${validCategories}`,
    '\nCITED EVIDENCE:',
    evidenceBlock,
    '\nReturn strictly JSON matching this schema:',
    JSON.stringify({
      headline: 'Neutral, accurate headline <= 160 chars',
      summary: 'Concise 2-sentence factual summary <= 350 chars',
      body: 'Structured multi-paragraph article separating confirmed facts, official attribution, background, and unconfirmed/unknown information.',
      background: 'Relevant factual background strictly supported by sources, or empty string.',
      category: 'One value from Allowed categories',
      sourceReferences: ['URLs cited from the evidence list only']
    })
  ].filter(Boolean).join('\n');
}

export async function generateVerifiedArticle({
  verification,
  evidenceSources = [],
  queryContext = {}
}, options = {}) {
  // Hard gate: AI article generation may NEVER bypass verification!
  if (!verification || !['VERIFIED', 'NEEDS_VERIFICATION', 'DISPUTED'].includes(verification.verdict)) {
    return {
      ok: false,
      state: 'VERIFICATION_REQUIRED',
      errorMessage: `Cannot generate article before verification passes (verdict=${verification?.verdict || 'NONE'}).`
    };
  }
  const credible = evidenceSources.filter((s) => s.qualityTier !== 'REJECTED' && s.sourceUrl);
  if (credible.length === 0) {
    return {
      ok: false,
      state: 'NO_CREDIBLE_SOURCES',
      errorMessage: 'Cannot generate an article with zero credible cited sources.'
    };
  }

  const prompt = buildArticlePrompt({ verification, evidenceSources: credible, queryContext });
  const allowedUrls = new Set(credible.map((s) => s.sourceUrl));

  let rawText = '';
  let generatedBy = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const errors = [];

  // Try Gemini first (or injected client for tests), then OpenAI if configured/available
  const geminiClient = options.geminiClient !== undefined ? options.geminiClient : getGeminiClient();
  const openaiClient = options.openaiClient !== undefined ? options.openaiClient : getOpenAIClient();

  if (geminiClient && options.preferProvider !== 'openai') {
    try {
      const model = options.geminiModel || env.geminiModel;
      if (typeof geminiClient.interactions?.create === 'function') {
        try {
          const inter = await geminiClient.interactions.create({ model, input: prompt });
          rawText = inter.output_text || '';
          inputTokens = Number(inter?.usage?.input_tokens || 0);
          outputTokens = Number(inter?.usage?.output_tokens || 0);
        } catch (interErr) {
          const interClassified = classifyAIError(interErr, 'Gemini Interactions Draft');
          if (interClassified.state === 'AUTHENTICATION_ERROR') throw interErr;
          const res = await geminiClient.models.generateContent({ model, contents: prompt });
          rawText = res.text || '';
          inputTokens = Number(res?.usageMetadata?.promptTokenCount || 0);
          outputTokens = Number(res?.usageMetadata?.candidatesTokenCount || 0);
        }
      } else {
        const res = await geminiClient.models.generateContent({ model, contents: prompt });
        rawText = res.text || '';
        inputTokens = Number(res?.usageMetadata?.promptTokenCount || 0);
        outputTokens = Number(res?.usageMetadata?.candidatesTokenCount || 0);
      }
      generatedBy = `gemini:${model}`;
      await recordAIProviderStatus('gemini_research', { ok: true, requests: 1, tokensUsed: inputTokens + outputTokens });
    } catch (err) {
      const classified = classifyAIError(err, 'Gemini Article Draft');
      errors.push(`Gemini: ${classified.message}`);
      await recordAIProviderStatus('gemini_research', { ok: false, state: classified.state, errorMessage: classified.message, requests: 1 });
    }
  }

  if (!rawText && openaiClient) {
    try {
      const model = options.openaiModel || env.openaiModel;
      const res = await openaiClient.responses.create({ model, input: prompt });
      rawText = res.output_text || '';
      inputTokens += Number(res?.usage?.input_tokens || 0);
      outputTokens += Number(res?.usage?.output_tokens || 0);
      generatedBy = `openai:${model}`;
      await recordAIProviderStatus('openai_research', { ok: true, requests: 1, tokensUsed: inputTokens + outputTokens });
    } catch (err) {
      const classified = classifyAIError(err, 'OpenAI Article Draft');
      errors.push(`OpenAI: ${classified.message}`);
      await recordAIProviderStatus('openai_research', { ok: false, state: classified.state, errorMessage: classified.message, requests: 1 });
    }
  }

  if (!rawText) {
    return {
      ok: false,
      state: 'PROVIDER_QUOTA_EXCEEDED',
      errorMessage: errors.length ? errors.join(' | ') : 'No AI provider available to draft the article.'
    };
  }

  const parsed = parseJsonBlock(rawText);
  if (!parsed?.headline || !parsed?.body) {
    return {
      ok: false,
      state: 'INVALID_AI_OUTPUT',
      errorMessage: 'AI model returned incomplete structured article JSON.'
    };
  }

  const validCategory = ARTICLE_CATEGORIES.includes(parsed.category)
    ? parsed.category
    : (ARTICLE_CATEGORIES.includes(queryContext.category) ? queryContext.category : 'World');

  const citedUrls = Array.isArray(parsed.sourceReferences) && parsed.sourceReferences.length
    ? parsed.sourceReferences.filter((u) => allowedUrls.has(u))
    : credible.slice(0, 6).map((s) => s.sourceUrl);

  const finalBody = [
    String(parsed.body).trim(),
    parsed.background ? `\n\nBackground:\n${String(parsed.background).trim()}` : '',
    `\n\n—\n${AI_ARTICLE_DISCLOSURE}`
  ].join('');

  const audit = auditGeneratedClaims({
    generatedText: `${parsed.headline} ${parsed.summary || ''} ${parsed.body}`,
    evidenceSources: credible
  });

  return {
    ok: true,
    generatedBy,
    headline: String(parsed.headline).trim().slice(0, 240),
    summary: String(parsed.summary || parsed.body).trim().slice(0, 650),
    body: finalBody,
    background: String(parsed.background || '').trim(),
    category: validCategory,
    sourceUrls: citedUrls.length ? citedUrls : credible.slice(0, 6).map((s) => s.sourceUrl),
    sourcePublisherNames: Array.from(new Set(credible.map((s) => s.publisherName).filter(Boolean))),
    aiAssisted: true,
    aiDisclosure: AI_ARTICLE_DISCLOSURE,
    evidenceClassification: verification.verdict === 'VERIFIED' ? 'AI_GENERATED_SUMMARY' : verification.evidenceClassification,
    claimAudit: audit,
    inputTokens,
    outputTokens
  };
}
