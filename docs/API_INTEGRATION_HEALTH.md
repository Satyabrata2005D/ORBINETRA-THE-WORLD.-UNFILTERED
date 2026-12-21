# ORBINETRA — API Integration & External Services Health Report

**Updated:** 2026-12-21  
**Verification Method:** Single controlled sequential live HTTPS request per configured provider (`10 s` timeout) + `npm run verify:smtp` + MongoDB connection probe + Express endpoint probes (`GET /health`, `GET /health/ready`, `GET /api/providers/health`, `GET /api/coverage`, `GET /api/news/priority-countries`).  
**Security Guarantee:** Zero API keys, tokens, OTPs, or SMTP passwords were logged or committed.

---

## Status Classification Legend
- **PASS** — Authenticated and returned valid live payload during final clean validation.
- **FAIL** — Authentication or integration returned a confirmed error.
- **BLOCKED** — External quota, billing limit, or infrastructure limit prevented live completion.
- **DEGRADED** — Partially working, subject to strict rate caps or sub-feature billing limits.
- **NOT CONFIGURED** — Optional environment variable absent in `.env`.

---

## Environment & Provider Inventory

| Integration | Env Variable(s) | Backend Location | Req / Opt | Configured | Auth / Live Response | Status | Issue & Resolution |
|---|---|---|---|---|---|---|---|
| **MongoDB (`orbinetra`)** | `MONGODB_URI` | `server/src/config/database.js` | Required | Yes | `connected: true`, `1,570` articles (`1,558` live, `12` demo) | **PASS** | Non-destructively migrated DB name; `/health/ready` now pings with `maxTimeMS: 2000`. |
| **Gmail SMTP** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | `server/src/services/emailService.js` | Required (Prod) | Yes | `smtp.gmail.com:587` (`ok: true`, `warnings: []`) | **PASS** | Added password hash in transporter cache key, `10-15 s` timeouts, HTML entity escaping. Treat any previously shared dev password as compromised and rotate for prod. |
| **Official RSS Feeds (33 sources)** | `ENABLE_RSS_INGESTION` | `server/src/providers/rssAdapter.js`, `rssFeeds.js` | Core | Yes | `33/33` HTTP `200` valid XML/Atom items | **PASS** | Batched requests in groups of `8` with `3 MB` XML cap; fixed `nhk-world` language to `'ja'`. |
| **GNews API v4** | `GNEWS_API_KEY` | `server/src/providers/gnewsAdapter.js` | Recommended | Yes | HTTP `200` (`750 ms`), `totalArticles=3,518,964` | **PASS** | Resets cleanly through resilience queue/cooldown; live headlines & search working. |
| **NewsAPI.org v2** | `NEWS_API_KEY` / `NEWSAPI_ORG_API_KEY` | `server/src/providers/newsApiAdapter.js` | Recommended | Yes | HTTP `200` (`461 ms`), `totalResults=36` | **PASS** | Filtered `[Removed]` placeholder items before normalization. |
| **APILayer Aviationstack** | `APILAYER_API_KEY` | `server/src/providers/aviationstackAdapter.js` | Optional | Yes | HTTP `200` (`595 ms`), `total=10,000` flights | **PASS** | Fixed HTTP `200` `{ error }` classification, bounded `flightCache`, restricted `?refresh=true` to staff. |
| **Google Gemini API** | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_IMAGE_MODEL` | `server/src/services/GeminiWebResearchService.js`, `aiConfigService.js` | Optional (AI) | Yes | HTTP `200` (`323 ms`), `50` models (`gemini-3.5-flash-lite`, `gemini-nano-banana-3`) | **PASS** (Models) | Live web research + image gen SDK mocked in tests; model auth verified live. Fixed `'AL'` slice guard. |
| **OpenAI API** | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_IMAGE_MODEL` | `server/src/services/OpenAIWebResearchService.js`, `aiConfigService.js` | Optional (AI) | Yes | `/v1/models` HTTP `200` (`1,348 ms`, `95` models, `gpt-5.4-mini`, `gpt-image-2.6-flare`) | **DEGRADED** | Auth passes; previous image generation reported `429 credit_balance_exhausted`. Top up OpenAI billing if using AI image generation. |
| **NewsCatcher API v3** | `NEWSCATCHER_API_KEY` | `server/src/providers/newscatcherAdapter.js` | Optional | Yes | HTTP `401` (`1,236 ms`): `"The 'x-api-token' parameter has an invalid value."` | **FAIL** | Code sends documented `https://v3-api.newscatcherapi.com/api/...` + `x-api-token`. User action required: supply valid v3 token in `NEWSCATCHER_API_KEY`. |
| **AllNewsAPI** | `ALLNEWSAPI_KEY` | `server/src/providers/allNewsApiAdapter.js` | Optional | Yes | Probe 1: HTTP `200` (`2,442 ms`, `27,380`); Final probe: HTTP `429` (`229 ms`) | **DEGRADED / BLOCKED** | Daily free-tier request cap (`"Resets daily at 00:00 UTC."`). Appended `Z` to tz-less timestamps in adapter. |
| **WorldNewsAPI** | `WORLD_NEWS_API_KEY` | `server/src/providers/worldNewsApiAdapter.js` | Optional | Yes | HTTP `402` (`894 ms`): `"Your daily points limit of 50 has been reached."` | **BLOCKED** | Free 50-point/day limit reached. Adapter fixed for HTTP 200 `{ error }` and `publisherFromUrl` extraction. |
| **NewsAPI.ai / Event Registry** | `NEWSAPI_AI_API_KEY` / `EVENT_REGISTRY_API_KEY` | `server/src/providers/eventRegistryAdapter.js` | Optional (Archive) | No | Skipped (`NOT_CONFIGURED`) | **NOT CONFIGURED** | Required if live historical backfill (>30 days up to 10-year window) is enabled. Verified via mocked scenarios. |
| **The Guardian API** | `GUARDIAN_API_KEY` | `server/src/providers/guardianAdapter.js` | Optional | No | Skipped (`NOT_CONFIGURED`) | **NOT CONFIGURED** | Optional backup source. |
| **Mediastack** | `MEDIASTACK_API_KEY` (`APILAYER_MEDIASTACK_ENABLED`) | `server/src/providers/mediastackAdapter.js` | Optional | No | Skipped (`NOT_CONFIGURED`) | **NOT CONFIGURED** | Adapter repaired for HTTP `200` `{ error }` body handling. |
| **S3 Avatar Storage** | `AVATAR_STORAGE_PROVIDER`, `S3_*` | `server/src/services/avatarStorageService.js` | Prod Option | No | `provider: local`, `configured: true` | **NOT CONFIGURED** (`s3`) | Setting `AVATAR_STORAGE_PROVIDER=s3` now honestly reports `configured: false, persistent: false` because S3 SDK upload client is unimplemented. |

---

## Resilience & Country Coverage Guarantees Verified
- **Provider Cooldown & Failure Isolation (`providerResilience.js`, `providerStates.js`):**
  - Narrowed overly broad 401/403 plan regex (removed generic `/allowed/`) and 429 quota regex so real auth/rate errors are isolated instead of misclassifying countries as unsupported.
  - Namespaced resilience in-memory caches by `providerId` so failing providers never poison fallback providers.
  - Confirmed `401`, `402`, `403`, `429`, and `5xx` are **never** disguised as `SUCCESS_NO_RESULTS` or used to drop supported countries.
- **No Fabricated Data:** Verified live feeds return real synchronized MongoDB records (`1,558` live synced docs) with seeded `isDemo: true` articles excluded when live mode is active or explicitly isolated cleanly.
