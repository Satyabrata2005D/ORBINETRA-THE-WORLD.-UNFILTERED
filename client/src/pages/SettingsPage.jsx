import { Lock, Settings } from 'lucide-react';
import { categories } from '../data.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { getBrowserTimeZone } from '../utils/countries.js';
import PageTransition from '../components/PageTransition.jsx';

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney'
];

export default function SettingsPage() {
  useDocumentTitle('Settings', 'Customize visual theme, 3D Earth rendering, reduced motion, timezone, and preferred topics.', { robots: 'noindex, nofollow' });
  const { preferences, updatePreferences, replayIntro, countries, user } = useApp();

  const browserTz = getBrowserTimeZone();
  const tzOptions = COMMON_TIMEZONES.includes(browserTz) ? COMMON_TIMEZONES : [browserTz, ...COMMON_TIMEZONES];
  const selectableCategories = categories.filter((c) => c !== 'All');

  function toggleCategory(cat) {
    const current = preferences.preferredCategories || [];
    const next = current.includes(cat) ? current.filter((c) => c !== cat) : [...current, cat];
    updatePreferences({ preferredCategories: next });
  }

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><Settings size={13} /> Platform Preferences</p>
          <h1>Settings &amp; Accessibility</h1>
          <p>
            Configure your visual palette, 3D WebGL performance, display timezone, and default country desk.
            {user ? ' Changes sync to your account.' : ' Saved locally in your browser.'}
          </p>
        </div>

        <div className="two-col-layout">
          <div className="panel-card">
            <h3>Appearance &amp; 3D Experience</h3>

            <div className="setting-row">
              <div>
                <strong>Midnight Navy Dark Theme</strong>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Switch between Editorial Light and Midnight Navy reading mode.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.theme === 'midnight'}
                className={`switch-btn ${preferences.theme === 'midnight' ? 'on' : ''}`}
                onClick={() => updatePreferences({ theme: preferences.theme === 'midnight' ? 'emerald' : 'midnight' })}
                aria-label="Toggle Midnight Navy theme"
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>Interactive 3D Earth Globe</strong>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Use Three.js WebGL rendering or switch to the lightweight 2D orbital view.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.enable3D}
                className={`switch-btn ${preferences.enable3D ? 'on' : ''}`}
                onClick={() => updatePreferences({ enable3D: !preferences.enable3D })}
                aria-label="Toggle 3D Earth rendering"
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>Reduced Motion</strong>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Minimize page transitions, card tilt, and globe auto-rotation.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.reducedMotion}
                className={`switch-btn ${preferences.reducedMotion ? 'on' : ''}`}
                onClick={() => updatePreferences({ reducedMotion: !preferences.reducedMotion })}
                aria-label="Toggle reduced motion"
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>Cinematic 4K Opening Intro</strong>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Play the 4K ORBINETRA cinema introduction once per fresh browser session.
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={replayIntro}>
                  Replay Intro
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!preferences.skipIntro}
                  className={`switch-btn ${!preferences.skipIntro ? 'on' : ''}`}
                  onClick={() => updatePreferences({ skipIntro: !preferences.skipIntro })}
                  aria-label="Toggle cinematic 3D intro on new sessions"
                />
              </div>
            </div>
          </div>

          <div className="panel-card">
            <h3>Regional, Timezone &amp; Topic Defaults</h3>

            <div className="field-group" style={{ marginTop: 12 }}>
              <label htmlFor="pref-country">Default Briefing Country</label>
              <select
                id="pref-country"
                className="input-control"
                value={preferences.preferredCountry || ''}
                onChange={(e) => updatePreferences({ preferredCountry: e.target.value })}
              >
                <option value="" disabled={Boolean(user)}>Select a country (Global default)</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>{c.flag} {c.name} ({c.code})</option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="pref-tz">Display &amp; Date-Query Timezone</label>
              <select
                id="pref-tz"
                className="input-control"
                value={preferences.timezone || browserTz}
                onChange={(e) => updatePreferences({ timezone: e.target.value })}
              >
                {tzOptions.map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </select>
            </div>

            <div style={{ marginTop: 20 }}>
              <strong style={{ fontSize: 13 }}>Preferred News Desks</strong>
              <div className="topic-checkbox-grid">
                {selectableCategories.map((cat) => {
                  const active = (preferences.preferredCategories || []).includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`topic-chip ${active ? 'active' : ''}`}
                      onClick={() => toggleCategory(cat)}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {user && (
          <div className="panel-card" style={{ marginTop: 22 }}>
            <h3><Lock size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Permanent Account Identity</h3>
            <div className="two-col-layout" style={{ gap: 16 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="settings-email-readonly">Verified Email (Read-only)</label>
                <input
                  id="settings-email-readonly"
                  className="input-control"
                  value={user.email || ''}
                  readOnly
                  disabled
                  aria-readonly="true"
                />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="settings-orb-id-readonly">Permanent ORBINETRA User ID</label>
                <input
                  id="settings-orb-id-readonly"
                  className="input-control"
                  style={{ fontFamily: 'var(--font-mono)' }}
                  value={user.userId || '—'}
                  readOnly
                  disabled
                  aria-readonly="true"
                />
              </div>
            </div>
            <p className="privacy-micro-note">
              Your verified email address is permanently linked to your ORBINETRA account and cannot be changed.
            </p>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
