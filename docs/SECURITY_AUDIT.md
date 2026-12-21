# ORBINETRA — Security Audit Report

**Audit Date:** 2026-12-21  
**Scope:** Full-stack backend (`server/src`), database models (`MongoDB`/`Mongoose`), authentication & OTP flows, file upload pipeline, AI research/image pipelines, frontend (`client/src`), and `npm audit --json`.

---

## 1. Confirmed Defects Discovered & Remediated

| ID | Severity | Component / File(s) | Vulnerability / Weakness | Repair Applied & Verification |
|---|---|---|---|---|
| **SEC-01** | High | `utils/jwt.js`, `models/User.js`, `middleware/auth.js`, `authController.js`, `userController.js` | Issued JWTs remained valid after `logout`, `changePassword`, or `resetPassword` because sessions lacked token versioning. | Added `tokenVersion` (`select: false`) to `User` schema, embedded `tv` claim in `createToken()`, enforced `(payload.tv ?? 0) === (user.tokenVersion ?? 0)` in `requireAuth`/`optionalAuth`, and incremented `tokenVersion` on `logout`, `changePassword`, and `resetPassword`. Verified via `enterpriseAudit.test.js` (`401` after revocation). |
| **SEC-02** | High | `models/User.js` | Pre-update immutability hook checked top-level updates/`$set`, missing `$unset`, `$rename`, `$setOnInsert`, and aggregation-pipeline updates for `email` / `userId`. | Upgraded `inspectUpdateForImmutableFields` to scan all update operators and pipeline stages across `findOneAndUpdate`, `updateOne`, `updateMany`, `findOneAndReplace`, and `replaceOne`. Verified `EMAIL_IMMUTABLE` & `USER_ID_IMMUTABLE` rejection in `enterpriseAudit.test.js`. |
| **SEC-03** | High | `controllers/newsExplorerController.js`, `services/eventService.js` | `/api/news/search` accepted unvalidated query objects (e.g. `category[$ne]=World` NoSQL operator risk) and `eventService` compiled unescaped user `state` into `new RegExp(...)`. | Added Zod `searchQuerySchema` & `latestQuerySchema` string/date validation (`validIsoDate` + `parseStrictIsoDate`) and escaped regex metacharacters via `escapeRegex()`. Verified `400` on `category[$ne]=World` & `2026-02-31`, `200` on `[unclosed` in `enterpriseAudit.test.js`. |
| **SEC-04** | High | `services/NewsFactVerificationService.js` | Domain classifier promoted arbitrary `*.official.*`, `police.*`, `court.*` subdomains and trusted LLM-supplied `isOfficialDocument: true` to Tier A. | Restricted Tier-A to curated government/institutional domains (`.gov`, `.gov.*`, `.nic.in`, `.edu`, `.ac.in`, explicit institutional allowlist) and removed `isOfficialDocument` bypass. Verified `official.fakeblog.com` resolves to Tier `C` in `enterpriseAudit.test.js`. |
| **SEC-05** | Medium | `services/AIImageGenerationService.js` | Remote image URL fetch lacked strict private-network SSRF checks and magic-byte image verification. | Enforced HTTPS-only public host validation (blocking loopback/private IPv4/IPv6 ranges) and `sharp` metadata signature validation. |
| **SEC-06** | Medium | `controllers/aiController.js`, `newsExplorerController.js`, `routes/*.js`, `app.js`, `AboutPage.jsx` | Internal filesystem `storagePath`, AI prompts, AI daily spend, raw `SyncJob` errors, and `ai_research` SSE events were readable without staff auth; `AboutPage.jsx` mentioned `NEWSAPI_AI_API_KEY`; CORS omitted `X-Request-Id`; `Referer` missing from prod CSRF fallback. | Attached `optionalAuth` on public telemetry/SSE routes and stripped internal fields for non-staff; removed internal key naming from `AboutPage.jsx`; added `Referer` fallback in prod CSRF check and `X-Request-Id` to CORS `allowedHeaders`. Verified via `enterpriseAudit.test.js`. |
| **SEC-07** | Medium | `controllers/authController.js`, `routes/userRoutes.js`, `app.js` | Login returned early on missing user (observable timing difference vs Argon2id verify); OTP attempt counter & `AvatarUpload` lock lacked atomic `findOneAndUpdate`; avatar/password endpoints lacked focused rate limits. | Added dummy Argon2id verification on missing user, atomic `$lt` attempt increment + single-use OTP consumption, atomic `AvatarUpload` lock with failure rollback, and focused `avatarLimiter`, `avatarReadLimiter`, `passwordLimiter`, `refreshLimiter` (`max: 8`). |
| **SEC-08** | Medium | `utils/formatters.js`, `NewsCard.jsx`, `ArticleDetailPage.jsx`, `AIResearchPanel.jsx`, `AIAdminSection.jsx` | External `sourceUrl` links rendered directly in `<a href>` without protocol filtering (`javascript:` risk). | Added `safeExternalUrl()` allowing only `http:` / `https:` URLs plus `rel="noopener noreferrer"`. |
| **SEC-09** | Medium | `middleware/errorHandler.js`, `services/aiConfigService.js` | Error logs and provider URL error strings risked leaking bearer tokens, API query keys, or OTPs. | Added `redactSensitive()` across error handler logs and AI URL diagnostics alongside `[req.id]` correlation IDs. |
| **SEC-10** | Low | `services/avatarStorageService.js` | Selecting `AVATAR_STORAGE_PROVIDER=s3` inaccurately reported `configured: true, persistent: true`. | Fixed `getAvatarStorageStatus()` to return `configured: false, persistent: false` until an S3 SDK adapter is implemented. |

---

## 2. Dependency Vulnerability Audit (`npm audit --json`)

`npm audit --json` after final edits reports **5 advisories** (0 low, 1 moderate, 2 high, 2 critical), all requiring SemVer-major upgrades:

| Package | Severity | Advisories Reported | Fix Available | Status |
|---|---|---|---|---|
| `mongodb` (transitive via `mongoose`) | Critical | Driver SRV validation redirect; timeout cross-reply exposure; OIDC environment confusion | `mongoose@9.13.6` (SemVer-major) | **OPEN** — Requires scheduled major upgrade + compatibility testing |
| `mongoose` (`^8.9.5`) | Critical | Transitive `mongodb` advisory chain | `mongoose@9.13.6` (SemVer-major) | **OPEN** — Schedule tested upgrade to Mongoose 9 |
| `react-router` / `react-router-dom` | High / Moderate | Open redirect via backslash/tab paths; constructor injection in SSR hydration; `matchPath` ReDoS | `react-router-dom@7.18.8` (SemVer-major) | **OPEN** — Note app is CSR only (no SSR hydration used), internal paths sanitized; upgrade to RR v7 planned |
| `zod` (`^3.24.1`) | High | Memory exhaustion on oversized constrained collections | `zod@4.6.7` (SemVer-major) | **OPEN** — Express JSON payload size cap & explicit `max()` bounds mitigate locally |

---

## 3. Credential Hygiene Advisory
- No API keys or secrets exist in client-side `client/src` or `VITE_*` variables (`0` confirmed).
- `.env` contains active development credentials (`GNEWS_API_KEY`, `NEWS_API_KEY`, `APILAYER_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `SMTP_PASS`, etc.). **Before production launch**, generate fresh production-only `JWT_SECRET`, distinct `OTP_HASH_SECRET` (`>= 32` random bytes each), new Gmail/SMTP App Password, and replacement API keys for `NEWSCATCHER_API_KEY` (currently HTTP `401`), plus store them strictly in the host's secret manager (never `.env` in Git).
