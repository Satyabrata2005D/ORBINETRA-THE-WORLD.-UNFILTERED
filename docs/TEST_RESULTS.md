# ORBINETRA — Automated & Live Test Results Report

**Executed:** 2026-12-21 (Fresh run after final edit; zero stale results reused)  
**Environment:** macOS, Node `v26.5.0`, npm `11.17.0`, MongoDB `127.0.0.1` (`orbinetra` DB)

---

## 1. Execution Scope Distinction

| Verification Category | Execution Mode | Environment / Fixtures | Result |
|---|---|---|---|
| **Backend Automated Test Suite** | Live Express + real local MongoDB + mocked AI/historical SDKs | Dedicated per-run fixtures (`cleanupIds`), cleaned up after run; `node --test --test-concurrency=1` | **46 / 46 PASS** (`0 fail`, `0 skipped`, `13.58 s`) |
| **Frontend Production Build** | `vite build` (`vite v6.4.6`) | Local workspace | **PASS** (`1,984` modules, `2.11 s`, `0` errors) |
| **SMTP Auth Verification** | Live TLS handshake + AUTH to `smtp.gmail.com:587` | Local `.env` credentials (`npm run verify:smtp`) | **PASS** (`ok: true`, `warnings: []`) |
| **Static Syntax & Log Hygiene** | `node --check` on all server JS files + `grep` in `client/src` | Workspace files | **PASS** (`SYNTAX_OK`, `0` `console.log` in `client/src`) |
| **Database Index & Country Sweep** | `.explain('executionStats')` + `GET /api/news/country/:code` for all `35` priority countries | `orbinetra` MongoDB + in-process Express | **PASS** (`0 COLLSCAN`, `35/35` HTTP `200`, `35/35` live articles, `0` bad dates) |
| **Live Health & External Providers** | Real HTTPS `fetch()` (`1` minimal probe per key) | `.env` keys, sequential execution | **PASS** (RSS `33/33`, GNews, NewsAPI.org, Aviationstack, Gemini, `/health`, `/health/ready`); **FAIL** (NewsCatcher `401`); **BLOCKED/DEGRADED** (WorldNewsAPI `402`, AllNewsAPI `429`, OpenAI billing note); **NOT CONFIGURED** (NewsAPI.ai, Guardian, Mediastack) |
| **Headless Browser Responsive & Chrome E2E** | Headless Chromium + Chrome (`channel: chrome`) via Playwright `v1.66.1` | Live Vite (`http://localhost:5173`) & single-port full-stack (`http://localhost:5001`) | **PASS** (`0 px` overflow across all 7 widths & `14` routes, `0` CSP/page/5xx/429 errors, plus Root 4K Cinematic Intro Tests A-H) |
| **Headless Production E2E, SEO, A11y & Web Vitals** | Headless Chromium via Playwright `v1.66.1` | Built `client/dist/` + isolated `orbinetra_audit_e2e` test DB (dropped cleanly after) | **PASS** (10/10 auth/profile/bookmark/RBAC journeys, SEO JSON-LD/`noindex`, A11y `0` missing labels/alts/names, `FCP 304 ms`) |
| **Chrome DevTools MCP Subagent** | Chrome DevTools protocol | Local macOS Chrome profile (`DevToolsActivePort`) | **BLOCKED** (`ENOENT ... DevToolsActivePort`) |

---

## 2. Backend Test Suite Breakdown (`npm test`)

Command: `npm test` -> `NODE_ENV=test node --test --test-concurrency=1 tests/*.test.js`

| Test File | Tests | Passed | Failed | Notes (Real vs Mocked) |
|---|---|---|---|---|
| `server/tests/aiIntelligence.test.js` | 6 | 6 | 0 | `5` **MOCKED** AI/research/image SDK tests + **Real** rule-based `NewsFactVerificationService` |
| `server/tests/api.test.js` | 6 | 6 | 0 | **Real** HTTP & MongoDB tests (`/api/news`, `/api/news/by-date`, `/api/articles/:slug`, `/api/coverage`, `/api/events`, RBAC) |
| `server/tests/authIdentity.test.js` | 7 | 7 | 0 | **Real** Express + MongoDB + Sharp EXIF + Argon2id/bcrypt migration + 7-step OTP registration/login/reset flow |
| `server/tests/enterpriseAudit.test.js` | 6 | 6 | 0 | **Real** HTTP & MongoDB security/RBAC/immutability/`tokenVersion`/NoSQL-injection/ReDoS/calendar/S3-status tests + `providerResilience` isolation |
| `server/tests/newsletterAlerts.test.js` | 1 | 1 | 0 | **Real** Express + MongoDB + **MOCKED** mail transport: guest breaking subscribe, registered one-click India (`IN`) region subscribe, spoofing guard, targeted `IN` vs `US`/breaking delivery, dedup, authenticated unsubscribe & HMAC token unsubscribe |
| `server/tests/priorityCountries.test.js` | 5 | 5 | 0 | **Real** `35` priority countries, `/api/news/priority-countries`, `/api/news/priority-feed`, cooldowns, frontend selector data wiring |
| `server/tests/regression.mock.test.js` | 15 (10 sub-blocks) -> reported as 10 `test()` cases | 10 | 0 | **MOCKED** EventRegistry, Minute Stream, NewsCatcher v3, AllNewsAPI, WorldNewsAPI, Aviationstack, Mediastack + Real Chinakuri event clustering |
| **Total** | **46** | **46** | **0** | **100% pass after fixing `optionalAuth` field projection (`name`, `countryOfOrigin`, `preferences`) + earlier parallel DB race (`--test-concurrency=1`)** |

---

## 3. Responsive & Headless Browser Verification (`Playwright v1.66.1` Chromium)

Executed against live Vite + Express server (server daemon cleanly terminated afterward; zero persistent mutations):

| Viewport Width (`WxH`) | Observed `scrollWidth` | Overflow (`px`) | Header Height | `<h1>` Present |
|---|---|---|---|---|
| `360 x 800` (Mobile) | `360 px` | `0 px` | `69 px` | Yes |
| `390 x 844` (Mobile) | `390 px` | `0 px` | `69 px` | Yes |
| `430 x 932` (Mobile) | `430 px` | `0 px` | `69 px` | Yes |
| `768 x 1024` (Tablet) | `768 px` | `0 px` | `69 px` | Yes |
| `1024 x 768` (Laptop) | `1024 px` | `0 px` | `69 px` | Yes |
| `1366 x 768` (Desktop) | `1366 px` | `0 px` | `69 px` | Yes |
| `1920 x 1080` (Large) | `1920 px` | `0 px` | `69 px` | Yes |

### Interactive & Route Verification Outcomes
- **Cinematic Intro Lifecycle:** Full-screen 4K intro completes naturally into the live homepage (zero Skip or Mute pill chrome).
- **Mobile Navigation Drawer (`390 x 844`):** Opened (`x: 0, y: 68, width: 390, height: 776`) and closed on `Escape`.
- **Mobile Country Selector Popover (`390 x 844`):** Opened within viewport (`x: 12..378, width: 366`, `fitsViewportWidth: true`), live search `"India"` matched `1` entry.
- **Mobile Auth Modal (`390 x 844`):** Opened (`x: 12..378, width: 366`, `overflowInModal: 0`), Register Step 1 file input rendered (`registerWorked: true`), Forgot Password view switched cleanly (`forgotWorked: true`), closed via `Escape`.
- **Theme Toggle (`1366 x 768`):** Switched `emerald` <-> `midnight` via DOM `data-theme` attribute cleanly.
- **Routes Audited (`14` routes):** `/` , `/article/:slug`, `/latest`, `/breaking`, `/world`, `/country`, `/country/IN` (`0 px` mobile & desktop overflow), `/search` (`0 px` overflow), `/archive?country=US&preset=yesterday` (`0 px` overflow), `/category/World`, `/saved`, `/profile`, `/about`, `/contact`, `/admin` — all rendered expected `<h1>` headings with `0` React error boundary fallbacks, `0` uncaught `pageerror` exceptions, `0` 5xx/429 responses, and `14/14` homepage images loaded (`brokenCount: 0`).
  *(Note: expected HTTP `401` console logs appeared on unauthenticated `GET /api/auth/me` probes, and aborted fetches logged `net::ERR_ABORTED` on rapid route transitions/StrictMode cleanup.)*
- **Root 4K Cinematic Intro, 3D Earth Hero & Global Dispatch Verification (`verify_phase11_intro.mjs` & Real Chrome `http://localhost:5001/`):** Confirmed fixed `100vw × 100vh` (`z-index: 99999`) full-screen intro (`3840x2160`, `10 s`, sound-on attempt with automatic muted-autoplay + first-interaction unmute fallback, `playsInline`, `controls=false`, zero `.cinematic-intro-controls` / `.cinematic-skip-btn`), `.app-shell` hidden (`visibility: hidden`) until transition begins and cleanly visible afterwards, dark emerald `.hero-stage` with rotating 3D Earth Globe (`heroGlobeCanvasPresent: true`, `heroVideoCount: 0`) and live MongoDB coverage counters (`240+` / `40 countries covered live`, `Stories Covered`, `Tracked Cases & Events`, `LIVE DATA` / `33 verified sources`), `#global-dispatch` immediately below `.hero-stage`, zero `GLOBAL PRIORITY COUNTRIES` / `Top Global Economies` / `Conflict & Security Watch` rendered on `/`, clean fade out (`maxObservedIntroTime: 8.86 s <= 8.95 s`), `sessionStorage` `orbinetra-intro-v7-seen = "1"` preventing replay on internal nav (`/latest`, `/breaking`, `/`) and reloads, Footer `Replay Intro` playing with full unmuted audio (`muted: false, volume: 1`), mobile `390x844` `.hero-stage` clipping fixed (`fitsInsideHero: true`, `0 px` overflow), `prefers-reduced-motion` bypass, and immediate homepage fallback when the video request aborts.

---

## 4. Production Bundle, Authenticated E2E, SEO & Accessibility Verification (`Playwright` against `client/dist/` + `orbinetra_audit_e2e`)

- **Authenticated User Journeys (`10/10` Passed):** Email login -> `/profile` redirect; permanent `ORB-*` ID & verified badge visible; editable name persisted across reload; reader blocked on `/admin` (`Restricted to Administrator Role`); article detail `Save Story` bookmark added -> visible on `/saved` -> removed cleanly; `Sign out` cleared session; login via permanent `ORB-*` ID succeeded; admin role granted `/admin` dashboard & backfill UI access.
- **SEO Checks:** `/` (`WebSite` JSON-LD, `og:type=website`, `canonical`), `/article/:slug` (`NewsArticle` JSON-LD, `og:type=article`), `/404` & `/profile` (`meta[name="robots"] = "noindex, nofollow"`).
- **Accessibility & Contrast (`/, /article/:slug, /profile, /search, /archive`):** `h1Count = 1`, `missingAltImgs = 0`, `unlabelledInputs = []`, `unnamedControls = []`, keyboard `Tab` navigated 6 interactive elements consecutively, body/button/nav contrast measured `8.20:1` to `18.21:1` (`emerald` & `midnight`, with homepage `.hero-stage` dark backdrop behind light `h1`).
- **Web Vitals (local Express + `client/dist`):** `TTFB 2 ms`, `DOMContentLoaded 278 ms`, `Load 281 ms`, `FCP 304 ms` (`21` resources).

---

## 5. Production Bundle Output (`npm run build`)

- `dist/index.html`: `3.16 kB` (`1.17 kB` gzip)
- `dist/assets/index-B0RFZjV5.css`: `72.50 kB` (`14.45 kB` gzip)
- `dist/assets/index-Xo9J63ZT.js`: `127.86 kB` (`37.64 kB` gzip)
- `dist/assets/react-vendor-C39GNQtv.js`: `165.15 kB` (`54.06 kB` gzip)
- `dist/assets/motion-vendor-Dm1VTfBG.js`: `135.47 kB` (`41.91 kB` gzip)
- `dist/assets/three-vendor-nG-ADUTM.js`: `534.62 kB` (`132.58 kB` gzip) — lazy-loaded on Country Explorer globe mount only
- Lazy Route Chunks: `LoginPage` (`0.63 kB`) through `AdminDashboardPage` (`25.68 kB`).
