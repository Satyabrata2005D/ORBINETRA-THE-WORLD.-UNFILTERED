import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Globe2, Info, Plane } from 'lucide-react';
import { api } from '../services/api.js';
import { categories } from '../data.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { getTodayIsoInTz } from '../utils/formatters.js';
import CountrySelector from '../components/CountrySelector.jsx';
import DateFilterBar, { formatReadableIsoDate } from '../components/DateFilterBar.jsx';
import EarthSection from '../components/EarthSection.jsx';
import LiveStatusBar from '../components/LiveStatusBar.jsx';
import NewsCard from '../components/NewsCard.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { ErrorBanner, LoadingGrid, Pagination, ResponseStatePanel } from '../components/StateViews.jsx';

const SCOPE_OPTIONS = [
  { id: 'all', label: 'All Coverage', hint: 'Stories about this country and from its domestic publishers.' },
  { id: 'about', label: 'About This Country', hint: 'Global reporting concerning this country from any publisher.' },
  { id: 'published_in', label: 'Domestic Publishers', hint: 'Headlines published by outlets based in this country.' }
];

export default function CountryExplorerPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { countries, priorityData, preferences, setSelectedCountry, notify, user } = useApp();
  const isStaff = Boolean(user && ['editor', 'admin'].includes(user.role));

  const activeCountry = (code || searchParams.get('country') || preferences.preferredCountry || 'ALL').toUpperCase();
  const todayIso = getTodayIsoInTz(preferences.timezone);

  const [scope, setScope] = useState(searchParams.get('scope') || 'all');
  const [dateMode, setDateMode] = useState(searchParams.get('dateMode') || 'published');
  const [preset, setPreset] = useState(searchParams.get('preset') || (searchParams.get('date') ? 'custom' : 'today'));
  const [date, setDate] = useState(searchParams.get('date') || todayIso);
  const [from, setFrom] = useState(searchParams.get('from') || todayIso);
  const [to, setTo] = useState(searchParams.get('to') || todayIso);
  const [category, setCategory] = useState(searchParams.get('category') || 'All');
  const [sort, setSort] = useState(searchParams.get('sort') || 'latest');
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [page, setPage] = useState(Number(searchParams.get('page') || 1));
  const [showGlobe, setShowGlobe] = useState(true);
  const [refreshingDate, setRefreshingDate] = useState(false);
  const [aviation, setAviation] = useState(null);
  const [loadingAviation, setLoadingAviation] = useState(false);
  const [aviationError, setAviationError] = useState('');
  const aviationAbortRef = useRef(null);

  useEffect(() => {
    aviationAbortRef.current?.abort();
    setAviation(null);
    setAviationError('');
    setLoadingAviation(false);
  }, [activeCountry]);

  async function loadLiveFlights() {
    aviationAbortRef.current?.abort();
    const controller = new AbortController();
    aviationAbortRef.current = controller;
    setLoadingAviation(true);
    setAviationError('');
    try {
      const data = await api.getCountryFlights(activeCountry, 4, controller.signal);
      if (!controller.signal.aborted) setAviation(data);
    } catch (err) {
      if (err.name !== 'AbortError' && !controller.signal.aborted) {
        setAviationError(err.message || 'Live aviation telemetry unavailable.');
      }
    } finally {
      if (!controller.signal.aborted) setLoadingAviation(false);
    }
  }

  const debouncedQuery = useDebouncedValue(query, 280);
  const [result, setResult] = useState({ articles: [], pagination: { page: 1, pages: 1, total: 0 }, mode: 'unavailable', provider: '', message: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const countryInfo = countries.find((c) => c.code === activeCountry) || {
    code: activeCountry,
    name: activeCountry === 'ALL' ? 'All Countries' : activeCountry,
    flag: '🌍'
  };
  const priorityMeta = (priorityData?.countries || []).find((c) => c.code === activeCountry) || null;

  useDocumentTitle(`Country News · ${countryInfo.name}`, `Explore live and dated news for ${countryInfo.name}.`);

  useEffect(() => {
    setSelectedCountry(activeCountry);
  }, [activeCountry, setSelectedCountry]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (scope !== 'all') next.set('scope', scope);
    if (dateMode !== 'published') next.set('dateMode', dateMode);
    if (preset !== 'today') next.set('preset', preset);
    if (preset === 'custom' && date) next.set('date', date);
    if (preset === 'range') { next.set('from', from); next.set('to', to); }
    if (category !== 'All') next.set('category', category);
    if (sort !== 'latest') next.set('sort', sort);
    if (debouncedQuery.trim()) next.set('q', debouncedQuery.trim());
    if (page > 1) next.set('page', String(page));
    setSearchParams(next, { replace: true });
  }, [scope, dateMode, preset, date, from, to, category, sort, debouncedQuery, page, setSearchParams]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');

    const params = {
      country: activeCountry,
      scope,
      dateMode,
      preset: preset === 'range' ? 'custom' : preset,
      date: preset === 'custom' ? date : undefined,
      from: preset === 'range' ? from : undefined,
      to: preset === 'range' ? to : undefined,
      tz: preferences.timezone || 'UTC',
      category,
      sort,
      query: debouncedQuery.trim() || undefined,
      page,
      limit: 12
    };

    api.getNewsByDate(params, controller.signal)
      .then((data) => setResult(data))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [activeCountry, scope, dateMode, preset, date, from, to, preferences.timezone, category, sort, debouncedQuery, page, reloadTick]);

  function handleSelectCountry(opt) {
    setPage(1);
    const nextCode = typeof opt === 'string' ? opt : opt.code;
    navigate(nextCode === 'ALL' ? '/country' : `/country/${nextCode}`);
  }

  async function handleRefreshDate() {
    setRefreshingDate(true);
    try {
      const res = await api.refreshHistoricalDate({
        country: activeCountry,
        scope,
        dateMode,
        preset: preset === 'range' ? 'custom' : preset,
        date: preset === 'custom' ? date : undefined,
        from: preset === 'range' ? from : undefined,
        to: preset === 'range' ? to : undefined,
        tz: preferences.timezone || 'UTC',
        category,
        query: debouncedQuery.trim() || undefined
      });
      if (res?.refreshStats?.cooldownApplied) {
        notify(`Recently synced — retry in ${res.refreshStats.retryAfterSeconds}s.`, true);
      } else {
        notify(`Synced date: +${res?.refreshStats?.insertedCount || 0} new articles.`);
        setReloadTick((t) => t + 1);
      }
    } catch (err) {
      notify(err.message || 'Could not refresh selected date.', true);
    } finally {
      setRefreshingDate(false);
    }
  }

  function resetFilters() {
    setScope('all');
    setDateMode('published');
    setPreset('today');
    setDate(todayIso);
    setCategory('All');
    setSort('latest');
    setQuery('');
    setPage(1);
  }

  const activeScopeMeta = SCOPE_OPTIONS.find((s) => s.id === scope) || SCOPE_OPTIONS[0];
  const headingDateLabel = preset === 'range'
    ? `${formatReadableIsoDate(from).toUpperCase()} – ${formatReadableIsoDate(to).toUpperCase()}`
    : formatReadableIsoDate(preset === 'custom' ? date : (result.filters?.to || todayIso)).toUpperCase();

  return (
    <PageTransition>
      <div className="container" style={{ paddingTop: 22 }}>
        <LiveStatusBar onRefreshed={() => setReloadTick((t) => t + 1)} label={`Country Desk (${activeCountry})`} />

        <div className="page-hero" style={{ paddingTop: 12 }}>
          <p className="eyebrow"><Globe2 size={13} /> Global Country &amp; Date Explorer</p>
          <div className="country-hero-header">
            <span className="country-hero-flag" aria-hidden="true">{countryInfo.flag}</span>
            <h1 style={{ marginBottom: 0 }}>
              {dateMode === 'event' ? 'EVENTS IN' : 'NEWS FROM'} {countryInfo.name.toUpperCase()} — {headingDateLabel}
            </h1>
          </div>
          {priorityMeta && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {typeof priorityMeta.gdpRank === 'number' && (
                <span className="country-priority-badge econ">
                  GDP #{priorityMeta.gdpRank} · ~${priorityMeta.gdpTrillion?.toFixed(2)}T ({priorityMeta.economyVintage || 'IMF 2026'})
                </span>
              )}
              {typeof priorityMeta.conflictRank === 'number' && (
                <span className="country-priority-badge watch">
                  ACLED Conflict Index #{priorityMeta.conflictRank} ({priorityMeta.conflictVintage || '2026'})
                </span>
              )}
              {priorityMeta.monitoringTypes?.includes('geopolitical-watch') && (
                <span className="country-priority-badge geo">
                  Geopolitical Watchlist · Editorial Priority
                </span>
              )}
            </div>
          )}
          <p>
            Timezone: <strong>{preferences.timezone || 'UTC'}</strong> · Provider: <strong>{result.provider || 'Checking…'}</strong> ({result.mode || 'unavailable'})
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
            <CountrySelector value={activeCountry} onChange={handleSelectCountry} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowGlobe((v) => !v)}>
              {showGlobe ? 'Hide 3D Globe' : 'Show 3D Globe'}
            </button>
          </div>
        </div>

        {showGlobe && (
          <div className="hero-stage hero-stage-compact" style={{ marginBottom: 24 }}>
            <div className="hero-copy-col">
              <p className="eyebrow" style={{ color: '#6ee7b7' }}>Geographic &amp; Temporal Filtering</p>
              <h2 style={{ fontSize: 'clamp(24px, 2.8vw, 34px)', color: '#fff', marginBottom: 10 }}>
                Country Scope &amp; Incident Dates
              </h2>
              <p className="hero-lead" style={{ marginBottom: 14 }}>
                Combine geographic scope (<em>About</em> vs. <em>Domestic Publishers</em>) with our calendar to search either publication timestamps or established incident occurrence dates.
              </p>
              <p style={{ fontSize: 12.5, color: '#a8c9ba', margin: 0 }}>
                Spin the 3D Earth or click any glowing hub to switch jurisdictions while preserving your date selection.
              </p>
            </div>
            <EarthSection
              compact
              activeCountry={activeCountry === 'ALL' ? '' : activeCountry}
              onSelectCountry={(hub) => handleSelectCountry(hub.code)}
            />
          </div>
        )}

        <div className="scope-tabs" role="tablist" aria-label="Geographic scope">
          {SCOPE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={scope === opt.id}
              className={`scope-pill ${scope === opt.id ? 'active' : ''}`}
              onClick={() => { setScope(opt.id); setPage(1); }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: -8, marginBottom: 16 }}>
          {activeScopeMeta.hint}
        </p>

        <DateFilterBar
          country={activeCountry}
          preset={preset}
          date={date}
          from={from}
          to={to}
          dateMode={dateMode}
          onPresetChange={(p) => { setPreset(p); setPage(1); }}
          onDateChange={(d) => { setDate(d); setPreset('custom'); setPage(1); }}
          onRangeChange={(f, t) => { setFrom(f); setTo(t); setPreset('range'); setPage(1); }}
          onDateModeChange={(m) => { setDateMode(m); setPage(1); }}
          onRefreshDate={isStaff ? handleRefreshDate : undefined}
          refreshingDate={refreshingDate}
          onReset={resetFilters}
        />

        <div className="toolbar-card">
          <div className="toolbar-field">
            <label htmlFor="country-cat">Category</label>
            <select
              id="country-cat"
              className="input-control"
              value={category}
              onChange={(e) => { setCategory(e.target.value); setPage(1); }}
            >
              {categories.map((item) => <option key={item} value={item}>{item === 'All' ? 'All Coverage' : item}</option>)}
            </select>
          </div>

          <div className="toolbar-field">
            <label htmlFor="country-sort">Sort</label>
            <select
              id="country-sort"
              className="input-control"
              value={sort}
              onChange={(e) => { setSort(e.target.value); setPage(1); }}
            >
              <option value="latest">Latest First</option>
              <option value="oldest">Oldest First</option>
              <option value="trending">Trending First</option>
            </select>
          </div>

          <div className="toolbar-field" style={{ flex: 2 }}>
            <label htmlFor="country-query">Keyword Search</label>
            <input
              id="country-query"
              className="input-control"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder={`Search stories for ${countryInfo.name}…`}
            />
          </div>
        </div>

        {result.message && (
          <div className="mode-notice">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Info size={16} /> {result.message}
            </span>
          </div>
        )}

        {result.events?.length > 0 && (
          <div style={{ marginBottom: 22 }}>
            <p className="eyebrow">Clustered Historical Events ({result.events.length})</p>
            <div className="cards-grid-2">
              {result.events.map((ev) => (
                <div key={ev.eventUri} className="panel-card" style={{ padding: 18 }}>
                  <div className="news-meta">
                    <span>EVENT DATE: {String(ev.eventOccurredAt || ev.eventDate).slice(0, 10)}</span>
                    <span className="news-meta-dot" />
                    <span>{ev.articleCount || 0} related reports</span>
                  </div>
                  <h3 style={{ fontSize: 18, marginBottom: 6 }}>{ev.title}</h3>
                  {ev.summary && <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>{ev.summary}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {loading ? (
          <LoadingGrid count={6} />
        ) : error ? (
          <ErrorBanner message={error} onRetry={() => setReloadTick((t) => t + 1)} />
        ) : result.articles?.length === 0 ? (
          <ResponseStatePanel
            responseState={result.responseState}
            message={result.message}
            providerDiagnostics={result.providerDiagnostics}
            onRetry={() => setReloadTick((t) => t + 1)}
            onReset={resetFilters}
            secondaryActionLabel={result.publishedOnDateCount > 0 && dateMode === 'event'
              ? `Switch to Published News (${result.publishedOnDateCount})`
              : undefined}
            onSecondaryAction={result.publishedOnDateCount > 0 && dateMode === 'event'
              ? () => setDateMode('published')
              : undefined}
          />
        ) : (
          <>
            <div className="cards-grid">
              {result.articles.map((article) => (
                <NewsCard
                  key={article._id || article.slug}
                  article={article}
                  isHistorical={result.isHistorical}
                  dateMode={dateMode}
                />
              ))}
            </div>
            <Pagination
              page={result.pagination?.page || 1}
              pages={result.pagination?.pages || 1}
              onPageChange={setPage}
            />
          </>
        )}

        <section className="page-section" style={{ paddingTop: 18 }}>
          <div className="panel-card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
              <div>
                <p className="eyebrow" style={{ marginBottom: 4 }}><Plane size={13} /> APILayer Aviationstack · Airspace Telemetry (Non-News)</p>
                <strong style={{ fontSize: 16 }}>Live Airport &amp; Flight Status ({countryInfo.name})</strong>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={loadLiveFlights}
                disabled={loadingAviation}
              >
                <Plane size={14} /> {loadingAviation ? 'Checking Flights…' : (aviation ? 'Refresh Airport Telemetry (6h Cache)' : 'Load Live Airport Flights')}
              </button>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Powered on-demand by your APILayer Aviationstack key (100 req/month Free plan, cached 6 hours per airport to conserve quota). Flight operational rows are displayed strictly as telemetry rather than synthetic news articles.
            </p>
            {aviationError && (
              <div style={{ fontSize: 12.5, color: 'var(--accent-coral)' }}>{aviationError}</div>
            )}
            {aviation?.flights?.length > 0 && (
              <div className="cards-grid-2">
                {aviation.flights.map((fl, idx) => (
                  <div key={`${fl.flightNumber}-${idx}`} style={{ padding: 12, borderRadius: 10, background: 'var(--bg-surface-alt)', fontSize: 12.5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <strong>{fl.airline} ({fl.flightNumber})</strong>
                      <span className="country-code">{String(fl.status).toUpperCase()}</span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      {fl.departure?.iata || 'DEP'} → {fl.arrival?.iata || 'ARR'} · Date: {fl.flightDate || 'Scheduled'}
                      {fl.arrival?.delayMinutes ? ` · Delay: ${fl.arrival.delayMinutes}m` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </PageTransition>
  );
}
