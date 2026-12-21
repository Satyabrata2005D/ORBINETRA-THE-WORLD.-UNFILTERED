import { env } from '../config/env.js';
import { ProviderError, RESPONSE_STATES } from './providerStates.js';

const DEFAULT_MIN_INTERVALS_MS = {
  gnews: 1250,
  worldnewsapi: 1250,
  allnewsapi: 750,
  newsapi: 500,
  newscatcher: 500,
  eventregistry: 400,
  guardian: 350,
  mediastack: 600
};

const AUTH_COOLDOWN_MS = 30 * 60 * 1000;      // Avoid hammering rejected 401/403 keys
const QUOTA_COOLDOWN_MS = 15 * 60 * 1000;     // Daily/monthly quota exhausted
const RATE_LIMIT_COOLDOWN_MS = 2 * 60 * 1000; // Default 429 burst cooldown when no Retry-After
const SERVER_ERROR_COOLDOWN_MS = 60 * 1000;   // Repeated 5xx/timeout cooldown
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

const providerQueues = new Map();
const lastRequestAtMap = new Map();
const inflightMap = new Map();
const responseCache = new Map();
const telemetryMap = new Map();

function ensureTelemetry(providerId) {
  let state = telemetryMap.get(providerId);
  if (!state) {
    state = {
      providerId,
      cooldownUntil: 0,
      cooldownReason: '',
      consecutiveFailures: 0,
      lastHttpStatus: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorMessage: '',
      lastErrorState: '',
      quotaRemaining: null,
      quotaUsed: null,
      lastSuccessfulCountry: null,
      lastSuccessfulCountryAt: null,
      cacheHits: 0,
      deduplicatedCalls: 0,
      rateLimitHits: 0,
      authFailures: 0
    };
    telemetryMap.set(providerId, state);
  }
  return state;
}

function parseRetryAfterMs(retryAfterHeader) {
  if (!retryAfterHeader) return null;
  const numeric = Number(retryAfterHeader);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.min(10 * 60 * 1000, Math.max(1000, numeric * 1000));
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? Math.min(10 * 60 * 1000, diff) : 1000;
  }
  return null;
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueue(providerId, minIntervalMs, task) {
  const prev = providerQueues.get(providerId) || Promise.resolve();
  const next = prev.then(async () => {
    if (minIntervalMs > 0) {
      const elapsed = Date.now() - (lastRequestAtMap.get(providerId) || 0);
      if (elapsed < minIntervalMs) {
        await sleep(minIntervalMs - elapsed);
      }
    }
    lastRequestAtMap.set(providerId, Date.now());
    return task();
  });
  providerQueues.set(providerId, next.catch(() => {}));
  return next;
}

function pruneCache() {
  if (responseCache.size <= MAX_CACHE_ENTRIES) return;
  const firstKey = responseCache.keys().next().value;
  if (firstKey !== undefined) responseCache.delete(firstKey);
}

/**
 * Executes an upstream provider request with:
 * - Short TTL response cache
 * - Single-flight deduplication for simultaneous identical requests
 * - Circuit breaker / temporary cooldown on 401/403, 429, quota exhausted, and repeated 5xx
 * - Per-provider minimum request interval queue
 * - Bounded exponential backoff retry (respecting Retry-After) on transient 429 / 503
 */
export async function executeWithResilience({
  providerId,
  providerName,
  cacheKey,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  countryCode = null,
  minIntervalMs,
  maxRetries = 1,
  baseBackoffMs = 600,
  skipCache = false,
  fn
}) {
  const state = ensureTelemetry(providerId);
  const effectiveInterval = typeof minIntervalMs === 'number'
    ? minIntervalMs
    : (env.nodeEnv === 'test' ? 0 : (DEFAULT_MIN_INTERVALS_MS[providerId] ?? 400));

  // 1. Response cache hit (namespaced by providerId to prevent cross-provider collisions)
  const namespacedCacheKey = cacheKey ? `${providerId}::${cacheKey}` : null;
  if (!skipCache && namespacedCacheKey) {
    const cached = responseCache.get(namespacedCacheKey);
    if (cached && (Date.now() - cached.ts < cacheTtlMs)) {
      state.cacheHits += 1;
      return cached.value;
    }
  }

  // 2. Single-flight deduplication for concurrent identical requests
  const flightKey = namespacedCacheKey;
  if (flightKey && inflightMap.has(flightKey)) {
    state.deduplicatedCalls += 1;
    return inflightMap.get(flightKey);
  }

  // 3. Circuit breaker / cooldown check
  const now = Date.now();
  if (state.cooldownUntil > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((state.cooldownUntil - now) / 1000));
    throw new ProviderError({
      state: state.lastErrorState || RESPONSE_STATES.RATE_LIMITED,
      statusCode: state.lastHttpStatus || (state.lastErrorState === RESPONSE_STATES.AUTHENTICATION_ERROR ? 401 : 429),
      providerId,
      providerName: providerName || providerId,
      message: `${providerName || providerId} is cooling down (${state.cooldownReason}). Retry in ${retryAfterSeconds}s.`,
      details: { cooldownActive: true, retryAfterSeconds }
    });
  }

  const run = (async () => {
    let attempt = 0;
    while (true) {
      try {
        const result = await enqueue(providerId, effectiveInterval, () => fn());
        state.consecutiveFailures = 0;
        state.cooldownUntil = 0;
        state.cooldownReason = '';
        state.lastHttpStatus = 200;
        state.lastSuccessAt = new Date().toISOString();
        state.lastErrorMessage = '';
        state.lastErrorState = '';
        if (result && typeof result.quotaLeft === 'number') state.quotaRemaining = result.quotaLeft;
        if (result && typeof result.quotaUsed === 'number') state.quotaUsed = result.quotaUsed;
        if (countryCode && countryCode !== 'ALL') {
          state.lastSuccessfulCountry = String(countryCode).toUpperCase();
          state.lastSuccessfulCountryAt = state.lastSuccessAt;
        }
        if (namespacedCacheKey && cacheTtlMs > 0) {
          responseCache.set(namespacedCacheKey, { ts: Date.now(), value: result });
          pruneCache();
        }
        return result;
      } catch (err) {
        const status = err?.statusCode || 503;
        const errState = err?.state || RESPONSE_STATES.PROVIDER_UNAVAILABLE;
        const retryAfterMs = parseRetryAfterMs(err?.details?.retryAfter);

        const isAuth = errState === RESPONSE_STATES.AUTHENTICATION_ERROR || status === 401;
        const isQuota = errState === RESPONSE_STATES.PROVIDER_QUOTA_EXCEEDED || status === 402;
        const isRateLimit = errState === RESPONSE_STATES.RATE_LIMITED || status === 429;
        const isPlan = errState === RESPONSE_STATES.PLAN_RESTRICTION || status === 426;
        const isTransient = (isRateLimit && !isQuota) || status === 503 || status === 502 || status === 504;

        // Bounded exponential backoff retry only for transient 429 burst or 5xx (never for 401/403/426/quota!)
        const canRetry = isTransient && attempt < maxRetries && (!retryAfterMs || retryAfterMs <= 5000);
        if (canRetry) {
          attempt += 1;
          const waitMs = env.nodeEnv === 'test'
            ? Math.min(20, retryAfterMs || baseBackoffMs)
            : (retryAfterMs || (baseBackoffMs * (2 ** (attempt - 1))));
          await sleep(waitMs);
          continue;
        }

        state.consecutiveFailures += 1;
        state.lastHttpStatus = status;
        state.lastErrorAt = new Date().toISOString();
        state.lastErrorMessage = err?.message || 'Provider request failed.';
        state.lastErrorState = errState;

        if (isAuth) {
          state.authFailures += 1;
          state.cooldownUntil = Date.now() + AUTH_COOLDOWN_MS;
          state.cooldownReason = 'authentication error (HTTP 401/403)';
        } else if (isQuota) {
          state.rateLimitHits += 1;
          state.cooldownUntil = Date.now() + (retryAfterMs || QUOTA_COOLDOWN_MS);
          state.cooldownReason = 'provider quota exceeded';
        } else if (isRateLimit) {
          state.rateLimitHits += 1;
          state.cooldownUntil = Date.now() + (retryAfterMs || RATE_LIMIT_COOLDOWN_MS);
          state.cooldownReason = 'HTTP 429 rate limit';
        } else if (!isPlan && state.consecutiveFailures >= 2 && status >= 500) {
          state.cooldownUntil = Date.now() + SERVER_ERROR_COOLDOWN_MS;
          state.cooldownReason = `repeated HTTP ${status} errors`;
        }

        throw err;
      }
    }
  })();

  if (flightKey) {
    inflightMap.set(flightKey, run);
  }
  try {
    return await run;
  } finally {
    if (flightKey) inflightMap.delete(flightKey);
  }
}

export function getProviderResilienceSnapshot(providerId) {
  const state = telemetryMap.get(providerId);
  if (!state) {
    return {
      circuitState: 'closed',
      cooldownUntil: null,
      cooldownReason: '',
      lastHttpStatus: null,
      quotaRemaining: null,
      quotaUsed: null,
      lastSuccessfulCountry: null,
      lastSuccessfulCountryAt: null,
      cacheHits: 0,
      deduplicatedCalls: 0,
      rateLimitHits: 0,
      authFailures: 0
    };
  }
  const now = Date.now();
  const isOpen = state.cooldownUntil > now;
  return {
    circuitState: isOpen ? 'open' : 'closed',
    cooldownUntil: isOpen ? new Date(state.cooldownUntil).toISOString() : null,
    cooldownReason: isOpen ? state.cooldownReason : '',
    lastHttpStatus: state.lastHttpStatus,
    quotaRemaining: state.quotaRemaining,
    quotaUsed: state.quotaUsed,
    lastSuccessfulCountry: state.lastSuccessfulCountry,
    lastSuccessfulCountryAt: state.lastSuccessfulCountryAt,
    cacheHits: state.cacheHits,
    deduplicatedCalls: state.deduplicatedCalls,
    rateLimitHits: state.rateLimitHits,
    authFailures: state.authFailures
  };
}

export function resetProviderResilience() {
  providerQueues.clear();
  lastRequestAtMap.clear();
  inflightMap.clear();
  responseCache.clear();
  telemetryMap.clear();
}

export { parseRetryAfterMs };
