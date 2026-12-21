import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { databaseReady } from '../config/database.js';
import { AISettings } from '../models/AISettings.js';
import { AIResearchJob } from '../models/AIResearchJob.js';
import { GeneratedVisual } from '../models/GeneratedVisual.js';
import { ProviderStatus } from '../models/ProviderStatus.js';

let cachedOpenAI = null;
let cachedOpenAIKey = '';
let cachedGemini = null;
let cachedGeminiKey = '';

export function getOpenAIClient() {
  if (!env.openaiApiKey) return null;
  if (!cachedOpenAI || cachedOpenAIKey !== env.openaiApiKey) {
    cachedOpenAI = new OpenAI({ apiKey: env.openaiApiKey, timeout: 25000 });
    cachedOpenAIKey = env.openaiApiKey;
  }
  return cachedOpenAI;
}

export function getGeminiClient() {
  if (!env.geminiApiKey) return null;
  if (!cachedGemini || cachedGeminiKey !== env.geminiApiKey) {
    cachedGemini = new GoogleGenAI({ apiKey: env.geminiApiKey });
    cachedGeminiKey = env.geminiApiKey;
  }
  return cachedGemini;
}

export function resetAIClients() {
  cachedOpenAI = null;
  cachedOpenAIKey = '';
  cachedGemini = null;
  cachedGeminiKey = '';
}

export async function getAISettings() {
  const defaults = {
    key: 'global_ai_controls',
    aiResearchEnabled: env.aiResearchEnabled,
    autoPublishLowRisk: env.aiAutoPublishLowRisk, // Defaults strictly to false
    requireHumanReview: env.aiRequireHumanReview, // Defaults strictly to true
    aiImageGenerationEnabled: env.aiImageGenerationEnabled,
    dailyResearchLimit: env.aiDailyResearchLimit,
    dailyImageLimit: env.aiDailyImageLimit,
    dailySpendLimitUsd: env.aiDailySpendLimitUsd,
    maxResearchAttempts: env.aiMaxResearchAttempts,
    updatedBy: 'env-default'
  };

  if (!databaseReady()) return defaults;

  let doc = await AISettings.findOne({ key: 'global_ai_controls' }).lean();
  if (!doc) {
    const created = await AISettings.create(defaults).catch(() => null);
    doc = created ? created.toObject() : defaults;
  }
  return doc;
}

export async function updateAISettings(patch = {}, updatedBy = 'admin') {
  if (!databaseReady()) {
    const err = new Error('MongoDB connection required to persist AI settings.');
    err.statusCode = 503;
    throw err;
  }

  const allowed = {};
  if (typeof patch.aiResearchEnabled === 'boolean') allowed.aiResearchEnabled = patch.aiResearchEnabled;
  if (typeof patch.autoPublishLowRisk === 'boolean') allowed.autoPublishLowRisk = patch.autoPublishLowRisk;
  if (typeof patch.requireHumanReview === 'boolean') allowed.requireHumanReview = patch.requireHumanReview;
  if (typeof patch.aiImageGenerationEnabled === 'boolean') allowed.aiImageGenerationEnabled = patch.aiImageGenerationEnabled;
  if (typeof patch.dailyResearchLimit === 'number' && Number.isFinite(patch.dailyResearchLimit)) {
    allowed.dailyResearchLimit = Math.max(0, Math.min(10000, Math.floor(patch.dailyResearchLimit)));
  }
  if (typeof patch.dailyImageLimit === 'number' && Number.isFinite(patch.dailyImageLimit)) {
    allowed.dailyImageLimit = Math.max(0, Math.min(1000, Math.floor(patch.dailyImageLimit)));
  }
  if (typeof patch.dailySpendLimitUsd === 'number' && Number.isFinite(patch.dailySpendLimitUsd)) {
    allowed.dailySpendLimitUsd = Math.max(0, Math.min(1000, Number(patch.dailySpendLimitUsd)));
  }
  if (typeof patch.maxResearchAttempts === 'number' && Number.isFinite(patch.maxResearchAttempts)) {
    allowed.maxResearchAttempts = Math.max(1, Math.min(5, Math.floor(patch.maxResearchAttempts)));
  }
  allowed.updatedBy = updatedBy;

  const doc = await AISettings.findOneAndUpdate(
    { key: 'global_ai_controls' },
    { $set: allowed, $setOnInsert: { key: 'global_ai_controls' } },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  return doc;
}

function startOfUtcDay() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function getDailyAIUsage() {
  if (!databaseReady()) {
    return {
      dateUtc: startOfUtcDay().toISOString().slice(0, 10),
      researchJobsToday: 0,
      imagesGeneratedToday: 0,
      estimatedSpendTodayUsd: 0,
      totalInputTokensToday: 0,
      totalOutputTokensToday: 0,
      totalTokensToday: 0
    };
  }

  const dayStart = startOfUtcDay();
  const [jobAgg, imageCount] = await Promise.all([
    AIResearchJob.aggregate([
      { $match: { createdAt: { $gte: dayStart }, status: { $ne: 'BLOCKED' } } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          spend: { $sum: { $ifNull: ['$costEstimateUsd', 0] } },
          inputTokens: { $sum: { $ifNull: ['$tokenUsage.inputTokens', 0] } },
          outputTokens: { $sum: { $ifNull: ['$tokenUsage.outputTokens', 0] } },
          totalTokens: { $sum: { $ifNull: ['$tokenUsage.totalTokens', 0] } }
        }
      }
    ]),
    GeneratedVisual.countDocuments({ aiGenerated: true, createdAt: { $gte: dayStart }, status: 'created' })
  ]);

  const row = jobAgg[0] || {};
  return {
    dateUtc: dayStart.toISOString().slice(0, 10),
    researchJobsToday: row.count || 0,
    imagesGeneratedToday: imageCount || 0,
    estimatedSpendTodayUsd: Number((row.spend || 0).toFixed(4)),
    totalInputTokensToday: row.inputTokens || 0,
    totalOutputTokensToday: row.outputTokens || 0,
    totalTokensToday: row.totalTokens || 0
  };
}

export async function checkResearchBudget() {
  const [settings, usage] = await Promise.all([getAISettings(), getDailyAIUsage()]);
  if (!settings.aiResearchEnabled) {
    return { allowed: false, reason: 'AI research is currently disabled by administrator kill-switch.', settings, usage };
  }
  if (!env.openaiApiKey && !env.geminiApiKey) {
    return { allowed: false, reason: 'Neither OPENAI_API_KEY nor GEMINI_API_KEY is configured on the backend.', settings, usage };
  }
  if (settings.dailyResearchLimit > 0 && usage.researchJobsToday >= settings.dailyResearchLimit) {
    return { allowed: false, reason: `Daily AI research limit reached (${usage.researchJobsToday}/${settings.dailyResearchLimit}).`, settings, usage };
  }
  if (settings.dailySpendLimitUsd > 0 && usage.estimatedSpendTodayUsd >= settings.dailySpendLimitUsd) {
    return { allowed: false, reason: `Daily AI spend cap reached ($${usage.estimatedSpendTodayUsd}/$${settings.dailySpendLimitUsd}).`, settings, usage };
  }
  return { allowed: true, reason: '', settings, usage };
}

export async function checkImageBudget() {
  const [settings, usage] = await Promise.all([getAISettings(), getDailyAIUsage()]);
  if (!settings.aiImageGenerationEnabled) {
    return { allowed: false, reason: 'AI image generation is disabled by administrator settings.', settings, usage };
  }
  if (settings.dailyImageLimit > 0 && usage.imagesGeneratedToday >= settings.dailyImageLimit) {
    return { allowed: false, reason: `Daily AI image generation cap reached (${usage.imagesGeneratedToday}/${settings.dailyImageLimit}).`, settings, usage };
  }
  if (settings.dailySpendLimitUsd > 0 && usage.estimatedSpendTodayUsd >= settings.dailySpendLimitUsd) {
    return { allowed: false, reason: `Daily AI spend cap reached ($${usage.estimatedSpendTodayUsd}/$${settings.dailySpendLimitUsd}).`, settings, usage };
  }
  return { allowed: true, reason: '', settings, usage };
}

export function classifyAIError(err, providerName = 'AI Provider') {
  const status = err?.status || err?.statusCode || err?.response?.status || 0;
  const rawMessage = String(err?.message || err?.error?.message || 'Request failed.').slice(0, 320);
  // Strip any accidental token/key pattern
  const message = rawMessage
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/AQ\.[A-Za-z0-9._-]{12,}/g, '[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/([?&](?:apikey|api_key|api-key|access_key|key|token)=)[^&\s"']+/gi, '$1[REDACTED]');

  if (status === 401 || /invalid api key|incorrect api key|api key not valid|unauthenticated/i.test(message)) {
    return { state: 'AUTHENTICATION_ERROR', statusCode: status || 401, message };
  }
  if (status === 402 || /credit_balance_exhausted|insufficient_quota|no credits remaining|quota exceeded|exceeded your current quota|billing/i.test(message)) {
    return { state: 'PROVIDER_QUOTA_EXCEEDED', statusCode: status || 429, message };
  }
  if (status === 429 || /rate limit|too many requests/i.test(message)) {
    return { state: 'RATE_LIMITED', statusCode: 429, message };
  }
  if (status === 404 || /no longer available|model not found|not supported/i.test(message)) {
    return { state: 'MODEL_UNAVAILABLE', statusCode: 404, message };
  }
  return { state: 'PROVIDER_UNAVAILABLE', statusCode: status || 503, message: `${providerName}: ${message}` };
}

export function estimateResearchCostUsd({ openaiInput = 0, openaiOutput = 0, geminiInput = 0, geminiOutput = 0, images = 0 }) {
  // Conservative approximate upper-bound estimates for spend-limit circuit breaking only
  const openaiCost = (openaiInput / 1_000_000) * 0.75 + (openaiOutput / 1_000_000) * 4.5;
  const geminiCost = (geminiInput / 1_000_000) * 0.30 + (geminiOutput / 1_000_000) * 2.5;
  const imageCost = images * 0.04;
  return Number((openaiCost + geminiCost + imageCost).toFixed(5));
}

export async function recordAIProviderStatus(providerId, { ok, state = '', errorMessage = '', requests = 1, tokensUsed = 0, name, kind = 'ai_research', docsUrl = '', notes = '' }) {
  if (!databaseReady()) return;
  const today = new Date().toISOString().slice(0, 10);
  const doc = await ProviderStatus.findOne({ providerId });
  const mappedStatus = ok ? 'healthy' : (state === 'RATE_LIMITED' || state === 'PROVIDER_QUOTA_EXCEEDED' ? 'rate_limited' : 'degraded');

  if (!doc) {
    await ProviderStatus.create({
      providerId,
      name: name || providerId,
      kind,
      configured: true,
      status: mappedStatus,
      docsUrl,
      quotaDate: today,
      requestsToday: requests,
      lastAttemptAt: new Date(),
      ...(ok ? { lastSuccessAt: new Date(), totalSynced: 1 } : { lastErrorAt: new Date(), lastErrorMessage: errorMessage }),
      usedTokens: tokensUsed || 0,
      notes
    }).catch(() => {});
    return;
  }

  if (doc.quotaDate !== today) {
    doc.quotaDate = today;
    doc.requestsToday = 0;
  }
  doc.configured = true;
  doc.lastAttemptAt = new Date();
  doc.requestsToday += requests;
  doc.usedTokens = (doc.usedTokens || 0) + (tokensUsed || 0);
  if (ok) {
    doc.status = 'healthy';
    doc.lastSuccessAt = new Date();
    doc.lastErrorMessage = '';
    doc.totalSynced += 1;
  } else {
    doc.status = mappedStatus;
    doc.lastErrorAt = new Date();
    doc.lastErrorMessage = String(errorMessage || '').slice(0, 320);
  }
  await doc.save().catch(() => {});
}

export async function getAIProvidersStatusSummary() {
  const [settings, usage] = await Promise.all([getAISettings(), getDailyAIUsage()]);
  const dbDocs = databaseReady()
    ? await ProviderStatus.find({ providerId: { $in: ['openai_research', 'gemini_research', 'openai_image', 'gemini_image'] } }).lean()
    : [];
  const byId = new Map(dbDocs.map((d) => [d.providerId, d]));

  const buildEntry = (id, label, kind, configured, model, docsUrl) => {
    const doc = byId.get(id);
    return {
      providerId: id,
      name: label,
      kind,
      configured,
      model,
      status: !configured ? 'unconfigured' : (doc?.status || 'configured_unverified'),
      lastAttemptAt: doc?.lastAttemptAt || null,
      lastSuccessAt: doc?.lastSuccessAt || null,
      lastErrorMessage: doc?.lastErrorMessage || '',
      requestsToday: doc?.requestsToday || 0,
      usedTokens: doc?.usedTokens || 0,
      docsUrl
    };
  };

  return {
    settings: {
      aiResearchEnabled: settings.aiResearchEnabled,
      autoPublishLowRisk: settings.autoPublishLowRisk,
      requireHumanReview: settings.requireHumanReview,
      aiImageGenerationEnabled: settings.aiImageGenerationEnabled,
      dailyResearchLimit: settings.dailyResearchLimit,
      dailyImageLimit: settings.dailyImageLimit,
      dailySpendLimitUsd: settings.dailySpendLimitUsd,
      maxResearchAttempts: settings.maxResearchAttempts
    },
    usage,
    providers: [
      buildEntry('openai_research', 'OpenAI Responses API (Web Search)', 'ai_research', Boolean(env.openaiApiKey), env.openaiModel, 'https://developers.openai.com/api/docs/guides/tools-web-search'),
      buildEntry('gemini_research', 'Google Gemini API (Google Search Grounding)', 'ai_research', Boolean(env.geminiApiKey), env.geminiModel, 'https://ai.google.dev/gemini-api/docs/google-search'),
      buildEntry('openai_image', 'OpenAI Image Generation API', 'ai_image', Boolean(env.openaiApiKey), env.openaiImageModel, 'https://developers.openai.com/api/docs/guides/image-generation'),
      buildEntry('gemini_image', 'Google Gemini Image Generation (Nano Banana)', 'ai_image', Boolean(env.geminiApiKey), env.geminiImageModel, 'https://ai.google.dev/gemini-api/docs/image-generation')
    ]
  };
}
