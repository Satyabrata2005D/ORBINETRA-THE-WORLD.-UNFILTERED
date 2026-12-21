import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowDownRight, ArrowRight, Compass, Globe2, Radio, Sparkles } from 'lucide-react';
import { api } from '../services/api.js';
import { categories } from '../data.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { getTodayIsoInTz } from '../utils/formatters.js';
import CountrySelector from '../components/CountrySelector.jsx';
import DateFilterBar, { formatReadableIsoDate } from '../components/DateFilterBar.jsx';
import EarthSection from '../components/EarthSection.jsx';
import LiveStatusBar from '../components/LiveStatusBar.jsx';
import NewsCard from '../components/NewsCard.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { EmptyState, ErrorBanner, LoadingGrid, Pagination, ResponseStatePanel } from '../components/StateViews.jsx';

export default function HomePage() {
  useDocumentTitle('Global News Intelligence', 'ORBINETRA — THE WORLD. UNFILTERED. A Global Live News, Historical News and World Events Intelligence Platform.', {
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'ORBINETRA — THE WORLD. UNFILTERED.',
      url: typeof window !== 'undefined' ? window.location.origin : ''
    }
  });
  const navigate = useNavigate();
  const { user, countries, preferences, notify, effectiveReducedMotion } = useApp();
  const todayIso = getTodayIsoInTz(preferences.timezone);

  const [articles, setArticles] = useState([]);
  const [breaking, setBreaking] = useState([]);
  const [breakingLoading, setBreakingLoading] = useState(true);
  const [briefingArticles, setBriefingArticles] = useState([]);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [totalSyncedCount, setTotalSyncedCount] = useState(0);
  const [coverageTotals, setCoverageTotals] = useState(null);
  const [activeCountry, setActiveCountry] = useState(preferences.preferredCountry || '');
  const [category, setCategory] = useState('All');
  const [sort, setSort] = useState('latest');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [mode, setMode] = useState('unavailable');
  const [responseState, setResponseState] = useState('SUCCESS_WITH_RESULTS');
  const [providerDiagnostics, setProviderDiagnostics] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  // Inline Date-Based Historical & Incident Search state on Homepage
  const [dateFilterActive, setDateFilterActive] = useState(false);
  const [filterCountry, setFilterCountry] = useState('ALL');
  const [preset, setPreset] = useState('today');
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [rangeFrom, setRangeFrom] = useState(todayIso);
  const [rangeTo, setRangeTo] = useState(todayIso);
  const [dateMode, setDateMode] = useState('published');
  const [refreshingDate, setRefreshingDate] = useState(false);
  const [publishedOnDateCount, setPublishedOnDateCount] = useState(0);

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [submittingNews, setSubmittingNews] = useState(false);
  const [alertSubState, setAlertSubState] = useState({ subscribed: false, regionCode: '', regionName: '' });
  const [guestSubscribedMsg, setGuestSubscribedMsg] = useState('');

  const triggerReload = useCallback(() => setReloadTick((t) => t + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPublishedOnDateCount(0);

    const requestPromise = dateFilterActive
      ? api.getNewsByDate({
        country: filterCountry,
        dateMode,
        preset: preset === 'range' ? 'custom' : preset,
        date: preset === 'custom' ? selectedDate : undefined,
        from: preset === 'range' ? rangeFrom : undefined,
        to: preset === 'range' ? rangeTo : undefined,
        tz: preferences.timezone || 'UTC',
        category,
        sort,
        page,
        limit: 18
      }, controller.signal)
      : api.getArticles({ category, sort, page, limit: 18 }, controller.signal);

    requestPromise
      .then((data) => {
        setArticles(data.articles || []);
        setPagination(data.pagination || { page: 1, pages: 1, total: 0 });
        setMode(data.mode || 'unavailable');
        setResponseState(data.responseState || 'SUCCESS_NO_RESULTS');
        setProviderDiagnostics(data.providerDiagnostics || []);
        setStatusMessage(data.message || '');
        setPublishedOnDateCount(data.publishedOnDateCount || 0);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setArticles([]);
        setMode('unavailable');
        setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [dateFilterActive, filterCountry, dateMode, preset, selectedDate, rangeFrom, rangeTo, preferences.timezone, category, sort, page, reloadTick]);

  const refreshLiveMetrics = useCallback((signal) => {
    api.getSyncStatus(signal)
      .then((st) => {
        if (typeof st?.totalArticles === 'number') setTotalSyncedCount(st.totalArticles);
      })
      .catch(() => {});
    api.getCoverage(signal)
      .then((cov) => {
        if (cov?.totals) {
          setCoverageTotals(cov.totals);
          if (typeof cov.totals.articles === 'number') setTotalSyncedCount(cov.totals.articles);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setBreakingLoading(true);
    api.getArticles({ breaking: 'true', limit: 6 }, controller.signal)
      .then((data) => setBreaking(data.articles || []))
      .catch((err) => {
        if (err.name !== 'AbortError') setBreaking([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBreakingLoading(false);
      });
    refreshLiveMetrics(controller.signal);
    return () => controller.abort();
  }, [reloadTick, refreshLiveMetrics]);

  // Keep hero counters synchronized in real time via SSE + gentle 30s background poll
  useEffect(() => {
    const controller = new AbortController();
    const intervalId = window.setInterval(() => {
      if (!document.hidden) refreshLiveMetrics(controller.signal);
    }, 30000);

    let es = null;
    const handleSync = () => {
      refreshLiveMetrics(controller.signal);
    };
    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      const base = import.meta.env.VITE_API_URL || '';
      es = new window.EventSource(`${base}/api/news/stream`, { withCredentials: true });
      es.addEventListener('sync', handleSync);
      es.onerror = () => {};
    }

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
      if (es) {
        es.removeEventListener('sync', handleSync);
        es.close();
      }
    };
  }, [refreshLiveMetrics]);

  const briefingCountryCode = user ? (user.countryOfOrigin || user.preferences?.preferredCountry || '') : '';
  const briefingCountryMeta = briefingCountryCode ? countries.find((c) => c.code === briefingCountryCode) : null;

  useEffect(() => {
    if (!user) {
      setAlertSubState({ subscribed: false, regionCode: '', regionName: '' });
      return undefined;
    }
    const controller = new AbortController();
    api.getNewsletterStatus(controller.signal)
      .then((st) => {
        if (st?.authenticated) {
          setAlertSubState({
            subscribed: Boolean(st.subscribed),
            regionCode: st.regionCode || briefingCountryCode || 'US',
            regionName: st.regionName || briefingCountryMeta?.name || briefingCountryCode || 'your region'
          });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [user, briefingCountryCode, briefingCountryMeta?.name]);

  useEffect(() => {
    if (!user || !briefingCountryCode) {
      setBriefingArticles([]);
      return undefined;
    }
    const controller = new AbortController();
    setBriefingLoading(true);
    api.exploreNews({ country: briefingCountryCode, preset: 'all', limit: 3 }, controller.signal)
      .then((data) => setBriefingArticles(data.articles || []))
      .catch((err) => {
        if (err.name !== 'AbortError') setBriefingArticles([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBriefingLoading(false);
      });
    return () => controller.abort();
  }, [user, briefingCountryCode, reloadTick]);

  const featured = articles.find((a) => a.featured) || articles[0];
  const secondary = articles.filter((a) => (featured?._id ? a._id !== featured._id : a.slug !== featured?.slug));

  async function handleRefreshDate() {
    setRefreshingDate(true);
    try {
      const res = await api.refreshHistoricalDate({
        country: filterCountry,
        dateMode,
        preset: preset === 'range' ? 'custom' : preset,
        date: preset === 'custom' ? selectedDate : undefined,
        from: preset === 'range' ? rangeFrom : undefined,
        to: preset === 'range' ? rangeTo : undefined,
        tz: preferences.timezone || 'UTC',
        category
      });
      if (res?.refreshStats?.cooldownApplied) {
        notify(`Date recently synced — retry in ${res.refreshStats.retryAfterSeconds}s.`, true);
      } else {
        notify(`Date sync complete: +${res?.refreshStats?.insertedCount || 0} new articles.`);
        triggerReload();
      }
    } catch (err) {
      notify(err.message || 'Could not refresh this date.', true);
    } finally {
      setRefreshingDate(false);
    }
  }

  function resetToLatest() {
    setDateFilterActive(false);
    setFilterCountry('ALL');
    setPreset('today');
    setSelectedDate(todayIso);
    setDateMode('published');
    setCategory('All');
    setPage(1);
  }

  async function handleNewsletter(event) {
    event?.preventDefault?.();
    if (!user && !/^\S+@\S+\.\S+$/.test(newsletterEmail)) {
      notify('Please enter a valid email address.', true);
      return;
    }
    setSubmittingNews(true);
    try {
      const res = await api.subscribeNewsletter(user ? undefined : newsletterEmail);
      notify(res.message || 'Subscribed to ORBINETRA news alerts.');
      if (user) {
        setAlertSubState({
          subscribed: true,
          regionCode: res.regionCode || briefingCountryCode || 'US',
          regionName: res.regionName || briefingCountryMeta?.name || 'your region'
        });
      } else {
        setGuestSubscribedMsg(res.message || 'Subscribed to Breaking News alerts.');
        setNewsletterEmail('');
      }
    } catch (err) {
      notify(err.message || 'Could not subscribe right now.', true);
    } finally {
      setSubmittingNews(false);
    }
  }

  async function handleUnsubscribeAlerts() {
    setSubmittingNews(true);
    try {
      const res = await api.unsubscribeNewsletter();
      setAlertSubState((prev) => ({ ...prev, subscribed: false }));
      notify(res.message || 'Unsubscribed from ORBINETRA email alerts.');
    } catch (err) {
      notify(err.message || 'Could not unsubscribe right now.', true);
    } finally {
      setSubmittingNews(false);
    }
  }

  const filterCountryName = filterCountry === 'ALL'
    ? 'ALL COUNTRIES'
    : (countries.find((c) => c.code === filterCountry)?.name || filterCountry).toUpperCase();

  const activeHeading = dateFilterActive
    ? `${dateMode === 'event' ? 'EVENTS IN' : 'NEWS FROM'} ${filterCountryName} — ${
      preset === 'range'
        ? `${formatReadableIsoDate(rangeFrom).toUpperCase()} TO ${formatReadableIsoDate(rangeTo).toUpperCase()}`
        : formatReadableIsoDate(selectedDate).toUpperCase()
    }`
    : 'Verified Publisher Dispatches';

  const revealProps = effectiveReducedMotion
    ? {}
    : {
      initial: { opacity: 0, y: 18 },
      whileInView: { opacity: 1, y: 0 },
      viewport: { once: true, amount: 0.1 },
      transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] }
    };

  const showGlobalDispatchLead = !dateFilterActive && (breakingLoading || breaking.length > 0);

  return (
    <PageTransition>
      <div className="container" style={{ paddingTop: 22 }}>
        <section className="hero-stage" style={{ marginBottom: 20 }} aria-label="Global newsroom spotlight and 3D Earth">
          <div className="hero-copy-col">
            <p className="eyebrow" style={{ color: '#6ee7b7' }}>
              <Globe2 size={14} aria-hidden="true" /> GLOBAL NEWS &amp; INTELLIGENCE
            </p>
            <h1>
              The world is always moving. <em>Stay ahead</em> of every story.
            </h1>
            <p className="hero-lead">
              Discover global developments, explore historical events and follow the stories shaping our world—synchronized from verified publishers into MongoDB.
            </p>
            <div className="hero-actions">
              <a href={showGlobalDispatchLead ? '#global-dispatch' : '#latest-dispatches'} className="btn btn-accent">
                EXPLORE LATEST NEWS <ArrowRight size={15} aria-hidden="true" />
              </a>
              <Link to={activeCountry && activeCountry !== 'ALL' ? `/country/${activeCountry}` : '/country'} className="btn btn-ghost" style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.22)' }}>
                EXPLORE THE WORLD
              </Link>
            </div>
            <div className="hero-metrics">
              <div>
                <strong>{coverageTotals?.countriesCovered > 0 ? coverageTotals.countriesCovered.toLocaleString() : '—'}</strong>
                <span>Countries covered live (of 240+)</span>
              </div>
              <div>
                <strong>{totalSyncedCount > 0 ? totalSyncedCount.toLocaleString() : '—'}</strong>
                <span>Stories Covered (MongoDB)</span>
              </div>
              <div>
                <strong>{typeof coverageTotals?.events === 'number' ? coverageTotals.events.toLocaleString() : '—'}</strong>
                <span>Tracked Cases &amp; Events</span>
              </div>
              <div>
                <a
                  href={showGlobalDispatchLead ? '#global-dispatch' : '#latest-dispatches'}
                  className="hero-live-badge hero-live-metric-pill"
                  aria-label={mode === 'live' ? 'Live data feed active' : 'Live data feed sync ready'}
                >
                  <span className="hero-live-dot" aria-hidden="true" />
                  <span>{mode === 'live' ? 'LIVE DATA' : 'SYNC READY'}</span>
                </a>
                <span>{coverageTotals?.sources > 0 ? `${coverageTotals.sources.toLocaleString()} verified sources` : 'Verified publisher feed'}</span>
              </div>
            </div>
          </div>

          <EarthSection
            showHeroVideo
            activeCountry={activeCountry}
            liveCount={totalSyncedCount}
            breakingHeadline={breaking[0] || null}
            onSelectCountry={(hub) => {
              setActiveCountry(hub.code);
              navigate(`/country/${hub.code}`);
            }}
          />
        </section>

        {showGlobalDispatchLead && (
          <section id="global-dispatch" className="page-section global-dispatch-lead" aria-labelledby="global-dispatch-heading">
            <div className="section-header" style={{ marginBottom: 20 }}>
              <div>
                <p className="eyebrow"><Radio size={13} aria-hidden="true" /> Breaking News (Last 12h)</p>
                <h2 id="global-dispatch-heading">Developing Global Dispatches</h2>
                <p className="section-sub">
                  Live developing coverage synchronized across verified international publishers.
                </p>
              </div>
              <Link to="/breaking" className="btn btn-primary btn-sm">
                All Breaking <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
            {breakingLoading ? (
              <LoadingGrid count={3} />
            ) : (
              <div className="cards-grid">
                {breaking.slice(0, 3).map((item, idx) => (
                  <NewsCard key={item._id || item.slug} article={item} index={idx} />
                ))}
              </div>
            )}
          </section>
        )}

        <LiveStatusBar onRefreshed={triggerReload} label="Live Global Feed" />

        {!dateFilterActive && user && briefingCountryCode && (
          <motion.section className="page-section country-briefing-section" aria-label="Your country briefing" {...revealProps}>
            <div className="section-header" style={{ marginBottom: 16 }}>
              <div>
                <p className="eyebrow">
                  <Globe2 size={13} /> YOUR COUNTRY BRIEFING · {briefingCountryMeta?.flag || ''} {briefingCountryCode}
                </p>
                <h2>Latest news from {briefingCountryMeta?.name || briefingCountryCode}</h2>
              </div>
              <Link to={`/country/${briefingCountryCode}`} className="btn btn-ghost btn-sm">
                Full {briefingCountryMeta?.name || briefingCountryCode} Desk <ArrowRight size={14} />
              </Link>
            </div>
            {briefingLoading ? (
              <LoadingGrid count={3} />
            ) : briefingArticles.length > 0 ? (
              <div className="cards-grid">
                {briefingArticles.map((item, idx) => (
                  <NewsCard key={item._id || item.slug} article={item} index={idx} />
                ))}
              </div>
            ) : (
              <EmptyState
                title={`No indexed stories for ${briefingCountryMeta?.name || briefingCountryCode} yet`}
                message="You can still browse any other country worldwide or refresh the live global feed."
                actionLabel={`Open ${briefingCountryMeta?.name || briefingCountryCode} Explorer`}
                onAction={() => navigate(`/country/${briefingCountryCode}`)}
              />
            )}
          </motion.section>
        )}

        <div className="topic-rail" role="group" aria-label="Filter stories by category">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              className={`topic-chip ${category === item ? 'active' : ''}`}
              onClick={() => { setCategory(item); setPage(1); }}
            >
              {item}
            </button>
          ))}
        </div>

        <motion.section className="page-section" style={{ paddingBottom: 12 }} {...revealProps}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
            <div>
              <p className="eyebrow" style={{ marginBottom: 4 }}>Date &amp; Incident Discovery</p>
              <strong style={{ fontSize: 14 }}>Pick a country and calendar date to inspect published news or dated incidents</strong>
            </div>
            <CountrySelector
              value={filterCountry}
              onChange={(opt) => {
                setFilterCountry(opt.code);
                setDateFilterActive(true);
                setPage(1);
              }}
            />
          </div>

          <DateFilterBar
            country={filterCountry}
            preset={preset}
            date={selectedDate}
            from={rangeFrom}
            to={rangeTo}
            dateMode={dateMode}
            onPresetChange={(p) => { setPreset(p); setDateFilterActive(true); setPage(1); }}
            onDateChange={(d) => { setSelectedDate(d); setPreset('custom'); setDateFilterActive(true); setPage(1); }}
            onRangeChange={(f, t) => { setRangeFrom(f); setRangeTo(t); setPreset('range'); setDateFilterActive(true); setPage(1); }}
            onDateModeChange={(m) => { setDateMode(m); setDateFilterActive(true); setPage(1); }}
            onRefreshDate={user && ['editor', 'admin'].includes(user.role) && dateFilterActive ? handleRefreshDate : undefined}
            refreshingDate={refreshingDate}
            onReset={dateFilterActive ? resetToLatest : undefined}
          />
        </motion.section>

        <section id="latest-dispatches" className="page-section" style={{ paddingTop: 12 }}>
          <div className="section-header">
            <div>
              <p className="eyebrow">{dateFilterActive ? 'Date Search Results' : 'Today’s Briefing'}</p>
              <h2>{activeHeading}</h2>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => { setSort((s) => (s === 'latest' ? 'trending' : 'latest')); setPage(1); }}
              >
                <Sparkles size={14} /> {sort === 'latest' ? 'Sorted: Latest' : 'Sorted: Trending'}
              </button>
              <Link to="/latest" className="btn btn-ghost btn-sm">
                Full feed <Compass size={14} />
              </Link>
            </div>
          </div>

          {loading ? (
            <LoadingGrid count={6} />
          ) : error ? (
            <ErrorBanner message={error} onRetry={triggerReload} />
          ) : articles.length === 0 ? (
            dateFilterActive ? (
              <ResponseStatePanel
                responseState={responseState}
                message={statusMessage}
                providerDiagnostics={providerDiagnostics}
                onRetry={triggerReload}
                onReset={resetToLatest}
                secondaryActionLabel={publishedOnDateCount > 0 && dateMode === 'event' ? `View ${publishedOnDateCount} Published Articles Instead` : undefined}
                onSecondaryAction={publishedOnDateCount > 0 && dateMode === 'event' ? () => setDateMode('published') : undefined}
              />
            ) : (
              <EmptyState
                title="No synchronized articles match this filter"
                message={statusMessage || 'Try another topic or reset to the latest live feed.'}
                actionLabel="Reset to Latest News"
                onAction={resetToLatest}
              />
            )
          ) : (
            <>
              {!dateFilterActive && featured && page === 1 && (
                <div className="briefing-split" style={{ marginBottom: 28 }}>
                  <NewsCard article={featured} variant="featured" />
                  <div className="briefing-stack">
                    {secondary.slice(0, 2).map((item) => (
                      <NewsCard key={item._id || item.slug} article={item} variant="compact" />
                    ))}
                  </div>
                </div>
              )}

              <div className="cards-grid">
                {(!dateFilterActive && page === 1 ? secondary.slice(2) : articles).map((item, idx) => (
                  <NewsCard
                    key={item._id || item.slug}
                    article={item}
                    index={idx}
                    isHistorical={dateFilterActive && mode === 'archive'}
                    dateMode={dateFilterActive ? dateMode : 'published'}
                  />
                ))}
              </div>

              <Pagination
                page={pagination.page}
                pages={pagination.pages}
                onPageChange={(next) => setPage(next)}
              />
            </>
          )}
        </section>

        <motion.section className="page-section" style={{ paddingTop: 6 }} {...revealProps}>
          <div className="section-header" style={{ marginBottom: 16 }}>
            <div>
              <p className="eyebrow">Discover More · Desks &amp; Sections</p>
              <h2>Explore Global News Desks</h2>
            </div>
            <Link to="/search" className="btn btn-ghost btn-sm">
              Advanced Search <Compass size={14} />
            </Link>
          </div>
          <div className="discover-grid">
            {[
              { label: 'World', to: '/world', desc: 'International diplomacy & global events' },
              { label: 'Technology', to: '/category/technology', desc: 'AI, software, hardware & science' },
              { label: 'Business', to: '/category/business', desc: 'Markets, trade & global economies' },
              { label: 'Science', to: '/category/science', desc: 'Space, climate & peer-reviewed breakthroughs' },
              { label: 'Breaking News', to: '/breaking', desc: 'Rapid-developing global alerts and dispatches' },
              { label: 'Country Explorer', to: '/country', desc: '240+ ISO nations with 3D hub navigation' }
            ].map((desk) => (
              <Link key={desk.to} to={desk.to} className="discover-card">
                <strong>{desk.label}</strong>
                <span>{desk.desc}</span>
              </Link>
            ))}
          </div>
        </motion.section>

        <motion.section className="page-section" {...revealProps}>
          <div className="perspective-banner">
            <div>
              <p className="eyebrow" style={{ color: '#6ee7b7' }}>
                {user ? 'Regional Email Alerts' : 'Breaking News Alerts'}
              </p>
              <h2>
                {user
                  ? `Instant ${alertSubState.regionName || briefingCountryMeta?.name || 'regional'} news, straight to your inbox.`
                  : 'Breaking stories, straight to your inbox.'}
              </h2>
              <p>
                {user
                  ? (alertSubState.subscribed
                    ? `You are subscribed to email alerts on your registered account whenever news is published for ${alertSubState.regionName || briefingCountryMeta?.name || briefingCountryCode || 'your selected region'} (${alertSubState.regionCode || briefingCountryCode || 'US'}).`
                    : `Press subscribe to receive email alerts using your registered account whenever news is published for ${alertSubState.regionName || briefingCountryMeta?.name || briefingCountryCode || 'your selected region'} (${alertSubState.regionCode || briefingCountryCode || 'US'}).`)
                  : 'Enter your email to get notified whenever breaking news is published on ORBINETRA—always attributed to original publishers.'}
              </p>
              {!user && guestSubscribedMsg && (
                <p style={{ marginTop: 8, color: '#6ee7b7', fontSize: 13, fontWeight: 500 }}>
                  {guestSubscribedMsg}
                </p>
              )}
            </div>

            {user ? (
              <div className="newsletter-form" style={{ justifyContent: 'flex-end', gap: 10 }}>
                {alertSubState.subscribed ? (
                  <>
                    <button type="button" className="btn btn-primary" disabled>
                      Subscribed ({alertSubState.regionCode || briefingCountryCode || 'US'}) ✓
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.24)' }}
                      onClick={handleUnsubscribeAlerts}
                      disabled={submittingNews}
                    >
                      {submittingNews ? 'Updating…' : 'Unsubscribe'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-accent"
                    onClick={handleNewsletter}
                    disabled={submittingNews}
                  >
                    {submittingNews ? 'Subscribing…' : 'Subscribe'} <ArrowDownRight size={16} />
                  </button>
                )}
              </div>
            ) : (
              <form className="newsletter-form" onSubmit={handleNewsletter}>
                <input
                  type="email"
                  required
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  placeholder="you@example.com"
                  aria-label="Email address for breaking news alerts"
                />
                <button type="submit" className="btn btn-accent" disabled={submittingNews}>
                  {submittingNews ? 'Saving…' : 'Subscribe'} <ArrowDownRight size={16} />
                </button>
              </form>
            )}
          </div>
        </motion.section>
      </div>
    </PageTransition>
  );
}
