async function request(path, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });

  if (response.status === 204) return null;

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const err = new Error(payload?.message || `Request failed (${response.status})`);
    err.status = response.status;
    err.code = payload?.code;
    err.data = payload;
    throw err;
  }
  return payload;
}

export const api = {
  getArticles(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    });
    return request(`/api/articles?${search.toString()}`, { signal });
  },
  getTrending(signal) {
    return request('/api/articles/trending', { signal });
  },
  getArticle(slug, signal) {
    return request(`/api/articles/${encodeURIComponent(slug)}`, { signal });
  },
  getCountries(signal) {
    return request('/api/news/countries', { signal });
  },
  getPriorityCountries(signal) {
    return request('/api/news/priority-countries', { signal });
  },
  getPriorityFeed(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    });
    const qs = search.toString();
    return request(`/api/news/priority-feed${qs ? `?${qs}` : ''}`, { signal });
  },
  exploreNews(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    });
    return request(`/api/news/explore?${search.toString()}`, { signal });
  },
  getNewsByDate(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    });
    return request(`/api/news/by-date?${search.toString()}`, { signal });
  },
  getDateAvailability(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    });
    return request(`/api/news/date-availability?${search.toString()}`, { signal });
  },
  refreshHistoricalDate(body) {
    return request('/api/news/archive/refresh', { method: 'POST', body: JSON.stringify(body) });
  },
  // Auth, 7-step OTP registration, password recovery & identity
  getCallingCodes(signal) {
    return request('/api/auth/calling-codes', { signal });
  },
  uploadRegisterAvatar(formData) {
    return request('/api/auth/register/avatar', { method: 'POST', body: formData });
  },
  requestRegisterOtp(body) {
    return request('/api/auth/register/request-otp', { method: 'POST', body: JSON.stringify(body) });
  },
  resendRegisterOtp(body) {
    return request('/api/auth/register/resend-otp', { method: 'POST', body: JSON.stringify(body) });
  },
  verifyRegisterOtp(body) {
    return request('/api/auth/register/verify-otp', { method: 'POST', body: JSON.stringify(body) });
  },
  completeRegistration(body) {
    return request('/api/auth/register/complete', { method: 'POST', body: JSON.stringify(body) });
  },
  requestForgotPasswordOtp(body) {
    return request('/api/auth/forgot-password/request-otp', { method: 'POST', body: JSON.stringify(body) });
  },
  verifyForgotPasswordOtp(body) {
    return request('/api/auth/forgot-password/verify-otp', { method: 'POST', body: JSON.stringify(body) });
  },
  resetPassword(body) {
    return request('/api/auth/forgot-password/reset', { method: 'POST', body: JSON.stringify(body) });
  },
  me() {
    return request('/api/auth/me');
  },
  login(body) {
    return request('/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
  },
  logout() {
    return request('/api/auth/logout', { method: 'POST' });
  },
  getBookmarks() {
    return request('/api/users/bookmarks');
  },
  toggleBookmark(idOrSlug) {
    return request(`/api/users/bookmarks/${encodeURIComponent(idOrSlug)}`, { method: 'POST' });
  },
  updateProfile(body) {
    return request('/api/users/profile', { method: 'PATCH', body: JSON.stringify(body) });
  },
  updateAvatar(formData) {
    return request('/api/users/avatar', { method: 'POST', body: formData });
  },
  changePassword(body) {
    return request('/api/users/password', { method: 'PATCH', body: JSON.stringify(body) });
  },
  updatePreferences(body) {
    return request('/api/users/preferences', { method: 'PATCH', body: JSON.stringify(body) });
  },
  submitContact(body) {
    return request('/api/contact', { method: 'POST', body: JSON.stringify(body) });
  },
  getNewsletterStatus(signal) {
    return request('/api/newsletter/status', { signal });
  },
  subscribeNewsletter(email) {
    const body = email ? { email } : {};
    return request('/api/newsletter', { method: 'POST', body: JSON.stringify(body) });
  },
  unsubscribeNewsletter() {
    return request('/api/newsletter/unsubscribe', { method: 'POST' });
  },
  getSyncStatus(signal) {
    return request('/api/news/sync-status', { signal });
  },
  getProvidersStatus(signal) {
    return request('/api/providers/status', { signal });
  },
  getProvidersHealth(signal) {
    return request('/api/providers/health', { signal });
  },
  getProvidersUsage(signal) {
    return request('/api/providers/usage', { signal });
  },
  getCoverage(signal) {
    return request('/api/coverage', { signal });
  },
  getEvents(params = {}, signal) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
    });
    return request(`/api/events?${search.toString()}`, { signal });
  },
  getCountryFlights(country = 'ALL', limit = 4, signal) {
    return request(`/api/aviation/flights?country=${encodeURIComponent(country)}&limit=${limit}`, { signal });
  },
  getSources(signal) {
    return request('/api/news/sources', { signal });
  },
  refreshNews() {
    return request('/api/news/refresh', { method: 'POST' });
  },
  getAdminDashboard(signal) {
    return request('/api/admin/dashboard', { signal });
  },
  runAdminBackfill(body) {
    return request('/api/admin/backfill', { method: 'POST', body: JSON.stringify(body) });
  },
  // AI Research, Verification, Article, Image & Editorial Queue APIs
  getAIProvidersStatus(signal) {
    return request('/api/ai/providers/status', { signal });
  },
  getAIProvidersUsage(signal) {
    return request('/api/ai/providers/usage', { signal });
  },
  updateAISettings(body) {
    return request('/api/ai/settings', { method: 'PATCH', body: JSON.stringify(body) });
  },
  startAIResearch(body) {
    return request('/api/ai-research/start', { method: 'POST', body: JSON.stringify(body) });
  },
  getAIResearchJobs(signal) {
    return request('/api/ai-research/jobs', { signal });
  },
  getAIResearchJob(jobId, signal) {
    return request(`/api/ai-research/${encodeURIComponent(jobId)}`, { signal });
  },
  getAIResearchSources(jobId, signal) {
    return request(`/api/ai-research/${encodeURIComponent(jobId)}/sources`, { signal });
  },
  getAIResearchVerification(jobId, signal) {
    return request(`/api/ai-research/${encodeURIComponent(jobId)}/verification`, { signal });
  },
  getArticleVerification(articleId, signal) {
    return request(`/api/ai-verification/${encodeURIComponent(articleId)}`, { signal });
  },
  getEditorialPending(signal) {
    return request('/api/editorial/pending', { signal });
  },
  getEditorialQueue(status = '', signal) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/editorial/queue${qs}`, { signal });
  },
  approveAIArticle(articleId, notes = '') {
    return request(`/api/ai-articles/${encodeURIComponent(articleId)}/approve`, { method: 'POST', body: JSON.stringify({ notes }) });
  },
  rejectAIArticle(articleId, notes = '') {
    return request(`/api/ai-articles/${encodeURIComponent(articleId)}/reject`, { method: 'POST', body: JSON.stringify({ notes }) });
  },
  retractAIArticle(articleId, notes = '') {
    return request(`/api/ai-articles/${encodeURIComponent(articleId)}/retract`, { method: 'POST', body: JSON.stringify({ notes }) });
  },
  generateArticleIllustration(articleId, forceAIIllustration = false) {
    return request('/api/ai-images/generate', { method: 'POST', body: JSON.stringify({ articleId, forceAIIllustration }) });
  }
};
