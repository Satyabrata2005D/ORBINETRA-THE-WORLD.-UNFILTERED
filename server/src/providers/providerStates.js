export const RESPONSE_STATES = {
  SUCCESS_WITH_RESULTS: 'SUCCESS_WITH_RESULTS',
  SUCCESS_NO_RESULTS: 'SUCCESS_NO_RESULTS',
  PARTIAL_SUCCESS: 'PARTIAL_SUCCESS',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  AUTHENTICATION_ERROR: 'AUTHENTICATION_ERROR',
  PLAN_RESTRICTION: 'PLAN_RESTRICTION',
  RATE_LIMITED: 'RATE_LIMITED',
  PROVIDER_QUOTA_EXCEEDED: 'PROVIDER_QUOTA_EXCEEDED',
  OUTSIDE_ARCHIVE_WINDOW: 'OUTSIDE_ARCHIVE_WINDOW',
  INVALID_REQUEST: 'INVALID_REQUEST',
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR'
};

export class ProviderError extends Error {
  constructor({
    state = RESPONSE_STATES.PROVIDER_UNAVAILABLE,
    statusCode = 502,
    providerId,
    providerName,
    message,
    details = {}
  }) {
    super(message || `${providerName || providerId} request failed.`);
    this.name = 'ProviderError';
    this.state = state;
    this.statusCode = statusCode;
    this.providerId = providerId;
    this.providerName = providerName;
    this.details = details;
  }
}

export function classifyProviderHttpError({ providerId, providerName, status, payload, rawText = '', retryAfter = null }) {
  const apiMessage = payload?.message || payload?.error || payload?.detail?.message || payload?.errors?.[0] || rawText?.slice(0, 260) || '';
  const details = retryAfter ? { retryAfter } : {};

  if (status === 402 || /used all available tokens|insufficient tokens|token quota|tokens? exhausted|out of tokens/i.test(apiMessage)) {
    return new ProviderError({
      state: RESPONSE_STATES.PROVIDER_QUOTA_EXCEEDED,
      statusCode: status || 403,
      providerId,
      providerName,
      message: apiMessage || `${providerName} token quota exceeded.`,
      details
    });
  }

  if (status === 401 || status === 403) {
    const looksLikePlan = /\b(free|starter|developer|basic|paid)\s+plan\b|upgrade(\s+your)?\s+plan|subscription(\s+tier)?|plan\s+(only|does\s+not|restriction)|requires\s+a\s+(paid|higher)/i.test(apiMessage);
    return new ProviderError({
      state: looksLikePlan ? RESPONSE_STATES.PLAN_RESTRICTION : RESPONSE_STATES.AUTHENTICATION_ERROR,
      statusCode: status,
      providerId,
      providerName,
      message: apiMessage || `${providerName} authentication failed (HTTP ${status}).`,
      details
    });
  }

  if (status === 426) {
    return new ProviderError({
      state: RESPONSE_STATES.PLAN_RESTRICTION,
      statusCode: 426,
      providerId,
      providerName,
      message: apiMessage || `${providerName} plan does not support the requested historical date range (HTTP 426).`,
      details
    });
  }

  if (status === 429) {
    const isQuota = /quota|daily limit|monthly limit|points? limit|exhausted|credit balance/i.test(apiMessage);
    return new ProviderError({
      state: isQuota ? RESPONSE_STATES.PROVIDER_QUOTA_EXCEEDED : RESPONSE_STATES.RATE_LIMITED,
      statusCode: 429,
      providerId,
      providerName,
      message: apiMessage || `${providerName} rate limit reached (HTTP 429).`,
      details
    });
  }

  if (status === 400 || status === 422) {
    const looksLikePlan = /free and starter plan|cannot look back further|within the last 30 days|upgrade your plan/i.test(apiMessage);
    return new ProviderError({
      state: looksLikePlan ? RESPONSE_STATES.PLAN_RESTRICTION : RESPONSE_STATES.INVALID_REQUEST,
      statusCode: status,
      providerId,
      providerName,
      message: apiMessage || `${providerName} rejected the query parameters (HTTP ${status}).`,
      details
    });
  }

  return new ProviderError({
    state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
    statusCode: status || 503,
    providerId,
    providerName,
    message: apiMessage || `${providerName} is temporarily unavailable (HTTP ${status || 'network'}).`,
    details
  });
}
