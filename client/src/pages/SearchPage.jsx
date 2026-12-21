import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api } from '../services/api.js';
import { categories } from '../data.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { getTodayIsoInTz } from '../utils/formatters.js';
import CountrySelector from '../components/CountrySelector.jsx';
import NewsCard from '../components/NewsCard.jsx';
import AIResearchPanel from '../components/AIResearchPanel.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { ErrorBanner, LoadingGrid, Pagination, ResponseStatePanel } from '../components/StateViews.jsx';

export default function SearchPage() {
  useDocumentTitle('Advanced Global Search', 'Search synchronized ORBINETRA articles by country, date, mode, category, publisher, language, and keywords.');
  const [searchParams, setSearchParams] = useSearchParams();
  const { preferences } = useApp();
  const today = getTodayIsoInTz(preferences.timezone);

  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [country, setCountry] = useState((searchParams.get('country') || 'ALL').toUpperCase());
  const [category, setCategory] = useState(searchParams.get('category') || 'All');
  const [publisher, setPublisher] = useState(searchParams.get('publisher') || '');
  const [language, setLanguage] = useState(searchParams.get('language') || 'all');
  const [dateMode, setDateMode] = useState(searchParams.get('dateMode') || 'published');
  const [from, setFrom] = useState(searchParams.get('from') || '');
  const [to, setTo] = useState(searchParams.get('to') || '');
  const [sort, setSort] = useState(searchParams.get('sort') || 'latest');
  const [page, setPage] = useState(Number(searchParams.get('page') || 1));
  const [reloadTick, setReloadTick] = useState(0);
  const lastWrittenSearchRef = useRef(searchParams.toString());

  const debouncedQuery = useDebouncedValue(query, 260);
  const debouncedPublisher = useDebouncedValue(publisher, 300);

  const [result, setResult] = useState({
    articles: [],
    pagination: { page: 1, pages: 1, total: 0 },
    responseState: 'SUCCESS_NO_RESULTS',
    providerDiagnostics: [],
    message: '',
    provider: '',
    isHistorical: false
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const current = searchParams.toString();
    if (current === lastWrittenSearchRef.current) return;
    lastWrittenSearchRef.current = current;
    setQuery(searchParams.get('q') || '');
    setCountry((searchParams.get('country') || 'ALL').toUpperCase());
    setCategory(searchParams.get('category') || 'All');
    setPublisher(searchParams.get('publisher') || '');
    setLanguage(searchParams.get('language') || 'all');
    setDateMode(searchParams.get('dateMode') || 'published');
    setFrom(searchParams.get('from') || '');
    setTo(searchParams.get('to') || '');
    setSort(searchParams.get('sort') || 'latest');
    setPage(Math.max(1, Number(searchParams.get('page') || 1) || 1));
  }, [searchParams]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery.trim()) next.set('q', debouncedQuery.trim());
    if (country !== 'ALL') next.set('country', country);
    if (category !== 'All') next.set('category', category);
    if (debouncedPublisher.trim()) next.set('publisher', debouncedPublisher.trim());
    if (language !== 'all') next.set('language', language);
    if (dateMode !== 'published') next.set('dateMode', dateMode);
    if (from) next.set('from', from);
    if (to) next.set('to', to);
    if (sort !== 'latest') next.set('sort', sort);
    if (page > 1) next.set('page', String(page));
    const nextStr = next.toString();
    if (nextStr !== searchParams.toString()) {
      lastWrittenSearchRef.current = nextStr;
      setSearchParams(next, { replace: true });
    }
  }, [debouncedQuery, country, category, debouncedPublisher, language, dateMode, from, to, sort, page, searchParams, setSearchParams]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');

    const hasDateBounds = Boolean(from || to);
    const params = {
      country,
      category,
      language,
      dateMode,
      publisher: debouncedPublisher.trim() || undefined,
      query: debouncedQuery.trim() || undefined,
      preset: hasDateBounds ? 'custom' : 'all',
      from: from || undefined,
      to: to || (from ? today : undefined),
      tz: preferences.timezone || 'UTC',
      sort,
      page,
      limit: 12
    };

    api.exploreNews(params, controller.signal)
      .then((data) => setResult(data))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [country, category, language, dateMode, debouncedPublisher, debouncedQuery, from, to, today, preferences.timezone, sort, page, reloadTick]);

  function resetAll() {
    setQuery('');
    setCountry('ALL');
    setCategory('All');
    setPublisher('');
    setLanguage('all');
    setDateMode('published');
    setFrom('');
    setTo('');
    setSort('latest');
    setPage(1);
  }

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><Search size={13} /> Advanced Global Search</p>
          <h1>Search Live &amp; Historical Intelligence</h1>
          <p>
            Combine country, date range, publication vs. event occurrence mode, category, publisher, language, and keywords. All filters persist in the URL so any search can be bookmarked or shared.
          </p>
          <div style={{ marginTop: 14 }}>
            <CountrySelector value={country} onChange={(opt) => { setCountry(opt.code); setPage(1); }} />
          </div>
        </div>

        <div className="toolbar-card search-toolbar-grid">
          <div className="toolbar-field search-keyword-field">
            <label htmlFor="search-input">Keywords</label>
            <input
              id="search-input"
              className="input-control"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Topic, incident, city, or headline…"
            />
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-publisher">Publisher</label>
            <input
              id="search-publisher"
              className="input-control"
              value={publisher}
              onChange={(e) => { setPublisher(e.target.value); setPage(1); }}
              placeholder="e.g. BBC, The Hindu…"
            />
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-category">Category</label>
            <select id="search-category" className="input-control" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
              {categories.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-lang">Language</label>
            <select id="search-lang" className="input-control" value={language} onChange={(e) => { setLanguage(e.target.value); setPage(1); }}>
              <option value="all">All Languages</option>
              <option value="en">English (en)</option>
              <option value="hi">Hindi (hi)</option>
              <option value="fr">French (fr)</option>
              <option value="de">German (de)</option>
              <option value="es">Spanish (es)</option>
              <option value="ar">Arabic (ar)</option>
              <option value="ja">Japanese (ja)</option>
            </select>
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-date-mode">Date Mode</label>
            <select id="search-date-mode" className="input-control" value={dateMode} onChange={(e) => { setDateMode(e.target.value); setPage(1); }}>
              <option value="published">Published News Date</option>
              <option value="event">Event Occurrence Date</option>
            </select>
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-from">From Date</label>
            <input id="search-from" type="date" max={to || today} className="input-control" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-to">To Date</label>
            <input id="search-to" type="date" min={from || undefined} max={today} className="input-control" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </div>

          <div className="toolbar-field">
            <label htmlFor="search-sort">Sort By</label>
            <select id="search-sort" className="input-control" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
              <option value="latest">Latest First</option>
              <option value="oldest">Oldest First</option>
              <option value="trending">Trending First</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            {loading ? 'Searching…' : `Found ${result.pagination?.total || 0} result${result.pagination?.total === 1 ? '' : 's'}`}
            {result.provider ? ` · Source: ${result.provider}` : ''}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={resetAll}>
            Reset All Filters
          </button>
        </div>

        {loading ? (
          <LoadingGrid count={6} />
        ) : error ? (
          <ErrorBanner message={error} onRetry={() => setReloadTick((t) => t + 1)} />
        ) : (result.articles || []).length === 0 ? (
          <>
            <ResponseStatePanel
              responseState={result.responseState}
              message={result.message}
              providerDiagnostics={result.providerDiagnostics}
              onRetry={() => setReloadTick((t) => t + 1)}
              onReset={resetAll}
            />
            <AIResearchPanel
              country={country}
              from={from || undefined}
              to={to || undefined}
              dateMode={dateMode}
              category={category}
              query={debouncedQuery.trim()}
              onArticlePublished={() => setReloadTick((t) => t + 1)}
            />
          </>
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
      </div>
    </PageTransition>
  );
}
