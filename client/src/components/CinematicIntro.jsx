import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Volume2 } from 'lucide-react';

const VIDEO_SRC = '/videos/orbinetra-intro.mp4';
const POSTER_SRC = '/videos/orbinetra-intro-poster.jpg';

// Begin emerald portal reveal as "ORBINETRA — THE WORLD. UNFILTERED." zooms out (before trailing frames at 9.1s+)
const EXIT_FADE_SEC = 8.58;
const PAUSE_GUARD_SEC = 8.85;
const FADE_DURATION_MS = 480;
const STALL_SAFETY_MS = 16000;

function releaseVideoMemory(videoEl) {
  if (!videoEl) return;
  try {
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
  } catch {
    // Ignore teardown errors on already-detached elements
  }
}

export default function CinematicIntro({ open, onRevealStart, onComplete }) {
  const overlayRef = useRef(null);
  const videoRef = useRef(null);
  const finishedRef = useRef(false);
  const exitingTriggeredRef = useRef(false);
  const endTimerRef = useRef(null);
  const safetyTimerRef = useRef(null);
  const onRevealStartRef = useRef(onRevealStart);
  const onCompleteRef = useRef(onComplete);

  const [exiting, setExiting] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const attachVideoRef = useCallback((el) => {
    videoRef.current = el;
    if (el) {
      el.defaultMuted = false;
      el.muted = false;
      el.volume = 1.0;
      el.removeAttribute('muted');
      el.setAttribute('playsinline', '');
    }
  }, []);

  useEffect(() => {
    onRevealStartRef.current = onRevealStart;
    onCompleteRef.current = onComplete;
  }, [onRevealStart, onComplete]);

  const finishImmediately = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    exitingTriggeredRef.current = true;
    if (safetyTimerRef.current) window.clearTimeout(safetyTimerRef.current);
    if (endTimerRef.current) window.clearTimeout(endTimerRef.current);
    onRevealStartRef.current?.();
    releaseVideoMemory(videoRef.current);
    onCompleteRef.current?.();
  }, []);

  const beginTransitionOut = useCallback((delayMs = FADE_DURATION_MS) => {
    if (exitingTriggeredRef.current || finishedRef.current) return;
    exitingTriggeredRef.current = true;
    if (safetyTimerRef.current) window.clearTimeout(safetyTimerRef.current);
    onRevealStartRef.current?.();
    setExiting(true);
    endTimerRef.current = window.setTimeout(() => {
      finishImmediately();
    }, delayMs);
  }, [finishImmediately]);

  const syncProgressAndBounds = useCallback((v) => {
    if (!v || finishedRef.current) return;
    const tSec = v.currentTime || 0;
    if (tSec >= EXIT_FADE_SEC) {
      beginTransitionOut(FADE_DURATION_MS);
    }
    if (exitingTriggeredRef.current && tSec >= PAUSE_GUARD_SEC && !v.paused) {
      try {
        v.pause();
      } catch {
        // Ignore
      }
    }
  }, [beginTransitionOut]);

  const unlockAudioNow = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl || finishedRef.current) return;
    videoEl.defaultMuted = false;
    videoEl.muted = false;
    videoEl.volume = 1.0;
    videoEl.removeAttribute('muted');
    setAudioBlocked(false);
    if (videoEl.paused && !exitingTriggeredRef.current) {
      videoEl.play().catch(() => {});
    }
  }, []);

  const handleManualStart = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    setAutoplayBlocked(false);
    setAudioBlocked(false);
    videoEl.defaultMuted = false;
    videoEl.muted = false;
    videoEl.volume = 1.0;
    videoEl.removeAttribute('muted');
    videoEl.play().then(() => {
      setVideoReady(true);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const prevOverflow = document.body.style.overflow;
    const prevFocus = document.activeElement;
    document.body.style.overflow = 'hidden';

    finishedRef.current = false;
    exitingTriggeredRef.current = false;
    setExiting(false);
    setVideoReady(false);
    setAutoplayBlocked(false);
    setAudioBlocked(false);

    const focusTimer = window.setTimeout(() => {
      overlayRef.current?.focus({ preventScroll: true });
    }, 25);

    const videoEl = videoRef.current;
    let gestureCleanup = null;

    const bindGestureAudioUnlock = () => {
      if (!videoEl || gestureCleanup) return;
      const unlockAudio = () => {
        if (!videoEl || finishedRef.current) return;
        videoEl.defaultMuted = false;
        videoEl.muted = false;
        videoEl.volume = 1.0;
        videoEl.removeAttribute('muted');
        setAudioBlocked(false);
        if (videoEl.paused && !exitingTriggeredRef.current) {
          videoEl.play().catch(() => {});
        }
        gestureCleanup?.();
        gestureCleanup = null;
      };
      window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true, passive: true });
      window.addEventListener('click', unlockAudio, { once: true, capture: true, passive: true });
      window.addEventListener('touchstart', unlockAudio, { once: true, capture: true, passive: true });
      window.addEventListener('keydown', unlockAudio, { once: true, capture: true });
      gestureCleanup = () => {
        window.removeEventListener('pointerdown', unlockAudio, { capture: true });
        window.removeEventListener('click', unlockAudio, { capture: true });
        window.removeEventListener('touchstart', unlockAudio, { capture: true });
        window.removeEventListener('keydown', unlockAudio, { capture: true });
      };
    };

    if (videoEl) {
      videoEl.defaultMuted = false;
      videoEl.muted = false;
      videoEl.volume = 1.0;
      videoEl.removeAttribute('muted');
      videoEl.playbackRate = 1.0;
      try {
        videoEl.currentTime = 0;
      } catch {
        // Ignore before metadata loads
      }
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.then(() => {
          setAudioBlocked(Boolean(videoEl.muted));
        }).catch((err) => {
          // Ignore StrictMode unmount interruptions
          if (err?.name === 'AbortError') return;
          // Browser blocked unmuted autoplay on a fresh entry with no prior click:
          // keep playing smoothly and unlock sound immediately on the first click/tap/keypress.
          videoEl.defaultMuted = true;
          videoEl.muted = true;
          videoEl.setAttribute('muted', '');
          setAudioBlocked(true);
          bindGestureAudioUnlock();
          videoEl.play().catch((mutedErr) => {
            if (mutedErr?.name === 'AbortError') return;
            setAudioBlocked(false);
            setAutoplayBlocked(true);
          });
        });
      }
    }

    safetyTimerRef.current = window.setTimeout(() => {
      if (videoEl && videoEl.readyState < 2 && videoEl.currentTime === 0) {
        finishImmediately();
      }
    }, STALL_SAFETY_MS);

    // 60fps progress + frame-accurate exit/pause boundary watch
    let rafId = 0;
    const tick = () => {
      if (finishedRef.current) return;
      if (videoEl) {
        syncProgressAndBounds(videoEl);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      gestureCleanup?.();
      window.clearTimeout(focusTimer);
      if (safetyTimerRef.current) window.clearTimeout(safetyTimerRef.current);
      if (endTimerRef.current) window.clearTimeout(endTimerRef.current);
      document.body.style.overflow = prevOverflow;
      if (videoEl) {
        try {
          videoEl.pause();
        } catch {
          // Ignore
        }
      }
      if (prevFocus && typeof prevFocus.focus === 'function') {
        try {
          prevFocus.focus();
        } catch {
          // Ignore non-focusable previous node
        }
      }
    };
  }, [open, beginTransitionOut, finishImmediately, syncProgressAndBounds]);

  function handleTimeUpdate(event) {
    syncProgressAndBounds(event.currentTarget);
  }

  if (!open) return null;

  return (
    <section
      ref={overlayRef}
      tabIndex={-1}
      className={`cinematic-intro-overlay${exiting ? ' is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="ORBINETRA 4K cinematic introduction"
      onClick={audioBlocked ? unlockAudioNow : undefined}
    >
      <div className="cinematic-intro-emerald-veil" aria-hidden="true" />

      {!videoReady && !autoplayBlocked && !exiting && (
        <div className="cinematic-loading-state" role="status" aria-label="Loading ORBINETRA introduction">
          <span className="cinematic-loading-dot" aria-hidden="true" />
          <span>LOADING ORBINETRA</span>
        </div>
      )}

      {autoplayBlocked && !exiting && (
        <div className="cinematic-autoplay-cta">
          <button
            type="button"
            className="cinematic-autoplay-btn"
            onClick={handleManualStart}
            aria-label="Play ORBINETRA 4K introduction video"
          >
            <Play size={18} fill="currentColor" aria-hidden="true" />
            <span>PLAY 4K INTRO</span>
          </button>
        </div>
      )}

      {audioBlocked && videoReady && !autoplayBlocked && !exiting && (
        <div className="cinematic-sound-hint" role="status" aria-live="polite">
          <Volume2 size={14} aria-hidden="true" />
          <span>Tap anywhere for sound</span>
        </div>
      )}

      <video
        ref={attachVideoRef}
        src={VIDEO_SRC}
        poster={POSTER_SRC}
        className={`cinematic-intro-video${videoReady ? ' is-ready' : ''}`}
        controls={false}
        playsInline
        preload="auto"
        onCanPlay={() => {
          setVideoReady(true);
        }}
        onPlaying={() => {
          setVideoReady(true);
          setAutoplayBlocked(false);
        }}
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => beginTransitionOut(FADE_DURATION_MS)}
        onError={finishImmediately}
      />
    </section>
  );
}
