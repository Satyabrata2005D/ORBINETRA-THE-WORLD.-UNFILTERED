import { AlertTriangle, CalendarOff, ChevronLeft, ChevronRight, Lock, SearchX, ServerCrash } from 'lucide-react';

export function LoadingGrid({ count = 6 }) {
  return (
    <div className="cards-grid" aria-busy="true" aria-label="Loading articles">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="skeleton-card" />
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon = SearchX, title = 'No stories found', message, actionLabel, onAction }) {
  return (
    <div className="state-panel">
      <Icon size={28} />
      <h3 style={{ margin: 0, fontSize: 24 }}>{title}</h3>
      {message && <p>{message}</p>}
      {actionLabel && onAction && (
        <button type="button" className="btn btn-primary btn-sm" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }) {
  return (
    <div className="state-panel" role="alert">
      <AlertTriangle size={28} />
      <h3 style={{ margin: 0, fontSize: 22 }}>Could not load this feed</h3>
      <p>{message || 'Please check your connection and try again.'}</p>
      {onRetry && (
        <button type="button" className="btn btn-accent btn-sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * Distinguishes the four distinct empty/failure cases required for honest historical search:
 * A) SUCCESS_NO_RESULTS (search succeeded with 0 matching records)
 * B) PROVIDER_UNAVAILABLE (external provider unreachable)
 * C) PLAN_RESTRICTION / OUTSIDE_ARCHIVE_WINDOW (selected date outside active plan or 10-year window)
 * D) AUTHENTICATION_ERROR / RATE_LIMITED / PROVIDER_QUOTA_EXCEEDED (credentials/quota blocked)
 */
export function ResponseStatePanel({
  responseState,
  message,
  providerDiagnostics = [],
  onRetry,
  onReset,
  secondaryActionLabel,
  onSecondaryAction
}) {
  let Icon = SearchX;
  let title = 'No matching news found';
  let badgeLabel = responseState || 'SUCCESS_NO_RESULTS';

  if (responseState === 'PLAN_RESTRICTION' || responseState === 'OUTSIDE_ARCHIVE_WINDOW') {
    Icon = CalendarOff;
    if (responseState === 'OUTSIDE_ARCHIVE_WINDOW') {
      title = 'Date outside rolling 10-year archive window';
    } else if (message && message.includes('NEWSAPI_AI_API_KEY')) {
      title = 'Historical archive provider is not connected';
    } else {
      title = 'Historical date restricted by connected provider plan';
    }
  } else if (responseState === 'AUTHENTICATION_ERROR' || responseState === 'RATE_LIMITED' || responseState === 'PROVIDER_QUOTA_EXCEEDED') {
    Icon = Lock;
    title = responseState === 'AUTHENTICATION_ERROR'
      ? 'Provider authentication failed'
      : 'Provider rate limit or quota reached';
  } else if (responseState === 'PROVIDER_UNAVAILABLE' || responseState === 'INTERNAL_SERVER_ERROR') {
    Icon = ServerCrash;
    title = 'Historical news retrieval is temporarily unavailable';
  }

  const failingDiagnostics = (providerDiagnostics || []).filter(
    (d) => d.state && !['SUCCESS_WITH_RESULTS', 'SUCCESS_NO_RESULTS'].includes(d.state)
  );

  return (
    <div className="state-panel" role={responseState === 'SUCCESS_NO_RESULTS' ? 'status' : 'alert'}>
      <Icon size={30} />
      <span className="status-chip off" style={{ marginTop: 4 }}>{badgeLabel}</span>
      <h3 style={{ margin: '4px 0 0', fontSize: 23 }}>{title}</h3>
      {message && <p>{message}</p>}

      {failingDiagnostics.length > 0 && (
        <div style={{ textAlign: 'left', width: 'min(680px, 100%)', background: 'var(--bg-surface-alt)', padding: '12px 14px', borderRadius: 10, fontSize: 12, color: 'var(--text-secondary)', display: 'grid', gap: 6 }}>
          <strong style={{ color: 'var(--text-primary)' }}>Provider Diagnostics:</strong>
          {failingDiagnostics.map((d, idx) => (
            <div key={`${d.providerId}-${idx}`}>
              <code>{d.providerName}</code> · HTTP {d.statusCode} · <strong>{d.state}</strong>: {d.message}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
        {onRetry && (
          <button type="button" className="btn btn-accent btn-sm" onClick={onRetry}>
            Retry Search
          </button>
        )}
        {secondaryActionLabel && onSecondaryAction && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onSecondaryAction}>
            {secondaryActionLabel}
          </button>
        )}
        {onReset && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>
            Return to Latest News
          </button>
        )}
      </div>
    </div>
  );
}

export function Pagination({ page, pages, onPageChange }) {
  if (!pages || pages <= 1) return null;
  return (
    <nav className="pagination-bar" aria-label="Pagination">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeft size={15} /> Previous
      </button>
      <span className="pagination-info">Page {page} of {pages}</span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={page >= pages}
        onClick={() => onPageChange(page + 1)}
      >
        Next <ChevronRight size={15} />
      </button>
    </nav>
  );
}
