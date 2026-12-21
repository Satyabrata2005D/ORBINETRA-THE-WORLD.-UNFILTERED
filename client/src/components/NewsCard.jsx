import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUpRight, Bookmark, BookmarkCheck, CalendarClock, MapPin, Share2 } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { FALLBACK_ARTICLE_IMG, decodeHtmlEntities, formatDateTime, safeExternalUrl, timeAgo } from '../utils/formatters.js';

function formatEventIso(dateVal, tz = 'UTC') {
  if (!dateVal) return '';
  try {
    return new Intl.DateTimeFormat('en', {
      timeZone: tz,
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(new Date(dateVal));
  } catch {
    return String(dateVal).slice(0, 10);
  }
}

export default function NewsCard({ article, index = 0, variant = 'standard', isHistorical = false, dateMode = 'published' }) {
  const { isSaved, toggleBookmark, notify, preferences, effectiveReducedMotion } = useApp();
  const [imgSrc, setImgSrc] = useState(article.imageUrl || FALLBACK_ARTICLE_IMG);
  useEffect(() => {
    setImgSrc(article.imageUrl || FALLBACK_ARTICLE_IMG);
  }, [article.imageUrl, article.slug, article._id]);
  const saved = isSaved(article);
  const detailPath = `/article/${encodeURIComponent(article.slug || article._id)}`;
  const titleText = decodeHtmlEntities(article.title);
  const excerptText = decodeHtmlEntities(article.excerpt);
  const publisherUrl = safeExternalUrl(article.source?.url);

  async function handleShare(event) {
    event.preventDefault();
    event.stopPropagation();
    const shareUrl = `${window.location.origin}${detailPath}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: article.title, text: article.excerpt, url: shareUrl });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        notify('Article link copied to clipboard.');
      }
    } catch {
      // Cancelled
    }
  }

  const loc = article.incidentLocation;
  const locationLabel = loc?.city
    ? [loc.city, loc.state, loc.countryCode].filter(Boolean).join(', ')
    : (article.country?.code || '');

  const hasEventDate = Boolean(article.eventOccurredAt && article.eventDateConfidence && article.eventDateConfidence !== 'unknown');
  const cardClass = `news-card ${variant === 'compact' ? 'news-card-compact' : ''} ${variant === 'featured' ? 'news-card-featured' : ''}`;
  const Wrapper = effectiveReducedMotion ? 'article' : motion.article;
  const motionProps = effectiveReducedMotion
    ? {}
    : {
      initial: { opacity: 0, y: 14 },
      whileInView: { opacity: 1, y: 0 },
      viewport: { once: true, amount: 0.08 },
      transition: { duration: 0.34, delay: Math.min(index, 6) * 0.045, ease: [0.22, 1, 0.36, 1] }
    };

  return (
    <Wrapper className={cardClass} {...motionProps}>
      <div className="news-card-media">
        <Link to={detailPath} state={{ article }} aria-label={`Read ${article.title}`}>
          <img
            src={imgSrc}
            alt={article.title}
            loading="lazy"
            onError={() => {
              if (imgSrc !== FALLBACK_ARTICLE_IMG) setImgSrc(FALLBACK_ARTICLE_IMG);
            }}
          />
        </Link>
        <div className="news-card-badges">
          <div className="badge-group">
            {!isHistorical && (article.breaking || article.category === 'Breaking') && (
              <span className="cat-badge breaking">Breaking</span>
            )}
            {isHistorical && (
              <span className="cat-badge" style={{ background: 'rgba(12, 59, 46, 0.9)' }}>Historical Archive</span>
            )}
            {article.aiAssisted && (
              <span className="cat-badge" style={{ background: 'rgba(14, 116, 144, 0.92)' }}>AI-Assisted Summary</span>
            )}
            {article.imageOrigin === 'ai_generated_illustration' && (
              <span className="cat-badge" style={{ background: 'rgba(91, 33, 182, 0.9)' }}>AI Illustration</span>
            )}
            <span className="cat-badge">{article.category}</span>
            {locationLabel && (
              <span className="cat-badge country" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <MapPin size={10} /> {locationLabel}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="card-action-btn"
              onClick={handleShare}
              aria-label={`Share ${article.title}`}
              title="Share article"
            >
              <Share2 size={14} />
            </button>
            <button
              type="button"
              className={`card-action-btn ${saved ? 'saved' : ''}`}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toggleBookmark(article);
              }}
              aria-label={saved ? `Remove ${article.title} from saved articles` : `Bookmark ${article.title}`}
              title={saved ? 'Saved' : 'Save article'}
            >
              {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
            </button>
          </div>
        </div>
      </div>

      <div className="news-card-body">
        <div className="news-meta">
          <span>SOURCE: {article.source?.name || 'Global Publisher'}</span>
          <span className="news-meta-dot" aria-hidden="true" />
          <time dateTime={article.publishedAt} title={`Published: ${formatDateTime(article.publishedAt, preferences.timezone)}`}>
            PUBLISHED: {isHistorical ? formatEventIso(article.publishedAt, preferences.timezone) : timeAgo(article.publishedAt)}
          </time>
          {article.provider?.name && (
            <>
              <span className="news-meta-dot" aria-hidden="true" />
              <span>{article.provider.name}</span>
            </>
          )}
        </div>

        {(hasEventDate || dateMode === 'event' || isHistorical) && (
          <div style={{ fontSize: 11, color: hasEventDate ? 'var(--emerald-mid)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5, marginBottom: 8, fontFamily: 'var(--font-mono)' }}>
            <CalendarClock size={12} />
            {hasEventDate
              ? `EVENT DATE (${article.eventDateConfidence.toUpperCase()}): ${formatEventIso(article.eventOccurredAt, preferences.timezone)}`
              : 'EVENT DATE: UNCONFIRMED BY SOURCE'}
          </div>
        )}

        {article.aiAssisted && (
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
            {article.aiDisclosure || 'AI-assisted summary based on cited published sources.'}
          </div>
        )}

        <h3 className="news-card-title">
          <Link to={detailPath} state={{ article }}>{titleText}</Link>
        </h3>

        {variant !== 'compact' && (
          <p className="news-card-excerpt">{excerptText}</p>
        )}

        <div className="news-card-footer">
          <Link to={detailPath} state={{ article }} className="read-link">
            Read story <ArrowUpRight size={14} />
          </Link>
          {publisherUrl && article.source?.url !== 'https://example.com' && (
            <a
              href={publisherUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 11, color: 'var(--text-muted)' }}
            >
              Original Publisher ↗
            </a>
          )}
        </div>
      </div>
    </Wrapper>
  );
}
