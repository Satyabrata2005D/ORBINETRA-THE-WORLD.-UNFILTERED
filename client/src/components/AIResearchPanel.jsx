import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Loader2, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';
import { safeExternalUrl } from '../utils/formatters.js';

const STAGE_ORDER = [
  { key: 'news_provider_search', label: 'News provider search' },
  { key: 'openai_research', label: 'OpenAI web research' },
  { key: 'gemini_research', label: 'Gemini web research' },
  { key: 'source_verification', label: 'Source verification' },
  { key: 'article_generation', label: 'Article preparation' },
  { key: 'image_generation', label: 'Visual preparation' },
  { key: 'editorial_publication', label: 'Editorial review / publication' }
];

function StageIcon({ status }) {
  if (status === 'completed') return <CheckCircle2 size={15} color="#10b981" />;
  if (status === 'running') return <Loader2 size={15} className="spin" color="#0ea5e9" />;
  if (status === 'failed' || status === 'blocked') return <XCircle size={15} color="#e06a2b" />;
  if (status === 'partial') return <AlertCircle size={15} color="#f59e0b" />;
  return <Clock size={15} color="var(--text-muted)" />;
}

export default function AIResearchPanel({
  country,
  date,
  from,
  to,
  dateMode,
  category,
  query,
  onArticlePublished
}) {
  const { user, setAuthModal, notify } = useApp();
  const [aiStatus, setAiStatus] = useState(null);
  const [running, setRunning] = useState(false);
  const [job, setJob] = useState(null);
  const [sources, setSources] = useState([]);
  const [verification, setVerification] = useState(null);
  const [error, setError] = useState('');

  const canLaunch = user && ['admin', 'editor'].includes(user.role);

  useEffect(() => {
    const controller = new AbortController();
    api.getAIProvidersStatus(controller.signal)
      .then((data) => setAiStatus(data))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!running || typeof window === 'undefined' || typeof window.EventSource !== 'function') return undefined;
    const base = import.meta.env.VITE_API_URL || '';
    const es = new window.EventSource(`${base}/api/news/stream`, { withCredentials: true });
    const onProgress = (event) => {
      try {
        const data = JSON.parse(event.data);
        setJob((prev) => (prev && prev.jobId && prev.jobId === data.jobId ? { ...prev, ...data } : prev));
      } catch {
        // Ignore malformed SSE payload
      }
    };
    es.addEventListener('ai_research', onProgress);
    return () => {
      es.removeEventListener('ai_research', onProgress);
      es.close();
    };
  }, [running]);

  async function handleStartResearch() {
    setRunning(true);
    setError('');
    setSources([]);
    setVerification(null);

    try {
      const res = await api.startAIResearch({
        country,
        date: date || undefined,
        from: from || undefined,
        to: to || undefined,
        dateMode,
        category,
        keywords: query || undefined,
        forceAI: true
      });
      if (res?.job) {
        setJob(res.job);
        if (res.job.jobId) {
          const [srcData, verifData] = await Promise.all([
            api.getAIResearchSources(res.job.jobId).catch(() => ({ sources: [] })),
            api.getAIResearchVerification(res.job.jobId).catch(() => ({ verification: null }))
          ]);
          setSources(srcData?.sources || []);
          setVerification(res.verification || verifData?.verification || null);
        }
      }
      if (res?.article?.editorialStatus === 'PUBLISHED') {
        notify('Verified low-risk story published to ORBINETRA.');
        onArticlePublished?.(res.article);
      } else if (res?.article?.editorialStatus === 'EDITOR_REVIEW') {
        notify('Article draft prepared and routed to Editorial Review.');
      } else if (res?.blocked) {
        setError(res.message || 'AI research blocked by budget or kill-switch.');
      }
    } catch (err) {
      setError(err.message || 'AI research request failed.');
    } finally {
      setRunning(false);
    }
  }

  const openaiProv = aiStatus?.providers?.find((p) => p.providerId === 'openai_research');
  const geminiProv = aiStatus?.providers?.find((p) => p.providerId === 'gemini_research');
  const displayStages = job?.stages?.length ? job.stages : STAGE_ORDER.map((s) => ({ ...s, status: running ? 'running' : 'pending', detail: '' }));

  return (
    <section className="panel-card" style={{ marginTop: 20, padding: 20 }} aria-label="AI-assisted web research and source verification">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
        <div>
          <p className="eyebrow" style={{ marginBottom: 4 }}>
            <Sparkles size={13} /> Dual-AI Independent Research Fallback
          </p>
          <h3 style={{ margin: 0, fontSize: 19 }}>
            {running ? 'Expanding research across additional sources...' : 'Investigate with OpenAI & Gemini Web Search'}
          </h3>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className={`status-chip ${openaiProv?.configured && openaiProv?.status === 'healthy' ? 'live' : 'off'}`}>
            OpenAI: {openaiProv?.configured ? openaiProv.status : 'unconfigured'}
          </span>
          <span className={`status-chip ${geminiProv?.configured && geminiProv?.status === 'healthy' ? 'live' : 'off'}`}>
            Gemini: {geminiProv?.configured ? geminiProv.status : 'unconfigured'}
          </span>
        </div>
      </div>

      <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 14 }}>
        When connected news providers lack historical coverage or return incomplete results, editors and administrators can trigger independent web research through OpenAI Responses API (<code>web_search</code>) and Google Gemini (<code>google_search</code> grounding). Every claim must pass source verification before drafting or publication — ORBINETRA never invents missing events.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 16 }}>
        {canLaunch ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={handleStartResearch} disabled={running}>
            {running ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
            {running ? 'Researching sources...' : 'Launch Dual-AI Deep Research'}
          </button>
        ) : !user ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuthModal('login')}>
            Sign in as Editor / Admin to launch AI research
          </button>
        ) : (
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            Live AI research jobs are restricted to Editor and Administrator accounts to protect API quotas.
          </span>
        )}
        {aiStatus?.settings && (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Auto-publish low-risk: <strong>{aiStatus.settings.autoPublishLowRisk ? 'ON' : 'OFF (human review required)'}</strong>
          </span>
        )}
      </div>

      {error && (
        <div className="mode-notice" style={{ marginBottom: 14, borderColor: 'var(--accent-coral)' }}>
          <AlertCircle size={15} color="var(--accent-coral)" />
          <span>{error}</span>
        </div>
      )}

      {(running || job) && (
        <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
          {displayStages.map((stage) => (
            <div
              key={stage.key}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'var(--bg-surface-alt)',
                fontSize: 12.5
              }}
            >
              <div style={{ marginTop: 2 }}><StageIcon status={stage.status} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{stage.label}</strong>
                  <code style={{ fontSize: 11 }}>{String(stage.status || 'pending').toUpperCase()}</code>
                </div>
                {stage.detail && (
                  <div style={{ color: 'var(--text-secondary)', marginTop: 2, wordBreak: 'break-word' }}>
                    {stage.detail}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {verification && (
        <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border-subtle)', marginBottom: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <ShieldCheck size={16} color={verification.verdict === 'VERIFIED' ? '#10b981' : '#e06a2b'} />
            <strong>Verification Verdict: {verification.verdict}</strong>
            <span className="status-chip off">{verification.evidenceClassification}</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {verification.uniqueIndependentSources} independent source(s) · Tier A: {verification.tierCounts?.A || 0}, B: {verification.tierCounts?.B || 0}, C: {verification.tierCounts?.C || 0}
            </span>
          </div>
          {verification.contradictions?.length > 0 && (
            <div style={{ fontSize: 12.5, color: 'var(--accent-coral)', marginBottom: 6 }}>
              <strong>Conflicts flagged:</strong> {verification.contradictions.join(' | ')}
            </div>
          )}
          {verification.autoPublishBlockedReasons?.length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              <strong>Review notes:</strong> {verification.autoPublishBlockedReasons.join(' · ')}
            </div>
          )}
        </div>
      )}

      {sources.length > 0 && (
        <div>
          <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
            Collected Source References ({sources.length})
          </strong>
          <div style={{ display: 'grid', gap: 8 }}>
            {sources.slice(0, 10).map((src) => {
              const safeUrl = safeExternalUrl(src.sourceUrl);
              return (
                <div key={`${src.researchProvider}-${src.canonicalUrl}`} style={{ padding: 10, borderRadius: 8, background: 'var(--bg-surface-alt)', fontSize: 12.5 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                    <span className={`status-chip ${src.qualityTier === 'A' || src.qualityTier === 'B' ? 'live' : 'off'}`}>
                      TIER {src.qualityTier}
                    </span>
                    <strong>{src.publisherName}</strong>
                    <span style={{ color: 'var(--text-muted)' }}>via {src.researchProvider}</span>
                    {src.publishedDateText && <span>· Pub: {src.publishedDateText}</span>}
                  </div>
                  {safeUrl ? (
                    <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="read-link" style={{ fontSize: 12.5 }}>
                      {src.title} <ExternalLink size={11} />
                    </a>
                  ) : (
                    <span style={{ fontSize: 12.5 }}>{src.title}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
