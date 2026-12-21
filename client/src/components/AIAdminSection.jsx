import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Image as ImageIcon, Loader2, ShieldAlert, Sparkles, X } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';
import { formatDateTime, getTodayIsoInTz, safeExternalUrl } from '../utils/formatters.js';

export default function AIAdminSection({ isAdmin }) {
  const { notify, countries, preferences } = useApp();
  const [aiData, setAiData] = useState(null);
  const [queue, setQueue] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [actionBusyId, setActionBusyId] = useState('');

  const [researchForm, setResearchForm] = useState(() => ({
    country: 'IN',
    state: '',
    city: '',
    date: getTodayIsoInTz('UTC'),
    dateMode: 'published',
    category: 'World',
    keywords: ''
  }));
  const [launching, setLaunching] = useState(false);
  const [lastJobResult, setLastJobResult] = useState(null);
  const [loadError, setLoadError] = useState('');

  const loadAll = useCallback((externalSignal) => {
    const controller = externalSignal ? null : new AbortController();
    const signal = externalSignal || controller.signal;
    setLoadError('');
    Promise.all([
      api.getAIProvidersUsage(signal),
      api.getEditorialQueue('', signal),
      api.getAIResearchJobs(signal)
    ])
      .then(([usageData, queueData, jobsData]) => {
        if (signal?.aborted) return;
        if (usageData) setAiData(usageData);
        setQueue(queueData?.items || []);
        setJobs(jobsData?.jobs || []);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setLoadError(err.message || 'Could not load AI operations.');
      });
    return () => controller?.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  async function toggleSetting(key, nextValue) {
    if (!isAdmin) return;
    setSavingSettings(true);
    try {
      const res = await api.updateAISettings({ [key]: nextValue });
      setAiData((prev) => ({ ...(prev || {}), settings: res.settings }));
      notify(`Updated ${key} to ${String(nextValue)}.`);
    } catch (err) {
      notify(err.message || 'Could not update AI setting.', true);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleLaunchResearch(event) {
    event.preventDefault();
    setLaunching(true);
    setLastJobResult(null);
    try {
      const res = await api.startAIResearch({
        ...researchForm,
        forceAI: true,
        forceRefresh: true
      });
      setLastJobResult(res);
      notify(`AI research job finished with status: ${res?.job?.status || 'done'}`);
      loadAll();
    } catch (err) {
      notify(err.message || 'Could not launch AI research job.', true);
    } finally {
      setLaunching(false);
    }
  }

  async function handleDecision(articleId, decision) {
    setActionBusyId(articleId);
    try {
      if (decision === 'approve') await api.approveAIArticle(articleId, 'Approved via Admin Editorial Queue');
      if (decision === 'reject') await api.rejectAIArticle(articleId, 'Rejected via Admin Editorial Queue');
      if (decision === 'retract') await api.retractAIArticle(articleId, 'Retracted via Admin Editorial Queue');
      if (decision === 'image') await api.generateArticleIllustration(articleId, true);
      notify(`Editorial action "${decision}" applied.`);
      loadAll();
    } catch (err) {
      notify(err.message || `Action ${decision} failed.`, true);
    } finally {
      setActionBusyId('');
    }
  }

  const settings = aiData?.settings;
  const usage = aiData?.usage;
  const providers = aiData?.providers || [];

  return (
    <section style={{ marginTop: 28 }}>
      <div className="section-header" style={{ marginBottom: 16 }}>
        <div>
          <p className="eyebrow"><Sparkles size={13} /> Dual-AI Intelligence Operations</p>
          <h2>AI Research, Controls &amp; Editorial Review Queue</h2>
        </div>
      </div>

      <div className="cards-grid" style={{ marginBottom: 20 }}>
        <div className="panel-card" style={{ padding: 18 }}>
          <span className="eyebrow" style={{ marginBottom: 4 }}>Daily Research Jobs</span>
          <strong style={{ fontSize: 26 }}>
            {usage?.researchJobsToday ?? 0} / {settings?.dailyResearchLimit ?? 100}
          </strong>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            Tokens today: {usage?.totalTokensToday ?? 0} · Est. spend: ${usage?.estimatedSpendTodayUsd ?? 0} / ${settings?.dailySpendLimitUsd ?? 10}
          </div>
        </div>
        <div className="panel-card" style={{ padding: 18 }}>
          <span className="eyebrow" style={{ marginBottom: 4 }}>Daily AI Illustrations</span>
          <strong style={{ fontSize: 26 }}>
            {usage?.imagesGeneratedToday ?? 0} / {settings?.dailyImageLimit ?? 25}
          </strong>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            Image generation: {settings?.aiImageGenerationEnabled ? 'Enabled' : 'Disabled'}
          </div>
        </div>
        <div className="panel-card" style={{ padding: 18 }}>
          <span className="eyebrow" style={{ marginBottom: 4 }}>Editorial Queue</span>
          <strong style={{ fontSize: 26 }}>
            {queue.filter((q) => q.articleId && q.status === 'EDITOR_REVIEW').length} pending
          </strong>
          {loadError && <div style={{ fontSize: 12, color: 'var(--accent-coral)', marginTop: 4 }}>{loadError}</div>}
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            Auto-publish low-risk: <strong>{settings?.autoPublishLowRisk ? 'ON' : 'OFF (Safe Default)'}</strong>
          </div>
        </div>
      </div>

      <div className="two-col-layout" style={{ marginBottom: 24 }}>
        <div className="panel-card">
          <h3><Sparkles size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> AI Providers &amp; Runtime Controls</h3>
          <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
            {providers.map((p) => (
              <div key={p.providerId} style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-alt)', fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 3 }}>
                  <strong>{p.name}</strong>
                  <span className={`status-chip ${p.configured && p.status === 'healthy' ? 'live' : 'off'}`}>
                    {p.configured ? p.status : 'unconfigured'}
                  </span>
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  Model: <code>{p.model}</code> · Requests today: <strong>{p.requestsToday ?? 0}</strong> · Tokens: <strong>{p.usedTokens ?? 0}</strong>
                </div>
                {p.lastErrorMessage && (
                  <div style={{ color: 'var(--accent-coral)', fontSize: 11.5, marginTop: 4 }}>
                    Last error: {p.lastErrorMessage}
                  </div>
                )}
              </div>
            ))}
          </div>

          {isAdmin && settings && (
            <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>AI Web Research Enabled (kill-switch)</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.aiResearchEnabled)}
                  disabled={savingSettings}
                  onChange={(e) => toggleSetting('aiResearchEnabled', e.target.checked)}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>Auto-Publish Verified Low-Risk Stories (defaults OFF)</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.autoPublishLowRisk)}
                  disabled={savingSettings}
                  onChange={(e) => toggleSetting('autoPublishLowRisk', e.target.checked)}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>Require Human Review (overrides auto-publish)</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.requireHumanReview)}
                  disabled={savingSettings}
                  onChange={(e) => toggleSetting('requireHumanReview', e.target.checked)}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>AI Editorial Illustration Generation Enabled</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.aiImageGenerationEnabled)}
                  disabled={savingSettings}
                  onChange={(e) => toggleSetting('aiImageGenerationEnabled', e.target.checked)}
                />
              </label>
            </div>
          )}
        </div>

        <div className="panel-card">
          <h3>Trigger Verified Dual-AI Research Job</h3>
          <form onSubmit={handleLaunchResearch}>
            <div className="two-col-layout" style={{ gap: 10 }}>
              <div className="field-group">
                <label htmlFor="ai-country">Country</label>
                <select id="ai-country" className="input-control" value={researchForm.country} onChange={(e) => setResearchForm({ ...researchForm, country: e.target.value })}>
                  {countries.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="ai-mode">Date Mode</label>
                <select id="ai-mode" className="input-control" value={researchForm.dateMode} onChange={(e) => setResearchForm({ ...researchForm, dateMode: e.target.value })}>
                  <option value="event">Events &amp; Incidents</option>
                  <option value="published">Published News</option>
                </select>
              </div>
            </div>
            <div className="two-col-layout" style={{ gap: 10 }}>
              <div className="field-group">
                <label htmlFor="ai-state">State / Province</label>
                <input id="ai-state" className="input-control" value={researchForm.state} onChange={(e) => setResearchForm({ ...researchForm, state: e.target.value })} />
              </div>
              <div className="field-group">
                <label htmlFor="ai-city">City / Locality</label>
                <input id="ai-city" className="input-control" value={researchForm.city} onChange={(e) => setResearchForm({ ...researchForm, city: e.target.value })} />
              </div>
            </div>
            <div className="two-col-layout" style={{ gap: 10 }}>
              <div className="field-group">
                <label htmlFor="ai-date">Target Date</label>
                <input id="ai-date" type="date" className="input-control" value={researchForm.date} onChange={(e) => setResearchForm({ ...researchForm, date: e.target.value })} />
              </div>
              <div className="field-group">
                <label htmlFor="ai-kw">Topic / Incident Keywords</label>
                <input id="ai-kw" className="input-control" value={researchForm.keywords} onChange={(e) => setResearchForm({ ...researchForm, keywords: e.target.value })} />
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={launching}>
              {launching ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
              {launching ? 'Running Dual-AI Pipeline…' : 'Start Research Job'}
            </button>
          </form>

          {lastJobResult && (
            <div className="mode-notice" style={{ marginTop: 12, display: 'block', fontSize: 12 }}>
              <strong>Job {lastJobResult.job?.jobId}:</strong> {lastJobResult.job?.status}
              {lastJobResult.job?.errorSummary ? ` — ${lastJobResult.job.errorSummary}` : ''}
            </div>
          )}

          {jobs.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <strong style={{ fontSize: 12.5, display: 'block', marginBottom: 6 }}>Recent Research Jobs ({jobs.length})</strong>
              <div style={{ display: 'grid', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                {jobs.slice(0, 8).map((j) => (
                  <div key={j.jobId} style={{ padding: '7px 10px', borderRadius: 8, background: 'var(--bg-surface-alt)', fontSize: 11.5, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span><strong>{j.query?.countryCode}</strong> {j.query?.date || 'live'} {j.query?.keywords ? `· ${j.query.keywords}` : ''}</span>
                    <code>{j.status}</code>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="panel-card">
        <h3><ShieldAlert size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Editorial Review Queue ({queue.length})</h3>
        {queue.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
            No AI-assisted drafts waiting for editorial review.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {queue.map((item) => {
              const art = item.articleId;
              if (!art) return null;
              const busy = actionBusyId === art._id;
              return (
                <div key={item._id} style={{ padding: 14, borderRadius: 10, background: 'var(--bg-surface-alt)', display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <strong>{art.title}</strong>
                    <span className={`status-chip ${item.status === 'APPROVED' ? 'live' : 'off'}`}>
                      {item.status} · RISK: {String(item.riskLevel || 'high').toUpperCase()}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    {art.excerpt}
                  </div>
                  {item.sensitivityFlags?.length > 0 && (
                    <div style={{ fontSize: 11.5, color: 'var(--accent-coral)' }}>
                      Sensitivity flags: {item.sensitivityFlags.join(', ')}
                    </div>
                  )}
                  {item.autoPublishBlockedReasons?.length > 0 && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Held for review: {item.autoPublishBlockedReasons.join(' · ')}
                    </div>
                  )}
                  {art.sourceUrls?.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11.5 }}>
                      {art.sourceUrls.slice(0, 4).map((url) => {
                        const safe = safeExternalUrl(url);
                        if (!safe) return null;
                        return (
                          <a key={url} href={safe} target="_blank" rel="noopener noreferrer" className="read-link">
                            Source <ExternalLink size={10} />
                          </a>
                        );
                      })}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => handleDecision(art._id, 'approve')}>
                      <Check size={13} /> Approve &amp; Publish
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => handleDecision(art._id, 'image')}>
                      <ImageIcon size={13} /> Generate Neutral Illustration
                    </button>
                    {item.status === 'APPROVED' && (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => handleDecision(art._id, 'retract')}>
                        Retract
                      </button>
                    )}
                    <button type="button" className="btn btn-accent btn-sm" disabled={busy} onClick={() => handleDecision(art._id, 'reject')}>
                      <X size={13} /> Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {aiData?.recentLogs?.length > 0 && (
        <div className="panel-card" style={{ marginTop: 20 }}>
          <h3>Publication &amp; Editorial Audit Log ({aiData.recentLogs.length})</h3>
          <div style={{ display: 'grid', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
            {aiData.recentLogs.map((log) => (
              <div key={log._id} style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--bg-surface-alt)', fontSize: 12, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span>
                  <strong>{log.action}</strong> · {log.previousStatus || '—'} → {log.nextStatus || '—'} · <code>{log.actor}</code>
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {log.timestamp ? formatDateTime(log.timestamp, preferences.timezone) : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
