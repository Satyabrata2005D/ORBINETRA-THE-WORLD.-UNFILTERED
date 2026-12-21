import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Globe2, ShieldAlert, TrendingUp } from 'lucide-react';
import { api } from '../services/api.js';
import { timeAgo } from '../utils/formatters.js';

const CONFLICT_STATUS_LABELS = {
  RECENT_CONFLICT_COVERAGE: { label: 'Recent Conflict Coverage', cls: 'coverage' },
  NO_RECENT_CONFLICT_COVERAGE: { label: 'No Recent Conflict Reports', cls: 'quiet' },
  WATCHLIST: { label: 'Watchlist', cls: 'watch' },
  SOURCE_UNAVAILABLE: { label: 'Source Unavailable', cls: 'unavailable' }
};

export default function PriorityCountriesSection() {
  const [feed, setFeed] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAllEconomies, setShowAllEconomies] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.getPriorityFeed({ windowHours: 72, perCountry: 3 }, controller.signal)
      .then((data) => {
        setFeed(data);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError(err.message || 'Unable to load priority country overview.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const groups = feed?.groups || [];
  const economyGroup = groups.find((g) => g.groupId === 'top-economies');
  const acledGroup = groups.find((g) => g.groupId === 'conflict-watch');
  const geoGroup = groups.find((g) => g.groupId === 'geopolitical-watch');

  const economyCountries = economyGroup?.countries || [];
  const visibleEconomies = showAllEconomies ? economyCountries : economyCountries.slice(0, 8);
  const securityCountries = [
    ...(acledGroup?.countries || []),
    ...(geoGroup?.countries || [])
  ];

  const sourceUnavailable = feed?.sourceStatus === 'SOURCE_UNAVAILABLE';

  return (
    <section className="page-section priority-section" aria-labelledby="priority-countries-heading">
      <div className="section-header" style={{ marginBottom: 18 }}>
        <div>
          <p className="eyebrow"><Globe2 size={13} /> Curated International Coverage · {feed?.totalUniqueCountries || 35} Unique Countries</p>
          <h2 id="priority-countries-heading">GLOBAL PRIORITY COUNTRIES</h2>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
            The economies, geopolitical powers and regions shaping today&apos;s world.
          </p>
        </div>
        {feed?.generatedAt && (
          <span className="priority-meta-pill">
            Indexed 72h overview · {timeAgo(feed.generatedAt)}
          </span>
        )}
      </div>

      {loading ? (
        <div className="priority-grid">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="priority-card skeleton-card" style={{ height: 158 }} />
          ))}
        </div>
      ) : error ? (
        <div className="panel-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--accent-coral)' }}>
            <AlertTriangle size={18} />
            <span style={{ fontSize: 13.5 }}>{error}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReloadTick((t) => t + 1)}>
            Retry
          </button>
        </div>
      ) : (
        <>
          {sourceUnavailable && (
            <div className="mode-notice" style={{ marginBottom: 18 }}>
              <AlertTriangle size={15} /> {feed?.message || 'Database source unavailable. Showing editorial priority directory only.'}
            </div>
          )}

          {/* GROUP A: Top Global Economies */}
          <div className="priority-group-wrap">
            <div className="priority-group-bar">
              <div>
                <h3><TrendingUp size={16} /> Top Global Economies</h3>
                <p>
                  {economyGroup?.source || 'IMF World Economic Outlook'} ({economyGroup?.vintage || 'October 2026'}) — Projected nominal GDP (USD trillion)
                </p>
              </div>
              {economyCountries.length > 8 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowAllEconomies((prev) => !prev)}
                >
                  {showAllEconomies ? 'Show Top 8' : `Show All ${economyCountries.length}`}
                </button>
              )}
            </div>

            <div className="priority-grid">
              {visibleEconomies.map((country) => {
                const topArticle = country.articles?.[0] || null;
                return (
                  <article key={country.code} className="priority-card">
                    <div className="priority-card-head">
                      <div className="priority-card-id">
                        <span className="priority-flag" aria-hidden="true">{country.flag}</span>
                        <div>
                          <h4>{country.name}</h4>
                          <span className="priority-submeta">GDP #{country.gdpRank} · ~${country.gdpTrillion?.toFixed(2)}T</span>
                        </div>
                      </div>
                      <span className="country-opt-code">{country.code}</span>
                    </div>

                    {topArticle && (topArticle.slug || topArticle._id) ? (
                      <div className="priority-headline-box">
                        <Link
                          to={`/article/${encodeURIComponent(topArticle.slug || topArticle._id)}`}
                          state={{ article: topArticle }}
                          className="priority-headline"
                        >
                          {topArticle.title}
                        </Link>
                        <div className="priority-source-line">
                          <span>{topArticle.source?.name || topArticle.provider?.name}</span>
                          <span>·</span>
                          <span>{timeAgo(topArticle.publishedAt)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="priority-empty-line">
                        {country.feedState === 'SOURCE_UNAVAILABLE'
                          ? 'Source temporarily unavailable.'
                          : 'No recent indexed articles in the last 72h.'}
                      </div>
                    )}

                    <div className="priority-card-foot">
                      <span className="priority-count-label">
                        {country.articleCount > 0 ? `${country.articleCount} recent report${country.articleCount === 1 ? '' : 's'}` : 'On-demand sync available'}
                      </span>
                      <Link to={`/country/${country.code}`} className="priority-card-link">
                        View Country News <ArrowRight size={13} />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          {/* GROUPS B & C: Conflict & Security Watch */}
          <div className="priority-group-wrap" style={{ marginTop: 30 }}>
            <div className="priority-group-bar">
              <div>
                <h3><ShieldAlert size={16} /> Conflict &amp; Security Watch</h3>
                <p>
                  {acledGroup?.source || 'ACLED Conflict Index'} ({acledGroup?.vintage || '2026'}) top 10 plus 6 editorial geopolitical monitoring priorities. Watchlist status does not assert active conventional war.
                </p>
              </div>
              <span className="priority-meta-pill">
                {securityCountries.length} Monitored Jurisdictions
              </span>
            </div>

            <div className="priority-grid">
              {securityCountries.map((country) => {
                const topArticle = country.articles?.[0] || null;
                const statusMeta = CONFLICT_STATUS_LABELS[country.conflictStatus] || CONFLICT_STATUS_LABELS.WATCHLIST;
                const classLabel = typeof country.conflictRank === 'number'
                  ? `ACLED Index #${country.conflictRank} · 2026`
                  : 'Geopolitical Watch · Editorial';

                return (
                  <article key={`${country.groupId}-${country.code}`} className="priority-card priority-card-watch">
                    <div className="priority-card-head">
                      <div className="priority-card-id">
                        <span className="priority-flag" aria-hidden="true">{country.flag}</span>
                        <div>
                          <h4>{country.name}</h4>
                          <span className="priority-submeta">{classLabel}</span>
                        </div>
                      </div>
                      <span className={`priority-status-badge ${statusMeta.cls}`}>{statusMeta.label}</span>
                    </div>

                    {topArticle && (topArticle.slug || topArticle._id) ? (
                      <div className="priority-headline-box">
                        <Link
                          to={`/article/${encodeURIComponent(topArticle.slug || topArticle._id)}`}
                          state={{ article: topArticle }}
                          className="priority-headline"
                        >
                          {topArticle.title}
                        </Link>
                        <div className="priority-source-line">
                          <span>{topArticle.source?.name || topArticle.provider?.name}</span>
                          <span>·</span>
                          <span>{timeAgo(topArticle.publishedAt)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="priority-empty-line">
                        {country.conflictStatus === 'SOURCE_UNAVAILABLE'
                          ? 'Source temporarily unavailable.'
                          : 'No matching recent reports indexed in the last 72h.'}
                      </div>
                    )}

                    <div className="priority-card-foot">
                      <span className="priority-count-label">
                        {country.conflictArticleCount > 0
                          ? `${country.conflictArticleCount} security report${country.conflictArticleCount === 1 ? '' : 's'}`
                          : country.articleCount > 0
                            ? `${country.articleCount} general report${country.articleCount === 1 ? '' : 's'}`
                            : 'Open desk to query providers'}
                      </span>
                      <Link to={`/country/${country.code}`} className="priority-card-link">
                        View Full Coverage <ArrowRight size={13} />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <p className="priority-disclaimer">
            Data sources: IMF World Economic Outlook (October 2026 nominal GDP projections, not stock-market valuation) · ACLED Conflict Index (2026 edition: political violence, danger to civilians, geographic spread &amp; armed-group fragmentation) · ORBINETRA Editorial Geopolitical Watch. Overview reads indexed MongoDB records only so homepage visits never trigger upstream API bursts.
          </p>
        </>
      )}
    </section>
  );
}
