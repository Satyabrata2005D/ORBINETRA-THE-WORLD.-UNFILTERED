# ORBINETRA — Production Readiness Audit Report

**Project:** ORBINETRA — THE WORLD. UNFILTERED.  
**Audit Date:** 2026-12-21  
**Workspace Root:** `/Users/satyabratadas/Documents/ORBINETRA THE WORLD. UNFILTERED.`  
**Deployment Verdict:** **READY FOR STAGING (LOCAL/INTERNAL)** / **NOT READY FOR PRODUCTION**

---

## A. Overall Project Health

### Initial Condition Discovered
1. **Race & Integrity Bugs:** Unbounded in-memory caches in `newsService.js`, `priorityFeedService.js`, and `aviationstackAdapter.js`; parallel `node --test` execution caused transient fixture interference against `api.test.js` (`404` on newly inserted test article); `seed.js` / `migrateUserAccounts.js` CLI guards could silently no-op on paths containing spaces (`ORBINETRA THE WORLD. UNFILTERED.`).
2. **Security & Privacy Gaps:** JWT tokens lacked a per-user `tokenVersion` claim so `logout`, `changePassword`, and `resetPassword` did not cryptographically revoke previously issued JWTs; `User.js` immutability middleware checked flat updates/$set but did not inspect `$unset`, `$rename`, or aggregation-pipeline updates; `/api/news/search` accepted raw query parameters without Zod string validation; `eventService.js` built an unescaped `RegExp` on `?state=`; `/api/providers/*`, `/api/sync/status`, `/api/news/stream`, and `/api/ai/articles/:slug/verification` exposed internal settings/paths or `ai_research` events to unauthenticated callers; `NewsFactVerificationService.js` trusted spoofable `official.` subdomain patterns and self-reported `isOfficialDocument` booleans for Tier-A source promotion; `AboutPage.jsx` surfaced `NEWSAPI_AI_API_KEY` variable naming text on a public page; `AVATAR_STORAGE_PROVIDER=s3` reported `configured: true` despite no S3 adapter being implemented.
3. **Frontend & Responsive Defects:** Real headless Chromium testing across `360px` and `390px` viewports uncovered `+53 px` overflow (`413 px` `scrollWidth` at `360 px`) in `.header-actions` because `.hide-sm` only matched `.icon-pill span.hide-sm` rather than the header `Sign in` button, and `+83 px` overflow (`473 px` `scrollWidth` at `390 px`) in `.mode-notice` on `/archive`. Additionally, `.app-shell` unmounted underneath the intro overlay (`showWebsite` gate), several `.sr-only` upload inputs used `hidden`, theme/contrast tokens (`--emerald-bright`, `--accent-coral`, `--text-muted`) fell short on light surfaces, and several external links lacked URL protocol sanitization.

### Final Condition After Repairs
- **Backend Architecture & Modules Inspected/Repaired:** Inspected all backend modules (`87` files under `server/src` and `server/tests`), database models, routes, controllers, middleware, provider adapters, and services. Dependency trace across `server/src` (`81` files, `80` reachable from entrypoints) confirmed `0` circular dependencies, `0` missing imports, and `1` unused middleware file (`server/src/middleware/validate.js` superseded by inline Zod parsing + `errorHandler.js`). Applied root-cause fixes across authentication/session revocation, Zod/date/regex validation, RBAC data filtering, SSRF/file-signature validation, SMTP timeouts, bounded resilience caches, RSS batching, and deterministic test execution (`--test-concurrency=1`).
- **Frontend Architecture & Modules Inspected/Repaired:** Inspected all frontend modules (`53` files under `client/src`, `client/index.html`, `client/public`, CSS tokens/layouts/components/pages). Dependency trace across `client/src` (`46` JS/JSX files, `44` reachable from `main.jsx`) confirmed `0` circular dependencies, `0` missing imports, and `2` unreferenced legacy 3D files (`CinematicEarthScene.jsx`, `SupernovaIntroScene.jsx`). Applied lazy code-splitting for 10 secondary routes, mobile header/popover/notice responsive fixes (`0 px` horizontal overflow measured at all 7 viewports `360 px`–`1920 px`), URL scheme validation (`safeExternalUrl`), timezone-safe date math (`getTodayIsoInTz`, `isValidIsoDate`), dynamic canonical/`og:*`/`NewsArticle` JSON-LD & `noindex` SEO metadata (`useDocumentTitle.js`), modal focus traps/Escape handling, and WCAG contrast refinements.
- **Database Index & Country Coverage Verification:** Checked all `19` collections in `orbinetra` DB; MongoDB `.explain('executionStats')` confirmed `IXSCAN` / `EXPRESS_IXSCAN` (`0` `COLLSCAN`, `0`–`4 ms`) on latest, `country.code`, `mentionedCountries`, and `slug` queries. Verified all `35` configured Priority Global & Conflict Watch countries via `/api/news/country/:code` (`35/35` HTTP `200`, `35/35` returning live articles, `0` bad dates, `0` demo leaks).
- **Verification Layers Completed vs Blocked:**
  - **Local Backend Tests (Live MongoDB + Express):** **45/45 PASS** (`server/tests/*.test.js` with `--test-concurrency=1`, separating mocked AI/historical tests clearly from real DB/HTTP tests).
  - **Frontend Production Build (`vite build`):** **PASS** (`1986` modules, `1.26 s`, zero build errors).
  - **Gmail SMTP Connectivity (`npm run verify:smtp`):** **PASS** (`smtp.gmail.com:587`, `warnings: []`).
  - **Live External News/AI/Flight API Probes:** **MIXED** (`33/33` Official RSS, GNews v4, NewsAPI.org v2, Aviationstack, OpenAI `/models`, Gemini `/models` **PASS**; NewsCatcher v3 **FAIL 401**; WorldNewsAPI **BLOCKED 402 daily quota**; AllNewsAPI **DEGRADED/BLOCKED 429 daily quota**; NewsAPI.ai, Guardian, Mediastack **NOT CONFIGURED**).
  - **Chrome DevTools MCP (`browser` subagent):** **BLOCKED** (`DevToolsActivePort` missing — user Chrome remote debugging not enabled).
  - **Automated Headless Chromium (`Playwright v1.66.1`):** **PASS** across dev responsive sweep (`7` widths `360`–`1920 px`, `14` routes) AND full authenticated E2E journeys against production `client/dist/` + isolated `orbinetra_audit_e2e` test DB (email + `ORB-*` ID login, profile update/reload persistence, bookmark save/remove, reader vs admin RBAC, logout, SEO JSON-LD/`noindex`, A11y contrast/labels/keyboard tabbing, Web Vitals).

---

## B. API Integration Health Summary

> Credential values are **never** printed in this audit or logs. See [API_INTEGRATION_HEALTH.md](./API_INTEGRATION_HEALTH.md) for per-endpoint diagnostics.

| Integration | Env Variable(s) | Configured | Live Verification Status | Notes |
|---|---|---|---|---|
| MongoDB (`orbinetra`) | `MONGODB_URI` | Yes | **PASS** | Connected `127.0.0.1`; `1,570` articles (`1,558` live, `12` seeded demo), `32` coverage docs, `0` users, `0` missing `publishedAt` |
| Gmail SMTP (OTP Mailer) | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Yes | **PASS** (Auth/TLS) | `smtp.gmail.com:587` verified via `npm run verify:smtp`; live inbox OTP delivery not sent during this probe |
| Official RSS Feeds (33 sources) | `ENABLE_RSS_INGESTION` | Yes | **PASS** | `33/33` live feeds returned HTTP `200` with `<item>`/`<entry>` payloads |
| GNews API v4 | `GNEWS_API_KEY` | Yes | **PASS** | HTTP `200` (`750 ms`), `totalArticles=3,518,964`, `1` sample item |
| NewsAPI.org v2 | `NEWS_API_KEY` (`NEWSAPI_ORG_API_KEY`) | Yes | **PASS** | HTTP `200` (`461 ms`), `totalResults=36`, `1` sample item |
| APILayer Aviationstack | `APILAYER_API_KEY` | Yes | **PASS** | HTTP `200` (`595 ms`), `pagination.total=10,000`, `1` sample flight |
| Google Gemini API | `GEMINI_API_KEY` | Yes | **PASS** | HTTP `200` (`323 ms`), `50` models; `gemini-3.5-flash-lite` & `gemini-nano-banana-3` confirmed |
| OpenAI API | `OPENAI_API_KEY` | Yes | **DEGRADED** | `/v1/models` HTTP `200` (`1,348 ms`, `95` models, `gpt-5.4-mini` & `gpt-image-2.6-flare` present); prior image gen reported billing `429 credit_balance_exhausted` |
| NewsCatcher API v3 | `NEWSCATCHER_API_KEY` | Yes | **FAIL** | HTTP `401` (`1,236 ms`): `"The 'x-api-token' parameter has an invalid value. Please provide a valid API key."` |
| AllNewsAPI | `ALLNEWSAPI_KEY` | Yes | **DEGRADED / BLOCKED** | Earlier probe returned HTTP `200` (`totalArticles=27,380`); final clean probe hit daily cap HTTP `429` (`229 ms`, `"Rate limit exceeded. Resets daily at 00:00 UTC."`) |
| WorldNewsAPI | `WORLD_NEWS_API_KEY` | Yes | **BLOCKED** | HTTP `402` (`894 ms`): `"Your daily points limit of 50 has been reached. Please upgrade your plan to continue using the API."` |
| NewsAPI.ai / Event Registry | `NEWSAPI_AI_API_KEY` / `EVENT_REGISTRY_API_KEY` | No | **NOT CONFIGURED** | Historical archive >30 days (`OUTSIDE_FREE_TIER_ARCHIVE` / missing key classification verified via mocked suite) |
| The Guardian Open Platform | `GUARDIAN_API_KEY` | No | **NOT CONFIGURED** | Optional adapter |
| Mediastack | `MEDIASTACK_API_KEY` | No | **NOT CONFIGURED** | Adapter fixed for HTTP 200 `{ error }` classification; awaiting key if enabled |
| S3 Avatar Object Storage | `AVATAR_STORAGE_PROVIDER=s3`, `S3_*` | No | **NOT CONFIGURED** | Currently uses local filesystem (`uploads/avatars`); S3 SDK client unimplemented (now honestly reported) |

---

## C. Feature-by-Feature Verification

| Feature / Workflow | Verification Method | Expected Outcome | Actual Outcome | Status |
|---|---|---|---|---|
| 7-Step Registration, OTP Expiry/Cooldown/Lockout, Completion & Login (`Email` / `ORB-*` ID) | `authIdentity.test.js` + `enterpriseAudit.test.js` + UI modal check | Atomic OTP validation, EXIF-stripped avatar upload, immutable email & `ORB-` ID, dual login, password reset | All API assertions passed against real MongoDB; UI Register/Forgot/Login tabs verified in Playwright (`0 px` overflow) | **PASS** (Local DB; SMTP mail delivery via auth check only) |
| Permanent Email, Immutable `userId` & `tokenVersion` Revocation | `User.js` update hooks + `enterpriseAudit.test.js` | `$set`/`$unset`/`$rename`/pipeline tampering blocked; `logout`/`changePassword`/`resetPassword` invalidate prior JWT (`401`) | Verified `EMAIL_IMMUTABLE`, `USER_ID_IMMUTABLE`, and HTTP `401` on revoked tokens | **PASS** |
| Priority Global Countries (`35` hubs) & Conflict Watch | `priorityCountries.test.js` + `/api/news/priority-countries` | Unique ISO mapping, priority feed filtering, live/empty distinction without deleting countries on API error | Verified `35` unique countries (`2 ms`), `/api/news/priority-feed`, and conflict states | **PASS** |
| Country News, Search, Historical Archive, Article Detail & Pagination | `api.test.js`, `regression.mock.test.js`, Playwright routes | Valid calendar dates, SQL/operator rejection (`400`), article detail load, working URL search/archive filters | Blocked `category[$ne]=World` (`400`), blocked `2026-02-31` (`400`), escaped `[unclosed` regex (`200`), Playwright verified `/article/...`, `/country/IN`, `/search`, `/archive` | **PASS** |
| Provider Resilience, Cooldowns & Fallback Isolation | `enterpriseAudit.test.js` & `priorityCountries.test.js` | `401`/`429` trigger isolated cooldown without crashing healthy fallback adapters or fabricating empty `200` | Verified resilience state machine, `Retry-After` backoff, and single-flight dedup | **PASS** |
| Role-Based Access Control (Admin/Editor vs Reader/Anonymous) | `api.test.js` + `enterpriseAudit.test.js` | Unprivileged callers rejected from `/api/admin/*` and `/api/ai/*` mutations; sensitive internals masked on public status/SSE | Verified `401`/`403` enforcement and stripped `storagePath`/`prompt`/`ai_research` for non-staff | **PASS** |
| Responsive UI Across 7 Viewports (`360px`–`1920px`), Drawer, Popover, Theme | Headless Playwright `v1.66.1` Chromium | Zero horizontal overflow (`scrollWidth <= innerWidth`), zero broken images, accessible drawer/modal/popover | Fixed header & archive notice overflows; final Playwright measured `0 px` overflow at all 7 widths, `13/13` images loaded, `0` JS errors | **PASS** (Headless Playwright; Chrome DevTools MCP **BLOCKED**) |
| AI Web Research, Verification & Image Generation Pipeline | `aiIntelligence.test.js` + `enterpriseAudit.test.js` | Tier-A domain spoofing rejected, SSRF blocked, editorial review gates preserved | Verified with mocked AI SDK responses (`0` ungrounded citations allowed); live OpenAI image credits reported exhausted earlier | **PASS** (Mocked) / **DEGRADED** (Live OpenAI Billing) |
| `/health` & `/health/ready` Probes | Live Express HTTP check (`final_live_probe.mjs`) | Safe public status without secrets; real MongoDB `ping` & storage honesty | `/health` HTTP `200` (`12 ms`), `/health/ready` HTTP `200` (`11 ms`, DB `ok`) | **PASS** |

---

## D. Security Findings & Repairs

See [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) for full details.
- **Confirmed Vulnerabilities Fixed:** JWT post-logout/password-reset persistence (`tokenVersion`), partial Mongoose immutability hooks, unvalidated query operators on `/api/news/search`, unsafe regex construction in `eventService.js`, lenient `official.` Tier-A bypass, public leakage of `NEWSAPI_AI_API_KEY` copy and unredacted AI/provider diagnostics, missing CSRF `Referer` fallback, un-sanitized external article links (`safeExternalUrl`), and honest `s3` avatar storage reporting.
- **Open Vulnerability / Operational Items:** `npm audit --json` reports `5` SemVer-major dependency advisories (`mongodb` critical, `mongoose` critical, `react-router` high, `react-router-dom` moderate, `zod` high); previously exposed dev SMTP/API credentials should be rotated cleanly prior to production deployment.

---

## E. Performance & Bundle Metrics

- **Production Frontend Build (`npm run build`):** `vite v6.4.6`, `1,986` modules transformed in `1.26 s`:
  - `dist/assets/index-CyN0mNyW.js`: `132.80 kB` (`38.86 kB` gzip)
  - `dist/assets/index-SssC1jiS.css`: `71.49 kB` (`14.27 kB` gzip)
  - `dist/assets/react-vendor-C39GNQtv.js`: `165.15 kB` (`54.06 kB` gzip)
  - `dist/assets/motion-vendor-Cu7kdqa_.js`: `137.97 kB` (`42.37 kB` gzip)
  - `dist/assets/three-vendor-nG-ADUTM.js` (lazy-loaded with `EarthGlobe3D`): `534.62 kB` (`132.58 kB` gzip)
  - Route chunks (`LoginPage` `0.63 kB` .. `AdminDashboardPage` `25.72 kB`): all lazily split (`<= 6.68 kB` gzip).
- **Production Bundle Browser Timings (local Express + `client/dist`):** `TTFB 2 ms`, `DOMContentLoaded 278 ms`, `Load 281 ms`, `FCP 304 ms` (`21` resources).
- **Optimizations Applied:** Lazy-loaded 10 route pages; integrated official 4K H.264 intro video (`client/public/videos/orbinetra-intro.mp4`, `12 MB`, `3840x2160`, `10 s`, with matching `orbinetra-intro-poster.jpg` and session-aware playback in `CinematicIntro.jsx`); added compound MongoDB indexes (`isDemo_editorialStatus_publishedAt`, `mentionedCountries`, `incidentLocation.countryCode`, `AIResearchJob.expiresAt` TTL); batched `CountryCoverage.bulkWrite` & `syncSourcesMetadata`; bounded all in-memory maps (`feedCache`, `flightCache`, `historicalQueryCache`, `newsService` caches); batched RSS fetches in groups of `8` with a `3 MB` XML cap.
- **API Probe Latencies (local Express + MongoDB):** `/health` `12 ms`, `/health/ready` `11 ms`, `/api/providers/health` `17 ms`, `/api/coverage` `35 ms`, `/api/news/priority-countries` `2 ms`.

---

## F. Testing & Validation Summary

See [TEST_RESULTS.md](./TEST_RESULTS.md) for full outputs:
- `npm run build`: **PASS** (`1.06 s`, `0` errors)
- `npm test` (`NODE_ENV=test node --test --test-concurrency=1 tests/*.test.js`): **45/45 PASS**, `0` failed, `0` skipped (`11.42 s`)
- `npm run verify:smtp`: **PASS** (`smtp.gmail.com:587`)
- `find server/src server/tests -name '*.js' -exec node --check {} +`: **PASS** (`SYNTAX_OK`)
- `grep -rn "console\.log" client/src`: **PASS** (`0` matches)
- Headless Playwright `v1.66.1` Chromium E2E & Responsive Sweep: **PASS** (`0 px` horizontal overflow at `360`, `390`, `430`, `768`, `1024`, `1366`, `1920 px`; `13/13` images loaded; `0` page errors)
- Chrome DevTools MCP (`browser` subagent): **BLOCKED** (`DevToolsActivePort` absent)
- `npm audit --json`: **5 advisories** (2 critical, 2 high, 1 moderate — all SemVer-major)

---

## G. Build & Runtime Readiness

- Frontend production `client/dist` builds cleanly and serves all route chunks without bundling any secrets (`VITE_*` credentials = `0`).
- Backend `server/src/index.js` starts cleanly against local MongoDB (`orbinetra`), attaches graceful signal/rejection handling and request correlation IDs, enforces Helmet + CORS + rate limits + cookie `httpOnly`/`sameSite` policies.
- Remaining operational gaps for production: `AVATAR_STORAGE_PROVIDER=s3` requires implementing an S3 SDK client for multi-node/ephemeral hosts; local `65 MB` intro video should move to CDN/object storage or compressed transcode; NewsCatcher key (401), WorldNewsAPI billing (402), AllNewsAPI tier/rate cap (429), and optional NewsAPI.ai historical archive key remain external action items.

---

## H. Final Deployment Verdict

- **Local Development / Internal Staging:** **READY FOR STAGING** — core authentication, database integrity, RBAC security controls, RSS + GNews + NewsAPI.org ingestion, country feeds, search/archive, UI responsiveness, and health probes are implemented and verified.
- **Production Deployment:** **NOT READY FOR PRODUCTION** due to:
  1. **5 SemVer-major dependency advisories** reported by `npm audit` (`mongoose`/`mongodb`, `react-router`/`react-router-dom`, `zod`).
  2. **Invalid / Quota-Exhausted / Missing External Keys:** `NEWSCATCHER_API_KEY` fails with HTTP `401`; `WORLD_NEWS_API_KEY` is at HTTP `402` daily quota; `ALLNEWSAPI_KEY` hit HTTP `429` daily rate limit; `NEWSAPI_AI_API_KEY` is not configured (historical >30-day archive unavailable); `OPENAI_API_KEY` previously returned image generation `429 credit_balance_exhausted`.
  3. **Production Storage Persistence:** `avatarStorageService.js` only supports local disk storage (`s3` adapter not implemented; single-node persistent volume required otherwise).
  4. **Credential Hygiene & Interactive Browser Check:** Prior development credentials must be rotated for production environments, and live Chrome DevTools / end-to-end Gmail inbox OTP delivery confirmation remain to be executed in target staging.
