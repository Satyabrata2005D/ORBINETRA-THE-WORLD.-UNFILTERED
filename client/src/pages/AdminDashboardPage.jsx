import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Database, Lock, Play, Radio, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.js';
import { categories } from '../data.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { formatDateTime, getTodayIsoInTz, shiftIsoDate } from '../utils/formatters.js';
import PageTransition from '../components/PageTransition.jsx';
import AIAdminSection from '../components/AIAdminSection.jsx';
import { ErrorBanner, LoadingGrid } from '../components/StateViews.jsx';

export default function AdminDashboardPage() {
  useDocumentTitle('Admin Coverage & Backfill Dashboard', 'Internal administrator telemetry, provider quota tracking, and chunked historical backfills.', { robots: 'noindex, nofollow' });
  const { user, authReady, setAuthModal, countries, preferences, notify } = useApp();

  const today = getTodayIsoInTz(preferences.timezone);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [backfillForm, setBackfillForm] = useState({
    country: 'IN',
    from: shiftIsoDate(today, -3),
    to: today,
    dateMode: 'published',
    category: 'All',
    language: 'en',
    source: '',
    query: '',
    chunkDays: 3
  });
  const [runningBackfill, setRunningBackfill] = useState(false);
  const [backfillResult, setBackfillResult] = useState(null);

  const loadDashboard = useCallback(() => {
    if (!user || user.role !== 'admin') {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.getAdminDashboard(controller.signal)
      .then((data) => setDashboard(data))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message || 'Could not load admin dashboard.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [user]);

  useEffect(() => loadDashboard(), [loadDashboard]);

  async function handleRunBackfill(event) {
    event.preventDefault();
    const spanDays = Math.floor((Date.parse(`${backfillForm.to}T00:00:00Z`) - Date.parse(`${backfillForm.from}T00:00:00Z`)) / 86400000) + 1;
    if (Number.isNaN(spanDays) || spanDays < 1) {
      notify('Start date cannot be after end date.', true);
      return;
    }
    if (spanDays > 31) {
      notify('Backfill requests are capped at 31 days per job.', true);
      return;
    }
    setRunningBackfill(true);
    setBackfillResult(null);
    try {
      const res = await api.runAdminBackfill(backfillForm);
      setBackfillResult(res);
      notify(`Backfill finished: +${res?.job?.insertedCount || 0} new articles (${res?.job?.skippedDuplicates || 0} deduplicated).`);
      loadDashboard();
    } catch (err) {
      notify(err.message || 'Backfill request failed.', true);
    } finally {
      setRunningBackfill(false);
    }
  }

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><ShieldCheck size={13} /> Internal Operations Console</p>
          <h1>Coverage, Quotas &amp; Historical Backfill</h1>
          <p>
            Protected administrator console displaying verified provider health, MongoDB collection counts, API quota usage, historical dates with indexed results, and bounded backfill controls.
          </p>
        </div>

        {!authReady ? (
          <LoadingGrid count={3} />
        ) : !user ? (
          <div className="panel-card" style={{ maxWidth: 560 }}>
            <Lock size={24} color="var(--accent-coral)" style={{ marginBottom: 10 }} />
            <h3>Administrator sign-in required</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
              Sign in with an administrator account (<code>role: &quot;admin&quot;</code>) to view internal backfill controls and quota telemetry.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setAuthModal('login')}>
              Sign in
            </button>
          </div>
        ) : user.role !== 'admin' ? (
          <div className="panel-card" style={{ maxWidth: 620 }}>
            <Lock size={24} color="var(--accent-coral)" style={{ marginBottom: 10 }} />
            <h3>Restricted to Administrator Role</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
              Your account is signed in as <strong>{user.role}</strong>. Administrative backfill and quota endpoints enforce <code>allowRoles(&apos;admin&apos;)</code> on the server. Public source transparency telemetry remains visible on the <Link to="/about" style={{ color: 'var(--accent-coral)' }}>About &amp; Sources</Link> page.
            </p>
          </div>
        ) : loading ? (
          <LoadingGrid count={4} />
        ) : error ? (
          <ErrorBanner message={error} onRetry={loadDashboard} />
        ) : dashboard && (
          <>
            <div className="cards-grid" style={{ marginBottom: 24 }}>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Articles Indexed</span>
                <strong style={{ fontSize: 28 }}>{dashboard.totals?.articles ?? 0}</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {dashboard.totals?.countriesCovered ?? 0} countries · Languages: {(dashboard.totals?.languages || []).join(', ') || 'en'}
                </div>
              </div>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Events &amp; Sources</span>
                <strong style={{ fontSize: 28 }}>{dashboard.totals?.events ?? 0} events</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {dashboard.totals?.sources ?? 0} active sources · {dashboard.totals?.duplicatesPrevented ?? 0} duplicates prevented
                </div>
              </div>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Sync &amp; Failures</span>
                <strong style={{ fontSize: 28 }}>{dashboard.totals?.syncJobsCount ?? 0} jobs</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {dashboard.totals?.failedProviderRequests ?? 0} failed provider requests · Archive: {dashboard.historicalArchiveConnected ? 'Connected' : 'Disconnected'}
                </div>
              </div>
            </div>

            <div className="two-col-layout" style={{ marginBottom: 28 }}>
              <div className="panel-card">
                <h3><Play size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Bounded Chunked Historical Backfill</h3>
                <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 14 }}>
                  Executes safe chunked ingestion (capped at 31 days per job) across connected providers for a selected country, date range, category, language, or source keyword.
                </p>
                <form onSubmit={handleRunBackfill}>
                  <div className="two-col-layout" style={{ gap: 12 }}>
                    <div className="field-group">
                      <label htmlFor="bf-country">Country</label>
                      <select
                        id="bf-country"
                        className="input-control"
                        value={backfillForm.country}
                        onChange={(e) => setBackfillForm({ ...backfillForm, country: e.target.value })}
                      >
                        <option value="ALL">All Countries</option>
                        {countries.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="bf-mode">Date Mode</label>
                      <select
                        id="bf-mode"
                        className="input-control"
                        value={backfillForm.dateMode}
                        onChange={(e) => setBackfillForm({ ...backfillForm, dateMode: e.target.value })}
                      >
                        <option value="published">Published News</option>
                        <option value="event">Events &amp; Incidents</option>
                      </select>
                    </div>
                  </div>
                  <div className="two-col-layout" style={{ gap: 12 }}>
                    <div className="field-group">
                      <label htmlFor="bf-from">From Date</label>
                      <input
                        id="bf-from"
                        type="date"
                        max={backfillForm.to || today}
                        className="input-control"
                        required
                        value={backfillForm.from}
                        onChange={(e) => setBackfillForm({ ...backfillForm, from: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="bf-to">To Date</label>
                      <input
                        id="bf-to"
                        type="date"
                        min={backfillForm.from || undefined}
                        max={today}
                        className="input-control"
                        required
                        value={backfillForm.to}
                        onChange={(e) => setBackfillForm({ ...backfillForm, to: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="two-col-layout" style={{ gap: 12 }}>
                    <div className="field-group">
                      <label htmlFor="bf-cat">Category</label>
                      <select
                        id="bf-cat"
                        className="input-control"
                        value={backfillForm.category}
                        onChange={(e) => setBackfillForm({ ...backfillForm, category: e.target.value })}
                      >
                        {categories.map((c) => <option key={c} value={c}>{c === 'All' ? 'All Coverage' : c}</option>)}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="bf-chunk">Chunk Days (1–7)</label>
                      <input
                        id="bf-chunk"
                        type="number"
                        min={1}
                        max={7}
                        className="input-control"
                        value={backfillForm.chunkDays}
                        onChange={(e) => setBackfillForm({ ...backfillForm, chunkDays: Number(e.target.value) || 3 })}
                      />
                    </div>
                  </div>
                  <div className="two-col-layout" style={{ gap: 12 }}>
                    <div className="field-group">
                      <label htmlFor="bf-lang">Language</label>
                      <input
                        id="bf-lang"
                        className="input-control"
                        value={backfillForm.language}
                        onChange={(e) => setBackfillForm({ ...backfillForm, language: e.target.value })}
                        placeholder="en"
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="bf-source">Source / Publisher Filter</label>
                      <input
                        id="bf-source"
                        className="input-control"
                        value={backfillForm.source}
                        onChange={(e) => setBackfillForm({ ...backfillForm, source: e.target.value })}
                        placeholder="Optional publisher or domain"
                      />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={runningBackfill}>
                    <Database size={15} /> {runningBackfill ? 'Running Chunked Backfill…' : 'Run Historical Backfill'}
                  </button>
                </form>

                {backfillResult && (
                  <div className="mode-notice" style={{ marginTop: 14, display: 'block' }}>
                    <strong>Job Status: {backfillResult.job?.status}</strong> · +{backfillResult.job?.insertedCount || 0} inserted ({backfillResult.chunks?.length || 0} chunk(s))
                  </div>
                )}
              </div>

              <div className="panel-card">
                <h3><Radio size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Provider Quotas &amp; Historical Dates</h3>
                <div style={{ display: 'grid', gap: 10, marginBottom: 18, maxHeight: 480, overflowY: 'auto' }}>
                  {(dashboard.providers || []).map((p) => (
                    <div key={p.providerId} style={{ padding: 12, borderRadius: 10, background: 'var(--bg-surface-alt)', fontSize: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                        <strong>{p.name}</strong>
                        <span className={`status-chip ${p.configured && p.status === 'healthy' ? 'live' : 'off'}`}>
                          {p.configured ? (p.statusState || p.status) : 'NOT_CONFIGURED'}
                        </span>
                      </div>
                      <div style={{ display: 'grid', gap: 3, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        <div>
                          Auth: <strong>{p.authenticationStatus || (p.configured ? 'CONFIGURED_UNVERIFIED' : 'NOT_CONFIGURED')}</strong>
                          {' · '}Rate Limit: <strong>{p.rateLimitStatus || 'OK'}</strong>
                          {p.lastHttpStatus ? <> · HTTP: <strong>{p.lastHttpStatus}</strong></> : null}
                          {p.circuitState === 'open' && p.cooldownUntil ? <> · Cooldown until {new Date(p.cooldownUntil).toLocaleTimeString()}</> : null}
                        </div>
                        <div>
                          Requests today: <strong>{p.requestsToday ?? 0}</strong>{p.dailyLimit > 0 ? ` / ${p.dailyLimit}` : ''}
                          {typeof p.quotaRemaining === 'number' ? <> · Quota left: <strong>{p.quotaRemaining}</strong></> : null}
                          {' · '}Synced: <strong>{p.totalSynced ?? 0}</strong>
                          {typeof p.availableTokens === 'number' ? <> · Tokens left: <strong>{p.availableTokens}</strong></> : null}
                        </div>
                        <div>
                          Last success: <strong>{p.lastSuccessAt ? formatDateTime(p.lastSuccessAt, preferences.timezone) : 'Never'}</strong>
                          {p.lastSuccessfulCountry ? <> · Last tested country: <strong>{p.lastSuccessfulCountry}</strong></> : null}
                        </div>
                        {p.capabilities && (
                          <div>
                            Capabilities: country=<code>{String(p.capabilities.countryFilter || 'n/a')}</code>, category=<code>{String(p.capabilities.categoryFilter ?? 'n/a')}</code>, date=<code>{String(p.capabilities.dateFilter ?? 'n/a')}</code>
                          </div>
                        )}
                        {p.lastErrorMessage && (
                          <div style={{ color: 'var(--accent-coral)', marginTop: 2 }}>
                            Last error: {p.lastErrorMessage}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {dashboard.historicalDates?.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <Calendar size={14} /> Recent Indexed Dates ({dashboard.historicalDates.length})
                    </strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {dashboard.historicalDates.slice(0, 18).map((d) => (
                        <span key={d.date} className="topic-chip">
                          {d.date} · {d.count}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="two-col-layout" style={{ marginBottom: 24 }}>
              <div className="panel-card">
                <h3>Coverage Gaps &amp; Transparent Limitations</h3>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                  {(dashboard.limitations || []).map((item, idx) => <li key={idx}>{item}</li>)}
                </ul>
              </div>
              <div className="panel-card">
                <h3>Failed Synchronization Logs</h3>
                {(() => {
                  const errJobs = (dashboard.syncStatus?.recentJobs || []).filter((j) => (j.providerErrors || []).length > 0);
                  if (errJobs.length === 0) {
                    return <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>No failed synchronization entries in recent jobs.</p>;
                  }
                  return (
                    <div style={{ display: 'grid', gap: 8, maxHeight: 220, overflowY: 'auto' }}>
                      {errJobs.map((j) => (
                        <div key={j._id} style={{ padding: 10, borderRadius: 8, background: 'var(--bg-surface-alt)', fontSize: 12 }}>
                          <strong>{j.trigger}</strong> · <code>{j.status}</code> · {j.startedAt ? formatDateTime(j.startedAt, preferences.timezone) : ''}
                          <div style={{ color: 'var(--accent-coral)', marginTop: 4 }}>
                            {j.providerErrors.slice(0, 3).map((e) => `${e.provider}: ${e.message}`).join(' | ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            <AIAdminSection isAdmin={user?.role === 'admin'} />
          </>
        )}
      </div>
    </PageTransition>
  );
}
