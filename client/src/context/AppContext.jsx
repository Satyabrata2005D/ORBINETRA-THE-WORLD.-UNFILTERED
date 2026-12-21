import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';
import { useReducedMotion } from '../hooks/useReducedMotion.js';
import { buildFallbackCountries, getBrowserTimeZone } from '../utils/countries.js';

const AppContext = createContext(null);

const BOOKMARKS_KEY = 'orbinetra-saved-articles-v1';
const PREFS_KEY = 'orbinetra-preferences-v1';
const INTRO_SESSION_KEY = 'orbinetra-intro-v7-seen';

const defaultPrefs = {
  theme: 'emerald',
  preferredCategories: [],
  preferredCountry: '',
  countrySelected: false,
  timezone: getBrowserTimeZone(),
  enable3D: true,
  reducedMotion: false,
  skipIntro: false
};

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or restricted-context errors
  }
}

function getArticleKey(article) {
  return article?.slug || article?._id || article?.id;
}

export function AppProvider({ children }) {
  const osReducedMotion = useReducedMotion();
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authModal, setAuthModal] = useState(null);
  const [toast, setToast] = useState(null);
  const [countries, setCountries] = useState(() => buildFallbackCountries());
  const [priorityData, setPriorityData] = useState({ total: 0, groups: [], selectorGroups: [], countries: [], metadata: null });
  const [savedArticles, setSavedArticles] = useState(() => readStorage(BOOKMARKS_KEY, []));
  const [preferences, setPreferences] = useState(() => {
    const stored = readStorage(PREFS_KEY, {});
    // Clear legacy auto-populated 'US' default when the user never explicitly selected a country.
    const normalized = stored && !stored.countrySelected && stored.preferredCountry === 'US'
      ? { ...stored, preferredCountry: '' }
      : stored;
    return {
      ...defaultPrefs,
      ...normalized
    };
  });
  const [selectedCountry, setSelectedCountry] = useState(() => preferences.preferredCountry || '');
  const [introOpen, setIntroOpen] = useState(() => {
    const reduced = osReducedMotion || preferences.reducedMotion;
    if (reduced || preferences.skipIntro) return false;
    try {
      return sessionStorage.getItem(INTRO_SESSION_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const completeIntro = useCallback(() => {
    try {
      sessionStorage.setItem(INTRO_SESSION_KEY, '1');
    } catch {
      // Non-fatal in private browsing
    }
    setIntroOpen(false);
  }, []);

  const replayIntro = useCallback(() => {
    setIntroOpen(true);
  }, []);

  const notify = useCallback((message, isError = false) => {
    setToast({ id: Date.now(), message, isError });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const controller = new AbortController();
    api.getCountries(controller.signal)
      .then((data) => {
        if (Array.isArray(data?.countries) && data.countries.length > 0) {
          setCountries(data.countries);
        }
      })
      .catch(() => {});
    api.getPriorityCountries(controller.signal)
      .then((data) => {
        if (data?.success && Array.isArray(data?.selectorGroups)) {
          setPriorityData({
            total: data.total || 0,
            groups: data.groups || [],
            selectorGroups: data.selectorGroups || [],
            countries: data.countries || [],
            metadata: data.metadata || null
          });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const effectiveReduced = osReducedMotion || preferences.reducedMotion;
    document.documentElement.setAttribute('data-theme', preferences.theme || 'emerald');
    document.documentElement.setAttribute('data-reduced-motion', String(effectiveReduced));
    writeStorage(PREFS_KEY, preferences);
  }, [preferences, osReducedMotion]);

  const hydrateUserSession = useCallback(async (userObj) => {
    setUser(userObj);
    if (userObj?.preferences) {
      setPreferences((prev) => ({ ...prev, ...userObj.preferences }));
      const preferred = userObj.preferences.preferredCountry || userObj.countryOfOrigin;
      if (preferred) {
        setSelectedCountry(preferred);
      }
    }
    try {
      const data = await api.getBookmarks();
      if (Array.isArray(data?.articles)) {
        setSavedArticles((local) => {
          const seen = new Set(data.articles.map(getArticleKey));
          const merged = [...data.articles, ...local.filter((item) => !seen.has(getArticleKey(item)))];
          writeStorage(BOOKMARKS_KEY, merged);
          return merged;
        });
      }
    } catch {
      // Preserve local bookmarks if offline
    }
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const data = await api.me();
      if (data?.user) {
        setUser(data.user);
        return data.user;
      }
    } catch {
      // Ignore if signed out
    }
    return null;
  }, []);

  useEffect(() => {
    api.me()
      .then((data) => {
        if (data?.user) return hydrateUserSession(data.user);
        return null;
      })
      .catch(() => {})
      .finally(() => setAuthReady(true));
  }, [hydrateUserSession]);

  const isSaved = useCallback((article) => {
    const key = getArticleKey(article);
    return Boolean(key && savedArticles.some((item) => getArticleKey(item) === key));
  }, [savedArticles]);

  const toggleBookmark = useCallback(async (article) => {
    const key = getArticleKey(article);
    if (!key) return;

    const currentlySaved = savedArticles.some((item) => getArticleKey(item) === key);
    const nextList = currentlySaved
      ? savedArticles.filter((item) => getArticleKey(item) !== key)
      : [article, ...savedArticles];

    setSavedArticles(nextList);
    writeStorage(BOOKMARKS_KEY, nextList);

    const idStr = String(article._id || '');
    if (user && !idStr.startsWith('demo-') && !idStr.startsWith('seed-')) {
      try {
        const target = /^[a-f0-9]{24}$/i.test(String(article._id)) ? article._id : article.slug;
        if (target) await api.toggleBookmark(target);
      } catch {
        notify(currentlySaved ? 'Removed from this browser.' : 'Saved on this browser (cloud sync pending).', true);
        return;
      }
    }
    notify(currentlySaved ? 'Removed from Saved Articles.' : 'Saved to your reading list.');
  }, [savedArticles, user, notify]);

  const updatePreferences = useCallback(async (patch) => {
    const nextPatch = Object.prototype.hasOwnProperty.call(patch, 'preferredCountry')
      ? { ...patch, countrySelected: Boolean(patch.preferredCountry) }
      : patch;
    const next = { ...preferences, ...nextPatch };
    setPreferences(next);
    if (Object.prototype.hasOwnProperty.call(patch, 'preferredCountry')) {
      setSelectedCountry(patch.preferredCountry || '');
    }
    if (user) {
      try {
        const res = await api.updatePreferences(patch);
        if (res?.user) setUser(res.user);
      } catch (err) {
        notify(err.message || 'Saved locally; could not sync preferences.', true);
        return;
      }
    }
    notify('Preferences updated.');
  }, [preferences, user, notify]);

  const updateProfile = useCallback(async (patchOrName) => {
    const body = typeof patchOrName === 'string' ? { name: patchOrName } : patchOrName;
    const res = await api.updateProfile(body);
    if (res?.user) {
      setUser(res.user);
      notify('Profile updated.');
    }
    return res?.user;
  }, [notify]);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setSavedArticles([]);
    try {
      localStorage.removeItem(BOOKMARKS_KEY);
    } catch {
      // Non-fatal
    }
    notify('Signed out cleanly.');
  }, [notify]);

  const value = useMemo(() => ({
    user,
    setUser,
    refreshMe,
    authReady,
    authModal,
    setAuthModal,
    hydrateUserSession,
    signOut,
    countries,
    priorityData,
    selectedCountry,
    setSelectedCountry,
    savedArticles,
    isSaved,
    toggleBookmark,
    preferences,
    updatePreferences,
    updateProfile,
    introOpen,
    completeIntro,
    replayIntro,
    effectiveReducedMotion: osReducedMotion || preferences.reducedMotion,
    toast,
    notify
  }), [
    user, refreshMe, authReady, authModal, hydrateUserSession, signOut,
    countries, priorityData, selectedCountry, savedArticles, isSaved, toggleBookmark,
    preferences, updatePreferences, updateProfile, introOpen, completeIntro, replayIntro,
    osReducedMotion, toast, notify
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
