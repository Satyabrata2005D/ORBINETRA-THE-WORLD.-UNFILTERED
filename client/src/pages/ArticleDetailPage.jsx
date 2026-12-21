import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, BookmarkCheck, ExternalLink, Globe2, MapPin, Share2, ShieldAlert } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { FALLBACK_ARTICLE_IMG, formatDateTime, safeExternalUrl } from '../utils/formatters.js';
import NewsCard from '../components/NewsCard.jsx';
import PageTransition from '../components/PageTransition.jsx';
import { EmptyState, ErrorBanner, LoadingGrid } from '../components/StateViews.jsx';

export default function ArticleDetailPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const stateArticle = location.state?.article || null;

  const { isSaved, toggleBookmark, notify, preferences } = useApp();
  const [article, setArticle] = useState(stateArticle);
  const [related, setRelated] = useState([]);
  const [verifBundle, setVerifBundle] = useState(null);
  const [loading, setLoading] = useState(!stateArticle);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [imgSrc, setImgSrc] = useState(stateArticle?.imageUrl || FALLBACK_ARTICLE_IMG);

  useDocumentTitle(article?.title || 'Article Details', article?.excerpt, {
    type: 'article',
    image: article?.imageUrl || '',
    robots: article ? 'index, follow' : 'noindex, nofollow',
    structuredData: article ? {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: article.title,
      description: article.excerpt || '',
      datePublished: article.publishedAt,
      dateModified: article.updatedAt || article.publishedAt,
      image: article.imageUrl ? [article.imageUrl] : undefined,
      author: [{
        '@type': article.author ? 'Person' : 'Organization',
        name: article.author || article.source?.name || 'ORBINETRA'
      }],
      publisher: {
        '@type': 'Organization',
        name: 'ORBINETRA — THE WORLD. UNFILTERED.'
      }
    } : null
  });

  useEffect(() => {
    const controller = new AbortController();
    setVerifBundle(null);
    setRelated([]);
    setError('');
    if (stateArticle && (stateArticle.slug === slug || stateArticle._id === slug)) {
      setArticle(stateArticle);
      setImgSrc(stateArticle.imageUrl || FALLBACK_ARTICLE_IMG);
      setLoading(false);
    } else {
      setArticle(null);
      setImgSrc(FALLBACK_ARTICLE_IMG);
      setLoading(true);
    }

    api.getArticle(slug, controller.signal)
      .then((data) => {
        if (data?.article) {
          setArticle(data.article);
          setRelated(data.article.relatedArticles || []);
          setImgSrc(data.article.imageUrl || FALLBACK_ARTICLE_IMG);
          api.getArticleVerification(data.article._id || data.article.slug, controller.signal)
            .then((v) => setVerifBundle(v))
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        if (err.status === 404) {
          setArticle(null);
        } else if (!stateArticle) {
          setError(err.message || 'Could not load this article.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [slug, stateArticle, reloadTick]);

  async function handleShare() {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: article.title, text: article.excerpt, url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        notify('Article link copied to clipboard.');
      }
    } catch {
      // Cancelled
    }
  }

  if (loading) {
    return (
      <div className="container" style={{ paddingTop: 40 }}>
        <LoadingGrid count={3} />
      </div>
    );
  }

  if (error && !article) {
    return (
      <div className="container" style={{ paddingTop: 40 }}>
        <ErrorBanner message={error} onRetry={() => setReloadTick((t) => t + 1)} />
      </div>
    );
  }

  if (!article) {
    return (
      <div className="container" style={{ paddingTop: 40 }}>
        <EmptyState
          title="Article not found"
          message="This story could not be found in the synchronized database."
          actionLabel="Back to Feed"
          onAction={() => navigate('/latest')}
        />
      </div>
    );
  }

  const saved = isSaved(article);
  const publisherUrl = safeExternalUrl(article.source?.url);
  const loc = article.incidentLocation;
  const locationText = loc?.city
    ? [loc.city, loc.state, loc.countryName].filter(Boolean).join(', ')
    : article.country?.name;

  return (
    <PageTransition>
      <div className="container">
        <article className="article-detail-shell">
          <Link to="/latest" className="btn btn-ghost btn-sm" style={{ marginBottom: 18 }}>
            <ArrowLeft size={14} /> Back to feed
          </Link>

          <div className="badge-group" style={{ marginBottom: 14 }}>
            <span className="cat-badge">{article.category}</span>
            {article.country?.name && (
              <span className="cat-badge country">
                <Globe2 size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                {article.country.name}
              </span>
            )}
            {locationText && locationText !== article.country?.name && (
              <span className="cat-badge" style={{ background: 'var(--emerald-deep)' }}>
                <MapPin size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                {locationText}
              </span>
            )}
            {article.aiAssisted && (
              <span className="cat-badge" style={{ background: '#0e7490' }}>
                AI-Assisted Summary
              </span>
            )}
            {article.evidenceClassification && (
              <span className="cat-badge" style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)' }}>
                {article.evidenceClassification.replace(/_/g, ' ')}
              </span>
            )}
          </div>

          <h1 style={{ fontSize: 'clamp(30px, 4.2vw, 48px)', lineHeight: 1.08, marginBottom: 14 }}>
            {article.title}
          </h1>

          <div className="news-meta" style={{ fontSize: 11, marginBottom: 18 }}>
            <span>By {article.author || 'Staff Desk'}</span>
            <span className="news-meta-dot" />
            <span>SOURCE: {article.source?.name || 'Global Publisher'}</span>
            <span className="news-meta-dot" />
            <time dateTime={article.publishedAt}>PUBLISHED: {formatDateTime(article.publishedAt, preferences.timezone)}</time>
            <span className="news-meta-dot" />
            <span>
              EVENT DATE:{' '}
              {article.eventOccurredAt && article.eventDateConfidence && article.eventDateConfidence !== 'unknown'
                ? `${formatDateTime(article.eventOccurredAt, preferences.timezone)} (${article.eventDateConfidence})`
                : 'Unconfirmed'}
            </span>
            {article.lastSyncedAt && (
              <>
                <span className="news-meta-dot" />
                <span>RETRIEVED: {formatDateTime(article.lastSyncedAt, preferences.timezone)}</span>
              </>
            )}
            {article.provider?.name && (
              <>
                <span className="news-meta-dot" />
                <span>Provider: {article.provider.name}</span>
              </>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className={`btn btn-sm ${saved ? 'btn-primary' : 'btn-ghost'}`} onClick={() => toggleBookmark(article)}>
              {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
              {saved ? 'Saved to Reading List' : 'Save Story'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleShare}>
              <Share2 size={15} /> Share
            </button>
            {publisherUrl && (
              <a href={publisherUrl} target="_blank" rel="noopener noreferrer" className="btn btn-accent btn-sm">
                Read Full Article at {article.source?.name || 'Publisher'} <ExternalLink size={14} />
              </a>
            )}
          </div>

          <div className="article-cover">
            <img
              src={imgSrc}
              alt={article.title}
              onError={() => {
                if (imgSrc !== FALLBACK_ARTICLE_IMG) setImgSrc(FALLBACK_ARTICLE_IMG);
              }}
            />
            {article.imageOrigin === 'ai_generated_illustration' && (
              <div style={{ padding: '8px 14px', fontSize: 12, background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-subtle)' }}>
                <strong>Visual Label:</strong> {article.imageLabel || 'AI-generated illustration — not an actual photograph of the incident.'}
              </div>
            )}
          </div>

          {article.aiAssisted && (
            <div className="mode-notice" style={{ marginBottom: 18 }}>
              <ShieldAlert size={16} color="var(--emerald-mid)" />
              <span>
                <strong>Disclosure:</strong> {article.aiDisclosure || 'AI-assisted summary based on cited published sources.'}
                {article.verificationStatus ? ` · Verification status: ${article.verificationStatus.toUpperCase()}` : ''}
                {article.lastVerifiedAt ? ` · Last verified: ${formatDateTime(article.lastVerifiedAt, preferences.timezone)}` : ''}
              </span>
            </div>
          )}

          <div className="article-prose">
            <p className="lead">{article.excerpt}</p>
            {article.content && article.content !== article.excerpt && <p>{article.content}</p>}
          </div>

          <div className="attribution-box">
            <div style={{ maxWidth: 620 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <ShieldAlert size={16} color="var(--accent-coral)" /> Source Attribution &amp; Editorial Transparency
              </strong>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55, display: 'block' }}>
                Retrieved from <strong>{article.provider?.name || 'Configured Feed'}</strong> and attributed to{' '}
                <strong>{article.source?.name || 'Original Publisher'}</strong>
                {article.publisherCountry ? ` (Publisher country: ${article.publisherCountry})` : ''}.
                {article.aiAssisted
                  ? ' This AI-assisted summary synthesizes only the cited published records listed below and is NOT original on-the-ground eyewitness reporting.'
                  : ' Source authenticity confirms the origin of this record from the publisher\'s feed; individual claims have not been independently fact-checked by ORBINETRA.'}
              </span>
            </div>
            {publisherUrl && (
              <a href={publisherUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                Visit Original Publisher <ExternalLink size={14} />
              </a>
            )}
          </div>

          {(verifBundle?.verification || verifBundle?.evidence?.length > 0 || article.sourceUrls?.length > 0) && (
            <div className="panel-card" style={{ marginTop: 20, padding: 20 }}>
              <strong style={{ fontSize: 15, display: 'block', marginBottom: 10 }}>
                Supporting Sources &amp; Verification Record
              </strong>
              {verifBundle?.verification && (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12, lineHeight: 1.6 }}>
                  Verdict: <strong>{verifBundle.verification.verdict}</strong> · Independent sources:{' '}
                  <strong>{verifBundle.verification.uniqueIndependentSources}</strong> (Tier A: {verifBundle.verification.tierCounts?.A || 0}, B: {verifBundle.verification.tierCounts?.B || 0}, C: {verifBundle.verification.tierCounts?.C || 0})
                  {verifBundle.verification.contradictions?.length > 0 && (
                    <div style={{ color: 'var(--accent-coral)', marginTop: 4 }}>
                      Disputed / conflicting reporting: {verifBundle.verification.contradictions.join(' | ')}
                    </div>
                  )}
                </div>
              )}
              {verifBundle?.evidence?.length > 0 ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  {verifBundle.evidence.map((ev) => {
                    const safeEvUrl = safeExternalUrl(ev.sourceUrl);
                    return (
                      <div key={`${ev.researchProvider}-${ev.canonicalUrl}`} style={{ padding: 10, borderRadius: 8, background: 'var(--bg-surface-alt)', fontSize: 12.5 }}>
                        <span className={`status-chip ${ev.qualityTier === 'A' || ev.qualityTier === 'B' ? 'live' : 'off'}`} style={{ marginRight: 8 }}>
                          TIER {ev.qualityTier}
                        </span>
                        <strong>{ev.publisherName}</strong>{' '}
                        {safeEvUrl ? (
                          <a href={safeEvUrl} target="_blank" rel="noopener noreferrer" className="read-link" style={{ marginLeft: 6 }}>
                            {ev.title} <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span style={{ marginLeft: 6 }}>{ev.title}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, display: 'grid', gap: 4 }}>
                  {(article.sourceUrls || []).map((url) => {
                    const safeUrl = safeExternalUrl(url);
                    if (!safeUrl) return null;
                    return (
                      <li key={url}><a href={safeUrl} target="_blank" rel="noopener noreferrer" className="read-link">{safeUrl} <ExternalLink size={11} /></a></li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </article>

        {related.length > 0 && (
          <section className="page-section" style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 28 }}>
            <div className="section-header">
              <div>
                <p className="eyebrow">Continue Reading</p>
                <h2>Related Stories</h2>
              </div>
            </div>
            <div className="cards-grid">
              {related.map((item) => (
                <NewsCard key={item._id || item.slug} article={item} />
              ))}
            </div>
          </section>
        )}
      </div>
    </PageTransition>
  );
}
