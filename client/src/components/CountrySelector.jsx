import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';

export default function CountrySelector({ value, onChange, includeAll = true, compact = false }) {
  const navigate = useNavigate();
  const { countries, priorityData, selectedCountry, setSelectedCountry } = useApp();
  const activeCode = String(value !== undefined ? value : (selectedCountry || '')).toUpperCase();

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const selectorGroups = priorityData?.selectorGroups || [];
  const hasPriorityGroups = selectorGroups.length > 0;

  const { groupedSections, flatOptions, fallbackIsoMatches } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesQuery = (c) => {
      if (!q) return true;
      const aliasStr = (c.aliases || []).join(' ').toLowerCase();
      return c.name.toLowerCase().includes(q)
        || c.code.toLowerCase().includes(q)
        || aliasStr.includes(q);
    };

    const allItem = includeAll
      ? { code: 'ALL', name: 'All Countries (Global)', flag: '🌍', region: 'Global', aliases: ['global', 'world'], groupId: 'global' }
      : null;

    if (!hasPriorityGroups) {
      const merged = allItem && matchesQuery(allItem) ? [allItem, ...countries.filter(matchesQuery)] : countries.filter(matchesQuery);
      return {
        groupedSections: [{ id: 'all-iso', title: 'Countries', countries: merged }],
        flatOptions: merged,
        fallbackIsoMatches: []
      };
    }

    const sections = [];
    const flat = [];

    if (allItem && matchesQuery(allItem)) {
      sections.push({ id: 'global', title: 'Global View', countries: [allItem] });
      flat.push(allItem);
    }

    const matchedPriorityCodes = new Set();
    for (const grp of selectorGroups) {
      const items = (grp.countries || []).filter(matchesQuery);
      if (items.length > 0) {
        sections.push({ id: grp.id, title: grp.title, source: grp.source, countries: items });
        for (const item of items) {
          matchedPriorityCodes.add(item.code);
          flat.push(item);
        }
      }
    }

    // Preserve backward compatibility for non-priority ISO routes only when user explicitly searches them
    let isoFallback = [];
    if (q && flat.length === 0) {
      isoFallback = countries.filter((c) => !matchedPriorityCodes.has(c.code) && matchesQuery(c)).slice(0, 12);
    }

    return { groupedSections: sections, flatOptions: flat, fallbackIsoMatches: isoFallback };
  }, [countries, selectorGroups, hasPriorityGroups, search, includeAll]);

  const navOptions = flatOptions.length > 0 ? flatOptions : fallbackIsoMatches;

  const currentCountry = useMemo(() => {
    if (!activeCode) return { code: '', name: 'Select country', flag: '🌍' };
    if (activeCode === 'ALL') return { code: 'ALL', name: 'All Countries', flag: '🌍' };
    const pMatch = (priorityData?.countries || []).find((c) => c.code === activeCode);
    if (pMatch) return pMatch;
    return countries.find((c) => c.code === activeCode) || { code: activeCode, name: activeCode, flag: '🏳️' };
  }, [countries, priorityData?.countries, activeCode]);

  useEffect(() => {
    if (!open) return undefined;
    setHighlightIdx(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    const handleOutside = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  function selectOption(option) {
    setOpen(false);
    setSearch('');
    setSelectedCountry(option.code);
    if (onChange) {
      onChange(option);
    } else {
      navigate(option.code === 'ALL' ? '/country' : `/country/${option.code}`);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightIdx((i) => {
        const next = Math.min(Math.max(0, navOptions.length - 1), i + 1);
        listRef.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIdx((i) => {
        const next = Math.max(0, i - 1);
        listRef.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (event.key === 'Enter' && navOptions[highlightIdx]) {
      event.preventDefault();
      selectOption(navOptions[highlightIdx]);
    }
  }

  let runningIndex = -1;

  function renderBadge(opt) {
    if (opt.code === 'ALL') return null;
    if (typeof opt.gdpRank === 'number') {
      return <span className="country-priority-badge econ">GDP #{opt.gdpRank}</span>;
    }
    if (typeof opt.conflictRank === 'number') {
      return <span className="country-priority-badge watch">Index #{opt.conflictRank}</span>;
    }
    if (opt.monitoringType === 'geopolitical-watch') {
      return <span className="country-priority-badge geo">Watchlist</span>;
    }
    return null;
  }

  return (
    <div ref={wrapRef} className={`country-selector ${compact ? 'compact' : ''}`}>
      <button
        type="button"
        className="country-trigger"
        title={currentCountry.code ? `${currentCountry.name} (${currentCountry.code})` : 'Select a country'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={currentCountry.code ? `Selected country: ${currentCountry.name}` : 'Select country'}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="country-flag" aria-hidden="true">{currentCountry.flag}</span>
        <span className="country-label">{currentCountry.name}</span>
        {currentCountry.code && <span className="country-code">{currentCountry.code}</span>}
        <ChevronDown size={14} />
      </button>

      {open && (
        <div className="country-popover country-popover-priority" role="dialog" aria-label="Search and select priority country" onKeyDown={handleKeyDown}>
          <div className="country-search-row">
            <Search size={14} />
            <input
              ref={inputRef}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setHighlightIdx(0); }}
              placeholder="Search priority country, code (IN, UA), or alias…"
              aria-label="Filter priority countries"
            />
          </div>
          {hasPriorityGroups && !search.trim() && (
            <div className="country-priority-note">
              Showing {priorityData.total || 35} unique global priority countries
            </div>
          )}
          <div ref={listRef} className="country-list" role="listbox">
            {groupedSections.length === 0 && fallbackIsoMatches.length === 0 ? (
              <div className="country-empty">No matching countries found.</div>
            ) : (
              <>
                {groupedSections.map((section) => (
                  <div key={section.id} className="country-group-block">
                    <div className="country-group-heading">
                      <span>{section.title}</span>
                      <span className="country-group-count">{section.countries.length}</span>
                    </div>
                    {section.countries.map((opt) => {
                      runningIndex += 1;
                      const currentIdx = runningIndex;
                      const isSelected = Boolean(activeCode) && opt.code === activeCode;
                      const isHighlighted = currentIdx === highlightIdx;
                      return (
                        <button
                          key={`${section.id}-${opt.code}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`country-option ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                          onClick={() => selectOption(opt)}
                          onMouseEnter={() => setHighlightIdx(currentIdx)}
                        >
                          <span className="country-flag" aria-hidden="true">{opt.flag}</span>
                          <span className="country-opt-name">{opt.name}</span>
                          {renderBadge(opt)}
                          <span className="country-opt-code">{opt.code}</span>
                          {isSelected && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                ))}

                {fallbackIsoMatches.length > 0 && (
                  <div className="country-group-block">
                    <div className="country-group-heading">
                      <span>Other ISO Countries (Extended Directory)</span>
                      <span className="country-group-count">{fallbackIsoMatches.length}</span>
                    </div>
                    {fallbackIsoMatches.map((opt, idx) => {
                      const isSelected = Boolean(activeCode) && opt.code === activeCode;
                      const isHighlighted = idx === highlightIdx;
                      return (
                        <button
                          key={`iso-${opt.code}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`country-option ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                          onClick={() => selectOption(opt)}
                          onMouseEnter={() => setHighlightIdx(idx)}
                        >
                          <span className="country-flag" aria-hidden="true">{opt.flag}</span>
                          <span className="country-opt-name">{opt.name}</span>
                          <span className="country-opt-code">{opt.code}</span>
                          {isSelected && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
