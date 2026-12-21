import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { api } from '../services/api.js';
import { allCategoryMeta } from '../data.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import LiveStatusBar from '../components/LiveStatusBar.jsx';
import NewsCard from '../components/NewsCard.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { EmptyState, ErrorBanner, LoadingGrid, Pagination } from '../components/StateViews.jsx';

function normalizeCategory(slug) {
  if (!slug) return null;
  const match = Object.keys(allCategoryMeta).find((k) => k.toLowerCase() === slug.toLowerCase());
  return match || null;
}

export default function CategoryFeedPage({ forcedCategory }) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const matchedSlug = slug ? normalizeCategory(slug) : null;
  const unknownCategory = Boolean(!forcedCategory && slug && !matchedSlug);
  const category = forcedCategory || matchedSlug || 'Latest';
  const meta = unknownCategory
    ? { label: `Section Not Found (${slug})`, description: 'The requested news desk does not exist.' }
    : (allCategoryMeta[category] || {
      label: 'Latest News',
      description: 'Chronological global dispatches across every ORBINETRA desk.'
    });

  useDocumentTitle(meta.label, meta.description);

  const [articles, setArticles] = useState([]);
  const [sort, setSort] = useState('latest');
  const [pageState, setPageState] = useState({ category, page: 1 });
  const page = pageState.category === category ? pageState.page : 1;
  const setPage = useCallback((nextPage) => setPageState({ category, page: nextPage }), [category]);

  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [mode, setMode] = useState('unavailable');
  const [statusMessage, setStatusMessage] = useState('');
  const [loading, setLoading] = useState(!unknownCategory);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const triggerReload = useCallback(() => setReloadTick((t) => t + 1), []);

  useEffect(() => {
    if (unknownCategory) {
      setLoading(false);
      setArticles([]);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');

    const params = {
      category: category === 'Latest' ? 'All' : category,
      breaking: category === 'Breaking' ? 'true' : undefined,
      sort,
      page,
      limit: 12
    };

    api.getArticles(params, controller.signal)
      .then((data) => {
        setArticles(data.articles || []);
        setPagination(data.pagination || { page: 1, pages: 1, total: 0 });
        setMode(data.mode || 'unavailable');
        setStatusMessage(data.message || '');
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
  }, [category, unknownCategory, sort, page, reloadTick]);

  return (
    <PageTransition>
      <div className="container" style={{ paddingTop: 22 }}>
        <LiveStatusBar onRefreshed={triggerReload} label={meta.label} />

        <div className="page-hero" style={{ paddingTop: 12 }}>
          <p className="eyebrow">ORBINETRA Desk · {mode === 'live' ? 'LIVE DATA' : 'UNAVAILABLE'}</p>
          <h1>{meta.label}</h1>
          <p>{meta.description}</p>
        </div>

        {unknownCategory ? (
          <EmptyState
            title="Unknown news desk"
            message={`No ORBINETRA section matches "${slug}".`}
            actionLabel="Browse Latest News"
            onAction={() => navigate('/latest')}
          />
        ) : (
          <>
            <div className="section-header">
              <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Showing {articles.length} of {pagination.total || articles.length} stories
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => { setSort((s) => (s === 'latest' ? 'trending' : 'latest')); setPage(1); }}
              >
                <Sparkles size={14} /> {sort === 'latest' ? 'Latest First' : 'Trending First'}
              </button>
            </div>

            {loading ? (
              <LoadingGrid count={6} />
            ) : error ? (
              <ErrorBanner message={error} onRetry={triggerReload} />
            ) : articles.length === 0 ? (
              <EmptyState
                title={`No ${meta.label.toLowerCase()} articles currently synced`}
                message={statusMessage || 'Click Refresh News above to fetch the latest publisher feeds.'}
              />
            ) : (
              <>
                <div className="cards-grid">
                  {articles.map((article) => (
                    <NewsCard key={article._id || article.slug} article={article} />
                  ))}
                </div>
                <Pagination page={pagination.page} pages={pagination.pages} onPageChange={setPage} />
              </>
            )}
          </>
        )}
      </div>
    </PageTransition>
  );
}
