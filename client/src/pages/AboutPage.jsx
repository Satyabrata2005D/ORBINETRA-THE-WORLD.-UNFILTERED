import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, ExternalLink, Globe2, Radio, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../services/api.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { safeExternalUrl } from '../utils/formatters.js';
import PageTransition from '../components/PageTransition.jsx';

export default function AboutPage() {
  useDocumentTitle('About & Sources', 'Editorial standards, connected news providers, official publisher sources, and MERN architecture.');
  const [providers, setProviders] = useState([]);
  const [sources, setSources] = useState([]);
  const [coverage, setCoverage] = useState(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      api.getProvidersStatus(controller.signal),
      api.getSources(controller.signal),
      api.getCoverage(controller.signal)
    ])
      .then(([pData, sData, covData]) => {
        setProviders(pData?.providers || []);
        setSources(sData?.sources || []);
        if (covData) setCoverage(covData);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setLoadError(err.message || 'Could not load source directory telemetry.');
      });
    return () => controller.abort();
  }, []);

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow">About &amp; Source Directory · ORBINETRA</p>
          <h1>THE WORLD. UNFILTERED.</h1>
          <p>
            ORBINETRA is a Global Live News, Historical News and World Events Intelligence Platform. It aggregates real publisher feeds and authorized news APIs into MongoDB, preserving original headlines, summaries, publication timestamps, and publisher URLs.
          </p>
        </div>

        <div className="cards-grid" style={{ marginBottom: 32 }}>
          <div className="panel-card">
            <Globe2 size={24} color="var(--emerald-bright)" style={{ marginBottom: 12 }} />
            <h3>Geographic Classification</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.65 }}>
              Distinguishes publisher jurisdiction from geographic topic and incident location (city, state, country) across 240+ ISO 3166-1 territories.
            </p>
          </div>

          <div className="panel-card">
            <ShieldCheck size={24} color="var(--accent-coral)" style={{ marginBottom: 12 }} />
            <h3>Attribution Policy</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.65 }}>
              Source authenticity guarantees that records originate from listed publishers. ORBINETRA never scrapes paywalled text or labels external reporting as independently fact-checked.
            </p>
          </div>

          <div className="panel-card">
            <Database size={24} color="var(--emerald-bright)" style={{ marginBottom: 12 }} />
            <h3>Scheduled Ingestion</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.65 }}>
              Adapter-based pipeline with multi-key duplicate detection (`articleId`, canonical URL, headline + publisher), rate-limit cooldowns, and background sync jobs.
            </p>
          </div>
        </div>

        {coverage && (
          <section className="page-section" style={{ paddingTop: 0 }}>
            <div className="section-header">
              <div>
                <p className="eyebrow"><Database size={13} /> Live Coverage &amp; Transparency Telemetry</p>
                <h2>Indexed Platform Coverage</h2>
              </div>
              <span className={`status-chip ${coverage.historicalArchiveConnected ? 'live' : 'off'}`}>
                {coverage.historicalArchiveConnected ? '10-YEAR ARCHIVE CONNECTED' : 'RECENT ARCHIVE WINDOW ACTIVE'}
              </span>
            </div>
            {loadError && <div className="auth-error-banner" role="alert">{loadError}</div>}

            <div className="cards-grid" style={{ marginBottom: 20 }}>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Articles Stored</span>
                <strong style={{ fontSize: 28 }}>{coverage.totals?.articles ?? 0}</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  Across {coverage.totals?.countriesCovered ?? 0} countries &amp; {(coverage.totals?.languages || []).length} language(s)
                </div>
              </div>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Events Clustered</span>
                <strong style={{ fontSize: 28 }}>{coverage.totals?.events ?? 0}</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {typeof coverage.totals?.duplicatesPrevented === 'number'
                    ? `${coverage.totals.duplicatesPrevented} duplicate records prevented`
                    : 'Grouped across synchronized publishers'}
                </div>
              </div>
              <div className="panel-card" style={{ padding: 18 }}>
                <span className="eyebrow" style={{ marginBottom: 4 }}>Active Sources</span>
                <strong style={{ fontSize: 28 }}>{coverage.totals?.sources ?? sources.length}</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {typeof coverage.totals?.failedProviderRequests === 'number'
                    ? `${coverage.totals.failedProviderRequests} failed upstream requests logged`
                    : 'Verified RSS & authorized news adapters'}
                </div>
              </div>
            </div>

            {coverage.limitations?.length > 0 && (
              <div className="panel-card" style={{ marginBottom: 20, padding: 18 }}>
                <strong style={{ fontSize: 14, display: 'block', marginBottom: 8 }}>Transparent Coverage Limitations</strong>
                <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.65 }}>
                  {coverage.limitations.map((item, idx) => <li key={idx}>{item}</li>)}
                </ul>
              </div>
            )}

            {coverage.countryBreakdown?.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {coverage.countryBreakdown.slice(0, 16).map((c) => (
                  <Link
                    key={c.countryCode}
                    to={`/country/${c.countryCode}`}
                    className="topic-chip"
                    title={`${c.earliestDate} to ${c.latestDate} (${c.indexedDatesCount} days)`}
                  >
                    {c.flag} {c.countryName} · {c.totalArticles}
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="page-section">
          <div className="section-header">
            <div>
              <p className="eyebrow"><Radio size={13} /> Connected Adapters</p>
              <h2>Provider Health &amp; Capabilities</h2>
            </div>
          </div>
          <div className="cards-grid-2">
            {providers.map((p) => (
              <div key={p.providerId} className="panel-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ fontSize: 16 }}>{p.name}</strong>
                  <span className={`status-chip ${p.status && p.status !== 'unconfigured' ? 'live' : 'off'}`}>
                    {p.status || 'unconfigured'}
                  </span>
                </div>
                <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 10 }}>
                  {p.notes}
                </p>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  <span>Synced records: <strong>{p.totalSynced ?? 0}</strong></span>
                  {p.dailyLimit > 0 && <span>Daily quota: {p.requestsToday ?? 0} / {p.dailyLimit}</span>}
                  {safeExternalUrl(p.docsUrl) && (
                    <a href={safeExternalUrl(p.docsUrl)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-coral)' }}>
                      Official Docs <ExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {sources.length > 0 && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <p className="eyebrow">Active Feeds</p>
                <h2>Registered Publisher Sources ({sources.length})</h2>
              </div>
            </div>
            <div className="cards-grid">
              {sources.map((src) => (
                <div key={src.sourceId} className="panel-card" style={{ padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <strong style={{ fontSize: 14 }}>{src.name}</strong>
                    <span className="country-code">{src.countryCode}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    Desk: {src.defaultCategory} · {src.countryName}
                    {src.geographicCoverage ? ` · ${src.geographicCoverage}` : ''}
                    {src.sourceType ? ` (${src.sourceType.replace(/_/g, ' ')})` : ''}
                  </div>
                  {safeExternalUrl(src.url) && (
                    <a href={safeExternalUrl(src.url)} target="_blank" rel="noopener noreferrer" className="read-link">
                      Visit Publisher <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="panel-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 18, marginTop: 20 }}>
          <div>
            <p className="eyebrow"><Sparkles size={13} /> Need Assistance?</p>
            <h3 style={{ marginBottom: 6 }}>Have feedback or a source correction?</h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 14 }}>
              Reach our editorial and engineering support desk anytime.
            </p>
          </div>
          <Link to="/contact" className="btn btn-primary">Contact &amp; Support</Link>
        </div>
      </div>
    </PageTransition>
  );
}
