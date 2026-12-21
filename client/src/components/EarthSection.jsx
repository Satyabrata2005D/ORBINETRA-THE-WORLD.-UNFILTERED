import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Compass, Database, Film, Globe2, Maximize2, Pause, Play, Radio, Volume2, VolumeX
} from 'lucide-react';
import { useWebGLSupport } from '../hooks/useWebGLSupport.js';
import { useApp } from '../context/AppContext.jsx';
import { GLOBAL_HUBS } from '../data.js';
import OrbinetraEmblem from './OrbinetraEmblem.jsx';

const loadEarthGlobe3D = () => import('./EarthGlobe3D.jsx');
const LazyEarthGlobe3D = lazy(loadEarthGlobe3D);
const HERO_VIDEO_SRC = '/videos/orbinetra-intro.mp4';
const HERO_POSTER_SRC = '/videos/orbinetra-intro-poster.jpg';

class GlobeErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="globe-canvas-wrap globe-fallback-center">
          <div style={{ textAlign: 'center', color: '#cbd5e1', display: 'grid', gap: 10, justifyItems: 'center' }}>
            <Globe2 size={32} color="#6ee7b7" />
            <span style={{ fontSize: 13 }}>3D Earth view needs a quick reload.</span>
            <button
              type="button"
              className="btn btn-sm btn-accent"
              onClick={() => window.location.reload()}
            >
              Reload 3D Earth
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function EarthGlobeLoading() {
  return (
    <div className="globe-canvas-wrap globe-fallback-center" role="status" aria-label="Loading interactive 3D Earth">
      <div style={{ textAlign: 'center', color: '#a7f3d0', display: 'grid', gap: 10, justifyItems: 'center', fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
        <Globe2 size={28} color="#34d399" />
        <span>Loading 3D Earth…</span>
      </div>
    </div>
  );
}

function EarthGlobeFallback({ activeCountry, onSelectCountry }) {
  const normalized = activeCountry && activeCountry !== 'ALL' ? activeCountry.toUpperCase() : '';
  const activeHub = normalized ? (GLOBAL_HUBS.find((h) => h.code === normalized) || null) : null;
  return (
    <div className="globe-canvas-wrap globe-fallback-center">
      <div className="hero-fallback-orbit">
        <div className="cinematic-orbital-ring ring-a" />
        <div className="cinematic-orbital-ring ring-b" />
        <OrbinetraEmblem size={148} variant="hero" />
      </div>
      <div className="globe-tooltip">
        <span>{activeHub ? <>Active region: <strong>{activeHub.name}</strong></> : 'Global View · Select a region below'}</span>
        {activeHub && (
          <button
            type="button"
            className="btn btn-sm btn-accent"
            onClick={() => onSelectCountry?.(activeHub)}
          >
            Open Briefing
          </button>
        )}
      </div>
    </div>
  );
}

function formatCoord(val, pos, neg) {
  if (typeof val !== 'number') return '';
  return `${Math.abs(val).toFixed(1)}°${val >= 0 ? pos : neg}`;
}

export default function EarthSection({
  activeCountry = '',
  onSelectCountry,
  compact = false,
  showFloatingPanels = true,
  showHeroVideo = false,
  liveCount = 0,
  breakingHeadline = null
}) {
  const webglSupported = useWebGLSupport();
  const { preferences, effectiveReducedMotion, countries, introOpen, replayIntro } = useApp();
  const isLowPower = typeof navigator !== 'undefined' && (
    (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2)
  );
  const [viewMode, setViewMode] = useState(showHeroVideo ? 'film' : 'globe');
  const [isPlaying, setIsPlaying] = useState(!effectiveReducedMotion);
  const [isMuted, setIsMuted] = useState(false);
  const userMutedRef = useRef(false);
  const videoRef = useRef(null);

  const use3D = webglSupported && preferences.enable3D && !isLowPower && !introOpen;
  const normalizedCountry = activeCountry && activeCountry !== 'ALL' ? activeCountry.toUpperCase() : '';
  const activeHub = normalizedCountry ? (GLOBAL_HUBS.find((h) => h.code === normalizedCountry) || null) : null;
  const countryMeta = normalizedCountry ? countries.find((c) => c.code === normalizedCountry) : null;

  // Prefetch the 3D Earth chunk gently once the intro completes so switching tabs is instant.
  useEffect(() => {
    if (!introOpen && webglSupported && preferences.enable3D && !isLowPower) {
      loadEarthGlobe3D().catch(() => {});
    }
  }, [introOpen, webglSupported, preferences.enable3D, isLowPower]);

  useEffect(() => {
    if (!showHeroVideo || viewMode !== 'film' || introOpen) return undefined;
    const v = videoRef.current;
    if (!v) return undefined;

    let cleanupGesture = null;
    const bindUnlock = () => {
      if (cleanupGesture) return;
      const unlock = (event) => {
        if (event?.target?.closest?.('.hero-media-icon-btn')) return;
        if (userMutedRef.current) {
          cleanupGesture?.();
          cleanupGesture = null;
          return;
        }
        v.muted = false;
        v.volume = 1.0;
        setIsMuted(false);
        if (v.paused && isPlaying && !effectiveReducedMotion) {
          v.play().catch(() => {});
        }
        cleanupGesture?.();
        cleanupGesture = null;
      };
      window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
      window.addEventListener('click', unlock, { capture: true, passive: true });
      window.addEventListener('touchstart', unlock, { capture: true, passive: true });
      window.addEventListener('keydown', unlock, { capture: true });
      cleanupGesture = () => {
        window.removeEventListener('pointerdown', unlock, { capture: true });
        window.removeEventListener('click', unlock, { capture: true });
        window.removeEventListener('touchstart', unlock, { capture: true });
        window.removeEventListener('keydown', unlock, { capture: true });
      };
    };

    v.muted = userMutedRef.current;
    v.volume = 1.0;
    if (isPlaying && !effectiveReducedMotion) {
      const p = v.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (err?.name === 'AbortError') return;
          if (!userMutedRef.current) {
            v.muted = true;
            setIsMuted(true);
            bindUnlock();
            v.play().catch(() => {});
          }
        });
      }
    } else {
      v.pause();
    }

    return () => {
      cleanupGesture?.();
    };
  }, [showHeroVideo, viewMode, introOpen, isPlaying, effectiveReducedMotion]);

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }

  function toggleMute() {
    const v = videoRef.current;
    const nextMuted = !isMuted;
    userMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    if (v) {
      v.muted = nextMuted;
      v.volume = 1.0;
      if (!nextMuted && v.paused) {
        v.play().then(() => setIsPlaying(true)).catch(() => {});
      }
    }
  }

  function handleExpand() {
    const v = videoRef.current;
    if (v?.requestFullscreen) {
      v.requestFullscreen().catch(() => replayIntro());
    } else {
      replayIntro();
    }
  }

  const fallback = <EarthGlobeFallback activeCountry={normalizedCountry} onSelectCountry={onSelectCountry} />;

  if (showHeroVideo) {
    return (
      <div className="earth-section-root hero-media-root">
        <div className="hero-media-card">
          <div className="hero-media-toolbar">
            <div className="hero-media-tabs" role="tablist" aria-label="Hero display mode">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'film'}
                className={`hero-media-tab ${viewMode === 'film' ? 'active' : ''}`}
                onClick={() => setViewMode('film')}
              >
                <Film size={13} aria-hidden="true" />
                <span>4K ORBINETRA Film</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'globe'}
                className={`hero-media-tab ${viewMode === 'globe' ? 'active' : ''}`}
                onClick={() => setViewMode('globe')}
              >
                <Globe2 size={13} aria-hidden="true" />
                <span>3D Earth Grid</span>
              </button>
            </div>

            {viewMode === 'film' && (
              <div className="hero-media-controls" aria-label="Video playback controls">
                <button
                  type="button"
                  className="hero-media-icon-btn"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  title={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button
                  type="button"
                  className="hero-media-icon-btn"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
                <button
                  type="button"
                  className="hero-media-icon-btn"
                  onClick={handleExpand}
                  aria-label="Open video fullscreen"
                  title="Fullscreen"
                >
                  <Maximize2 size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="hero-media-viewport">
            {viewMode === 'film' ? (
              !introOpen ? (
                <video
                  ref={videoRef}
                  src={HERO_VIDEO_SRC}
                  poster={HERO_POSTER_SRC}
                  className="hero-media-video"
                  loop
                  playsInline
                  preload="metadata"
                  controls={false}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                />
              ) : (
                <img src={HERO_POSTER_SRC} alt="ORBINETRA 4K Earth introduction preview" className="hero-media-video" />
              )
            ) : (
              <div className="hero-media-globe-wrap">
                {use3D ? (
                  <GlobeErrorBoundary>
                    <Suspense fallback={<EarthGlobeLoading />}>
                      <LazyEarthGlobe3D
                        activeCountry={normalizedCountry}
                        onSelectCountry={onSelectCountry}
                        reducedMotion={effectiveReducedMotion}
                      />
                    </Suspense>
                  </GlobeErrorBoundary>
                ) : (
                  fallback
                )}
              </div>
            )}
          </div>

          <div className="hero-media-meta">
            <span className="hero-media-stat">
              <Compass size={12} color="#6ee7b7" />
              {activeHub
                ? <>{countryMeta?.flag || '🌍'} <strong>{activeHub.code}</strong> · {formatCoord(activeHub.lat, 'N', 'S')} {formatCoord(activeHub.lon, 'E', 'W')}</>
                : <><strong>GLOBAL</strong> · Select a hub</>}
            </span>
            <span className="hero-media-stat">
              <Database size={12} color="#38bdf8" />
              {liveCount > 0 ? <><strong>{liveCount.toLocaleString()}</strong> Synced Articles</> : 'Live MongoDB Grid'}
            </span>
          </div>
        </div>

        <div className="globe-hub-strip" aria-label="Quick global hub selector">
          {GLOBAL_HUBS.map((hub) => (
            <button
              key={hub.code}
              type="button"
              className={`hub-chip ${activeHub?.code === hub.code ? 'active' : ''}`}
              onClick={() => onSelectCountry?.(hub)}
            >
              {hub.code} · {hub.name}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="earth-section-root">
      <div className={`globe-shell ${showFloatingPanels ? 'globe-shell-floating' : ''}`} style={compact ? { minHeight: 330 } : undefined}>
        {/* Ambient radial orbital backdrop */}
        <div className="hero-globe-aura" aria-hidden="true" />

        {/* Official ORBINETRA 3D emblem crest */}
        {showFloatingPanels && (
          <div className="hero-floating-emblem" aria-hidden="true">
            <OrbinetraEmblem size={54} variant="hero" />
          </div>
        )}

        {/* Non-overlapping real-data floating glass coordinate & status panels */}
        {showFloatingPanels && (
          <>
            <div className="hero-float-panel panel-top-right">
              <Compass size={12} color="#6ee7b7" />
              <span>
                {activeHub
                  ? <>{countryMeta?.flag || '🌍'} <strong>{activeHub.code}</strong> · {formatCoord(activeHub.lat, 'N', 'S')} {formatCoord(activeHub.lon, 'E', 'W')}</>
                  : <><strong>GLOBAL</strong> · Select a hub</>}
              </span>
            </div>

            <div className="hero-float-panel panel-bottom-left">
              <Database size={12} color="#38bdf8" />
              <span>
                {liveCount > 0 ? <><strong>{liveCount}</strong> Synced Articles</> : 'Live MongoDB Grid'}
              </span>
            </div>

            {breakingHeadline?.title && (breakingHeadline?.slug || breakingHeadline?._id) && (
              <Link
                to={`/article/${encodeURIComponent(breakingHeadline.slug || breakingHeadline._id)}`}
                state={{ article: breakingHeadline }}
                className="hero-float-panel panel-bottom-right panel-breaking-link"
                title={breakingHeadline.title}
              >
                <Radio size={12} color="#fbbf24" />
                <span className="truncate-line">{breakingHeadline.title}</span>
              </Link>
            )}
          </>
        )}

        {use3D ? (
          <GlobeErrorBoundary>
            <Suspense fallback={<EarthGlobeLoading />}>
              <LazyEarthGlobe3D
                activeCountry={normalizedCountry}
                onSelectCountry={onSelectCountry}
                reducedMotion={effectiveReducedMotion}
              />
            </Suspense>
          </GlobeErrorBoundary>
        ) : (
          fallback
        )}
      </div>

      <div className="globe-hub-strip" aria-label="Quick global hub selector">
        {GLOBAL_HUBS.map((hub) => (
          <button
            key={hub.code}
            type="button"
            className={`hub-chip ${activeHub?.code === hub.code ? 'active' : ''}`}
            onClick={() => onSelectCountry?.(hub)}
          >
            {hub.code} · {hub.name}
          </button>
        ))}
      </div>
    </div>
  );
}
