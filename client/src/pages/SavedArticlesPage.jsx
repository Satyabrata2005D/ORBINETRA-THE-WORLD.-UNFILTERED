import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import NewsCard from '../components/NewsCard.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { EmptyState, LoadingGrid } from '../components/StateViews.jsx';

export default function SavedArticlesPage() {
  useDocumentTitle('Saved Articles', 'Your personal reading list across global news desks.', { robots: 'noindex, nofollow' });
  const navigate = useNavigate();
  const { savedArticles, user, authReady, setAuthModal } = useApp();
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return savedArticles;
    return savedArticles.filter((a) =>
      `${a.title} ${a.category} ${a.source?.name || ''}`.toLowerCase().includes(q)
    );
  }, [savedArticles, filter]);

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><Bookmark size={13} /> Reading List</p>
          <h1>Saved Articles</h1>
          <p>
            {user
              ? `Synced with your ${user.name} account and available in this browser.`
              : 'Stored locally in your browser. Sign in to sync your saved stories across devices.'}
          </p>
        </div>

        {authReady && !user && (
          <div className="mode-notice">
            <span>Sign in or create an account to persist bookmarks in MongoDB.</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAuthModal('login')}>
              Sign in / Register
            </button>
          </div>
        )}

        {savedArticles.length > 0 && (
          <div className="toolbar-card">
            <div className="toolbar-field">
              <label htmlFor="saved-filter">Filter Saved Stories</label>
              <input
                id="saved-filter"
                className="input-control"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search saved headlines…"
              />
            </div>
          </div>
        )}

        {!authReady ? (
          <LoadingGrid count={3} />
        ) : savedArticles.length === 0 ? (
          <EmptyState
            icon={Bookmark}
            title="No saved articles yet"
            message="Tap the bookmark icon on any story card to keep it in your reading list."
            actionLabel="Browse Latest News"
            onAction={() => navigate('/latest')}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No saved stories match your filter"
            message="Clear the filter box to see all saved articles."
            actionLabel="Clear Filter"
            onAction={() => setFilter('')}
          />
        ) : (
          <div className="cards-grid">
            {filtered.map((article) => (
              <NewsCard key={article._id || article.slug} article={article} />
            ))}
          </div>
        )}
      </div>
    </PageTransition>
  );
}
