# ORBINETRA — Deployment Checklist

**Application Stack:** Node.js `v26.x` / Express (`server/`), React 18 + Vite 6 static SPA (`client/dist`), MongoDB (`mongoose`).  
**Current Gate:** Ready for Staging (single-node/local); **NOT READY FOR PRODUCTION** until items below are completed.

---

## 1. Mandatory Environment Variables (Production)

Configure via your hosting provider's encrypted secret manager (never commit `.env`):

- [ ] `NODE_ENV=production`
- [ ] `PORT` (assigned by host or `5001`)
- [ ] `CLIENT_URL` — Exact canonical HTTPS origin without trailing slash (e.g. `https://orbinetra.example.com`)
- [ ] `MONGODB_URI` — Managed TLS MongoDB connection string (separate from dev `pinnacle_news` / local DB)
- [ ] `JWT_SECRET` — Fresh `>= 32`-byte cryptographically random secret
- [ ] `OTP_HASH_SECRET` — Distinct `>= 32`-byte secret (do **not** reuse `JWT_SECRET` or any exposed dev key)
- [ ] `JWT_EXPIRES_IN=7d`
- [ ] `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_SECURE=false` (or `465`/`true`), `SMTP_USER`, `SMTP_PASS` (**must** use a freshly generated App Password — treat any previously screenshot-exposed password as revoked), `EMAIL_FROM`

---

## 2. External News & AI Provider Keys

- [ ] `NEWSCATCHER_API_KEY` — Replace current key (currently failing with HTTP `401 Invalid x-api-token`)
- [ ] `WORLD_NEWS_API_KEY` — Upgrade beyond 50 pts/day free cap if used in production
- [ ] `ALLNEWSAPI_KEY` — Upgrade beyond free daily quota if continuous sync is expected (hit `429` daily reset cap)
- [ ] `GNEWS_API_KEY`, `NEWS_API_KEY` — Verify paid tier limits if serving live multi-user production traffic (free/dev plans forbid commercial production traffic)
- [ ] `NEWSAPI_AI_API_KEY` — Configure if historical archive >30 days (up to 10-year window) is desired
- [ ] `OPENAI_API_KEY` & `GEMINI_API_KEY` — Verify billing/credit balance (`credit_balance_exhausted` seen earlier on OpenAI image generation) and `AI_DAILY_SPEND_LIMIT_USD`

---

## 3. Infrastructure & Storage Persistence

- [ ] **Avatar Persistence:** `avatarStorageService.js` currently supports local filesystem (`uploads/avatars`). Either attach a persistent disk volume **on a single Node instance** or implement S3 upload/read in `avatarStorageService.js` before setting `AVATAR_STORAGE_PROVIDER=s3` (multi-instance containers otherwise lose uploaded profile avatars on restart, and `s3` currently reports `configured: false`).
- [ ] **Static Media Assets:** Serve `client/public/videos/orbinetra-intro.mp4` (`12 MB`, `3840x2160` H.264 24 FPS intro) and `client/public/videos/orbinetra-intro-poster.jpg` with `Cache-Control: public, max-age=31536000` / CDN range-request support so playback starts cleanly.
- [ ] **Reverse Proxy & TLS:** `app.set('trust proxy', 1)` is configured for single-hop reverse proxy (`X-Forwarded-Proto: https`). Ensure HTTPS termination sets `X-Forwarded-*` headers so `secure: true` session cookies work properly.
- [ ] **CORS & CSRF:** Confirm `CLIENT_URL` matches browser origin cleanly (CSRF origin/`Referer` validation activates automatically in `NODE_ENV=production`).

---

## 4. Database, Dependencies & Security Gates

- [ ] **Dependency Security (`npm audit`):** Plan SemVer-major upgrades & full regression runs for `mongoose` (`9.x`), `react-router-dom` (`7.x`), and `zod` (`4.x`) to close the 5 reported dependency advisories.
- [ ] **MongoDB Indexes:** Verify compound indexes build cleanly on startup or pre-build during maintenance (`isDemo_editorialStatus_publishedAt`, `mentionedCountries`, `incidentLocation.countryCode`, `AIResearchJob.expiresAt`, `User` unique `email` and `userId`). Never run `dropDatabase`.
- [ ] **Live OTP Email Delivery Test:** Perform one real end-to-end registration and forgot-password test against a controlled inbox in staging before opening registration to public users.
- [ ] **Interactive Browser Sanity Check:** Verify on an interactive Chrome/mobile device (Chrome DevTools MCP was blocked locally due to missing `DevToolsActivePort`).

---

## 5. Build, Startup & Health Probe Verification

```bash
npm run build --workspace client
NODE_ENV=production npm start --workspace server
npm run verify:smtp --workspace server
```

Configure platform health probes against:
- **Liveness:** `GET /health` -> HTTP `200` (`{ status: "ok", ... }`)
- **Readiness:** `GET /health/ready` -> HTTP `200` (`{ status: "ready", checks: { database: "ok", ... } }`) or `503` when MongoDB is unreachable.
