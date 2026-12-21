import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, RefreshCw, RotateCcw } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';

import { getTodayIsoInTz, isValidIsoDate } from '../utils/formatters.js';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function computeDefaultTenYearCutoff(todayIso) {
  const [y, m, d] = todayIso.split('-').map(Number);
  return `${y - 10}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function formatReadableIsoDate(isoDate) {
  if (!isValidIsoDate(isoDate)) return String(isoDate || '');
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(dt);
}

export default function DateFilterBar({
  country = 'ALL',
  preset = 'today',
  date,
  from,
  to,
  dateMode = 'published',
  onPresetChange,
  onDateChange,
  onRangeChange,
  onDateModeChange,
  onReset,
  onRefreshDate,
  refreshingDate = false,
  showRangeOption = true
}) {
  const { preferences } = useApp();
  const tz = preferences.timezone || 'UTC';
  const todayIso = getTodayIsoInTz(tz);
  const defaultCutoff = computeDefaultTenYearCutoff(todayIso);
  const activeDate = isValidIsoDate(date) ? date : todayIso;

  const [calendarOpen, setCalendarOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => activeDate.slice(0, 7));
  const [availability, setAvailability] = useState({ dateMap: {}, tenYearCutoff: defaultCutoff });
  const popRef = useRef(null);

  const tenYearCutoff = availability.tenYearCutoff || defaultCutoff;
  const minMonth = tenYearCutoff.slice(0, 7);
  const maxMonth = todayIso.slice(0, 7);

  useEffect(() => {
    setViewMonth(activeDate.slice(0, 7));
  }, [activeDate]);

  useEffect(() => {
    const controller = new AbortController();
    api.getDateAvailability({ country, tz, month: viewMonth }, controller.signal)
      .then((data) => setAvailability(data || { dateMap: {}, tenYearCutoff: defaultCutoff }))
      .catch(() => {});
    return () => controller.abort();
  }, [country, tz, viewMonth, defaultCutoff]);

  useEffect(() => {
    if (!calendarOpen) return undefined;
    const onOutside = (event) => {
      if (popRef.current && !popRef.current.contains(event.target)) {
        setCalendarOpen(false);
      }
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setCalendarOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [calendarOpen]);

  const calendarDays = useMemo(() => {
    const [year, month] = viewMonth.split('-').map(Number);
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
    for (let day = 1; day <= totalDays; day += 1) {
      const iso = `${viewMonth}-${String(day).padStart(2, '0')}`;
      cells.push(iso);
    }
    return cells;
  }, [viewMonth]);

  const [viewYearNum, viewMonthNum] = viewMonth.split('-').map(Number);
  const minYear = Number(tenYearCutoff.slice(0, 4));
  const maxYear = Number(todayIso.slice(0, 4));
  const yearOptions = useMemo(() => {
    const list = [];
    for (let y = maxYear; y >= minYear; y -= 1) list.push(y);
    return list;
  }, [minYear, maxYear]);

  function shiftMonth(delta) {
    const [y, m] = viewMonth.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
    const nextYm = dt.toISOString().slice(0, 7);
    if (nextYm >= minMonth && nextYm <= maxMonth) setViewMonth(nextYm);
  }

  const presets = [
    { id: 'today', label: 'Today' },
    { id: 'yesterday', label: 'Yesterday' },
    { id: '7d', label: 'Last 7 Days' },
    { id: '30d', label: 'Last 30 Days' },
    { id: 'custom', label: 'Custom Date' },
    ...(showRangeOption ? [{ id: 'range', label: 'Date Range' }] : [])
  ];

  return (
    <div className="date-filter-panel">
      <div className="date-filter-top">
        <div className="preset-pills" style={{ marginBottom: 0 }} role="group" aria-label="Quick date presets">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`preset-pill ${preset === p.id ? 'active' : ''}`}
              onClick={() => {
                onPresetChange?.(p.id);
                if (p.id === 'custom') setCalendarOpen(true);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="date-mode-group" role="tablist" aria-label="Date matching mode">
          <button
            type="button"
            role="tab"
            aria-selected={dateMode === 'published'}
            className={`scope-pill ${dateMode === 'published' ? 'active' : ''}`}
            onClick={() => onDateModeChange?.('published')}
            title="Articles whose original publication timestamp matches the selected date"
          >
            Published News
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dateMode === 'event'}
            className={`scope-pill ${dateMode === 'event' ? 'active' : ''}`}
            onClick={() => onDateModeChange?.('event')}
            title="Articles reporting incidents whose established occurrence date matches the selected date"
          >
            Events &amp; Incidents
          </button>
        </div>
      </div>

      <div className="date-controls-row">
        <div ref={popRef} className="calendar-picker-wrap">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setCalendarOpen((o) => !o)}
            aria-expanded={calendarOpen}
            aria-label="Open 10-year calendar date picker"
          >
            <CalendarIcon size={15} />
            <span>
              {preset === 'range'
                ? `${formatReadableIsoDate(from || activeDate)} – ${formatReadableIsoDate(to || todayIso)}`
                : formatReadableIsoDate(activeDate)}
            </span>
          </button>

          {calendarOpen && (
            <div className="calendar-popover" role="dialog" aria-label="Select historical calendar date (10-year window)">
              <div className="calendar-header">
                <button
                  type="button"
                  className="calendar-nav-btn"
                  onClick={() => shiftMonth(-1)}
                  disabled={viewMonth <= minMonth}
                  aria-label="Previous month"
                >
                  <ChevronLeft size={16} />
                </button>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <select
                    aria-label="Select month"
                    value={viewMonthNum}
                    onChange={(e) => setViewMonth(`${viewYearNum}-${String(e.target.value).padStart(2, '0')}`)}
                    style={{ border: '1px solid var(--border-subtle)', borderRadius: 6, padding: '2px 6px', fontSize: 12, background: 'var(--bg-surface)' }}
                  >
                    {MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx + 1}>{name.slice(0, 3)}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Select year"
                    value={viewYearNum}
                    onChange={(e) => setViewMonth(`${e.target.value}-${String(viewMonthNum).padStart(2, '0')}`)}
                    style={{ border: '1px solid var(--border-subtle)', borderRadius: 6, padding: '2px 6px', fontSize: 12, background: 'var(--bg-surface)' }}
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  className="calendar-nav-btn"
                  onClick={() => shiftMonth(1)}
                  disabled={viewMonth >= maxMonth}
                  aria-label="Next month"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="calendar-weekdays">
                {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
              </div>

              <div className="calendar-grid">
                {calendarDays.map((iso, idx) => {
                  if (!iso) return <span key={`blank-${idx}`} />;
                  const isDisabled = iso > todayIso || iso < tenYearCutoff;
                  const isToday = iso === todayIso;
                  const isSelected = iso === activeDate && preset !== 'range';
                  const info = availability.dateMap?.[iso];
                  const hasData = dateMode === 'event' ? (info?.eventCount > 0) : (info?.publishedCount > 0);
                  const countTitle = info
                    ? `${info.publishedCount} published, ${info.eventCount} confirmed/inferred events`
                    : (iso > todayIso ? 'Future date unavailable' : iso < tenYearCutoff ? `Outside 10-year window (${tenYearCutoff})` : 'Click to search this date');

                  return (
                    <button
                      key={iso}
                      type="button"
                      disabled={isDisabled}
                      title={countTitle}
                      className={`calendar-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${hasData ? 'has-data' : ''}`}
                      onClick={() => {
                        onDateChange?.(iso);
                        setCalendarOpen(false);
                      }}
                    >
                      <span>{Number(iso.slice(8, 10))}</span>
                      {hasData && <i className="calendar-dot" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <div className="calendar-footer">
                <span className="calendar-legend">
                  <i className="calendar-dot" aria-hidden="true" /> Archive from {tenYearCutoff}
                </span>
                <button
                  type="button"
                  className="read-link"
                  onClick={() => {
                    onDateChange?.(todayIso);
                    setCalendarOpen(false);
                  }}
                >
                  Jump to Today
                </button>
              </div>
            </div>
          )}
        </div>

        {preset === 'range' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="date"
              className="input-control"
              style={{ width: 'auto', minHeight: 34, padding: '4px 10px', fontSize: 12 }}
              min={tenYearCutoff}
              max={to || todayIso}
              value={from || activeDate}
              aria-label="Start date"
              onChange={(e) => onRangeChange?.(e.target.value, to || todayIso)}
            />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>to</span>
            <input
              type="date"
              className="input-control"
              style={{ width: 'auto', minHeight: 34, padding: '4px 10px', fontSize: 12 }}
              min={from || tenYearCutoff}
              max={todayIso}
              value={to || todayIso}
              aria-label="End date"
              onChange={(e) => onRangeChange?.(from || activeDate, e.target.value)}
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {onRefreshDate && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onRefreshDate}
              disabled={refreshingDate}
              title="Query connected historical providers for this date and update MongoDB"
            >
              <RefreshCw size={14} className={refreshingDate ? 'spin' : ''} />
              {refreshingDate ? 'Syncing Date…' : 'Refresh This Date'}
            </button>
          )}
          {onReset && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>
              <RotateCcw size={14} /> Reset to Latest News
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
