import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Radio, Database, AlertCircle } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';
import { formatDateTime, timeAgo } from '../utils/formatters.js';

export default function LiveStatusBar({ onRefreshed, label = 'Global Synchronization' }) {
  const { notify, preferences, user } = useApp();
  const isStaff = Boolean(user && ['editor', 'admin'].includes(user.role));
  const [status, setStatus] = useState(null);
  const [providers, setProviders] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadStatus = useCallback(() => {
    const controller = new AbortController();
    Promise.all([
      api.getSyncStatus(controller.signal).catch(() => null),
      api.getProvidersStatus(controller.signal).catch(() => ({ providers: [] }))
    ]).then(([syncData, provData]) => {
      if (syncData) setStatus(syncData);
      if (provData?.providers) setProviders(provData.providers);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => loadStatus(), [loadStatus]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.EventSource !== 'function') return undefined;
    const base = import.meta.env.VITE_API_URL || '';
    const es = new window.EventSource(`${base}/api/news/stream`, { withCredentials: true });
    const handleSync = () => {
      loadStatus();
    };
    es.addEventListener('sync', handleSync);
    es.onerror = () => {
      // Browser EventSource retries automatically; non-fatal if disconnected
    };
    return () => {
      es.removeEventListener('sync', handleSync);
      es.close();
    };
  }, [loadStatus]);

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await api.refreshNews();
      const inserted = res?.job?.insertedCount ?? 0;
      const skipped = res?.job?.skippedDuplicates ?? 0;
      notify(`Synchronized: +${inserted} new articles (${skipped} duplicates prevented).`);
      loadStatus();
      onRefreshed?.(res);
    } catch (error) {
      notify(error.message || 'Refresh unavailable right now.', true);
    } finally {
      setRefreshing(false);
    }
  }

  const isLive = Boolean(status?.liveDataAvailable && status?.databaseConnected);
  const activeProviders = providers.filter((p) => p.status && p.status !== 'unconfigured');
  const erProvider = providers.find((p) => p.providerId === 'eventregistry');
  const hasTokens = isStaff && (typeof erProvider?.availableTokens === 'number' || typeof erProvider?.usedTokens === 'number');

  return (
    <div className="live-status-bar" role="region" aria-label="Live news synchronization status">
      <div className="live-status-left">
        <span className={`status-chip ${isLive ? 'live' : 'off'}`}>
          {isLive ? <Radio size={12} /> : <AlertCircle size={12} />}
          {isLive ? 'LIVE DATA' : 'SYNC UNAVAILABLE'}
        </span>

        <span className="status-meta">
          <Database size={13} />
          <span>{label}:</span>
          <strong>{status?.totalArticles ?? 0}</strong> stored articles
        </span>

        {status?.lastUpdatedAt && (
          <span className="status-meta" title={formatDateTime(status.lastUpdatedAt, preferences.timezone)}>
            LAST UPDATED: <strong>{timeAgo(status.lastUpdatedAt)}</strong>
          </span>
        )}

        <span className="status-meta">
          Providers: <strong>{activeProviders.length}</strong> active
          {activeProviders.length > 0 && ` (${activeProviders.map((p) => p.providerId.toUpperCase()).join(', ')})`}
        </span>

        {hasTokens && (
          <span className="status-meta">
            NewsAPI.ai Tokens: <strong>{erProvider.availableTokens ?? '—'}</strong> available
            {typeof erProvider.usedTokens === 'number' ? ` (${erProvider.usedTokens} used)` : ''}
          </span>
        )}
      </div>

      {isStaff && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={handleRefresh}
          disabled={refreshing}
        >
          <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          {refreshing ? 'Refreshing…' : 'Refresh News'}
        </button>
      )}
    </div>
  );
}
