import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink } from 'react-router-dom';
import {
  Bookmark, ChevronDown, Globe2, Menu, Moon, Search, Settings, Sun, UserRound, X
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import BrandMark from './BrandMark.jsx';
import CountrySelector from './CountrySelector.jsx';

const categoryLinks = [
  { to: '/category/national', label: 'National' },
  { to: '/category/regional', label: 'Regional' },
  { to: '/category/politics', label: 'Politics' },
  { to: '/category/business', label: 'Business' },
  { to: '/category/technology', label: 'Technology' },
  { to: '/category/science', label: 'Science' },
  { to: '/category/health', label: 'Health' },
  { to: '/category/sports', label: 'Sports' },
  { to: '/category/entertainment', label: 'Entertainment' },
  { to: '/category/education', label: 'Education' },
  { to: '/category/crime', label: 'Crime & Safety' },
  { to: '/category/incidents', label: 'Accidents & Incidents' },
  { to: '/category/environment', label: 'Environment' }
];

export default function Navbar() {
  const { user, setAuthModal, savedArticles, preferences, updatePreferences } = useApp();
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const dropdownRef = useRef(null);
  const mobileBtnRef = useRef(null);
  const mobileDrawerRef = useRef(null);

  useEffect(() => {
    setAvatarBroken(false);
  }, [user?.avatarUrl]);

  useEffect(() => {
    if (!sectionsOpen) return undefined;
    const onOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setSectionsOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setSectionsOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [sectionsOpen]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        mobileBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen]);

  const isMidnight = preferences.theme === 'midnight';

  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link to="/" className="brand" aria-label="ORBINETRA — THE WORLD. UNFILTERED." onClick={() => setMobileOpen(false)}>
          <BrandMark size="sm" showTagline />
        </Link>

        <nav className="primary-nav" aria-label="Primary navigation">
          <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>Home</NavLink>
          <NavLink to="/latest" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>Latest</NavLink>
          <NavLink to="/breaking" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>Breaking</NavLink>
          <NavLink to="/world" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>World</NavLink>
          <NavLink to="/country" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <Globe2 size={14} /> Country News
          </NavLink>

          <div
            ref={dropdownRef}
            className="nav-dropdown-wrap"
            onMouseEnter={() => setSectionsOpen(true)}
            onMouseLeave={() => setSectionsOpen(false)}
          >
            <button
              type="button"
              className="nav-link"
              aria-haspopup="menu"
              aria-expanded={sectionsOpen}
              onClick={() => setSectionsOpen((prev) => !prev)}
            >
              Sections <ChevronDown size={14} />
            </button>
            {sectionsOpen && (
              <div className="nav-dropdown-panel" role="menu">
                {categoryLinks.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    role="menuitem"
                    className="nav-dropdown-item"
                    onClick={() => setSectionsOpen(false)}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </nav>

        <div className="header-actions">
          <CountrySelector compact />
          <Link to="/search" className="icon-pill header-desktop-only" aria-label="Search news">
            <Search size={15} />
            <span className="hide-sm">Search</span>
          </Link>

          <Link to="/saved" className="icon-pill header-desktop-only" aria-label="Saved articles">
            <Bookmark size={15} />
            <span className="hide-sm">Saved</span>
            {savedArticles.length > 0 && <span className="count-badge">{savedArticles.length}</span>}
          </Link>

          <button
            type="button"
            className="icon-pill"
            onClick={() => updatePreferences({ theme: isMidnight ? 'emerald' : 'midnight' })}
            aria-label={isMidnight ? 'Switch to light editorial theme' : 'Switch to midnight navy theme'}
            title="Toggle theme"
          >
            {isMidnight ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <Link to="/settings" className="icon-pill header-desktop-only" aria-label="Settings" title="Settings">
            <Settings size={15} />
          </Link>

          {user ? (
            <Link to="/profile" className="icon-pill" aria-label="User profile">
              {user.avatarUrl && !avatarBroken ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  className="avatar-dot avatar-dot-img"
                  onError={() => setAvatarBroken(true)}
                />
              ) : (
                <span className="avatar-dot">{user.name?.slice(0, 1).toUpperCase()}</span>
              )}
              <span className="hide-sm">{user.name.split(' ')[0]}</span>
            </Link>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" aria-label="Sign in" onClick={() => setAuthModal('login')}>
              <UserRound size={14} /> <span className="hide-sm">Sign in</span>
            </button>
          )}

          <button
            ref={mobileBtnRef}
            type="button"
            className="mobile-menu-btn"
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {mobileOpen && typeof document !== 'undefined' && createPortal(
        <div ref={mobileDrawerRef} className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Mobile navigation">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)' }}>
            <BrandMark size="md" showTagline />
            <button
              type="button"
              className="mobile-menu-btn"
              style={{ display: 'grid' }}
              aria-label="Close navigation menu"
              onClick={() => { setMobileOpen(false); mobileBtnRef.current?.focus(); }}
            >
              <X size={19} />
            </button>
          </div>
          <div>
            <p className="eyebrow">Active Country</p>
            <CountrySelector onChange={(opt) => { setMobileOpen(false); window.location.assign(opt.code === 'ALL' ? '/country' : `/country/${opt.code}`); }} />
          </div>
          <div className="mobile-drawer-links">
            <Link to="/" onClick={() => setMobileOpen(false)}>Home</Link>
            <Link to="/latest" onClick={() => setMobileOpen(false)}>Latest News</Link>
            <Link to="/breaking" onClick={() => setMobileOpen(false)}>Breaking News</Link>
            <Link to="/world" onClick={() => setMobileOpen(false)}>World News</Link>
            <Link to="/country" onClick={() => setMobileOpen(false)}>Country News &amp; 3D Globe</Link>
            <Link to="/search" onClick={() => setMobileOpen(false)}>Search</Link>
            <Link to="/saved" onClick={() => setMobileOpen(false)}>Saved Articles ({savedArticles.length})</Link>
            <Link to="/profile" onClick={() => setMobileOpen(false)}>User Profile</Link>
            <Link to="/settings" onClick={() => setMobileOpen(false)}>Settings</Link>
            <Link to="/about" onClick={() => setMobileOpen(false)}>About</Link>
            <Link to="/contact" onClick={() => setMobileOpen(false)}>Contact &amp; Support</Link>
          </div>
          <div>
            <p className="eyebrow">Topics</p>
            <div className="topic-checkbox-grid">
              {categoryLinks.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="topic-chip"
                  onClick={() => setMobileOpen(false)}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}
    </header>
  );
}
