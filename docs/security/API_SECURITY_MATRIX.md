# ORBINETRA — API Security Matrix

| Route | Auth | Role | Notes |
|---|---|---|---|
| `GET /health`, `/api/health`, `/health/ready` | Public | Any | Minimal `{ status, timestamp }` only (`200`/`503`) |
| `POST /api/auth/*` | Public/Session | Any | `Cache-Control: no-store`, `authOuterLimiter`, OTP & Argon2id |
| `GET /api/users/*`, `POST/PATCH /api/users/*` | `requireAuth` | Owner | `Cache-Control: no-store`, immutable `email`/`userId`, own profile decrypts PII |
| `GET /api/news`, `/latest`, `/search`, `/sources`, `/countries`, `/priority-countries`, `/priority-feed` | Public | Any | Published articles only; public DTOs |
| `GET /api/news/explore`, `/archive`, `/by-date`, `/by-event-date`, `/date-range`, `/country/:code`, `/by-country/:code` | `optionalAuth` | Any | `refresh=true` ignored unless `editor`/`admin`; on-demand daily quota cap |
| `POST /api/news/refresh`, `POST /api/news/archive/refresh` | `requireAuth` | `editor`, `admin` | `refreshLimiter` (`8 / 15m`) |
| `GET /api/providers/usage` | `requireAuth` | `editor`, `admin` | Returns quota/token telemetry |
| `GET /api/providers/status`, `/health`, `/api/coverage`, `/api/sync/status`, `/api/news/sync-status`, `/api/ai/providers/status` | `optionalAuth` | Any (scoped) | Non-staff omits `configured`, quotas, `model`, errors, `limitations`, `latestJob` |
| `GET /api/admin/dashboard`, `POST /api/admin/backfill`, `GET/PATCH /api/ai/settings` | `requireAuth` | `admin` | Admin only |
| `POST /api/ai-research/start`, `POST /api/ai-articles/generate`, `POST /api/ai-images/generate`, editorial queue | `requireAuth` | `editor`, `admin` | `aiJobLimiter` (`15 / 15m`) + human review gate |
| `POST /api/newsletter` | `optionalAuth` | Any | Signed-in uses account email + region; guest subscribes to breaking |
| `POST /api/newsletter/unsubscribe` | `requireAuth` | Owner | Unsubscribes own email |
| `GET /api/newsletter/unsubscribe` | HMAC token | Token holder | Timing-safe HMAC verification; query strings excluded from logs |
| `GET /api/avatars/:filename` | Public | Any | Rate-limited WebP delivery, `nosniff` |
| `GET /api/ai-images/file/:filename` | Public | Any | Filename validation prevents path traversal |
