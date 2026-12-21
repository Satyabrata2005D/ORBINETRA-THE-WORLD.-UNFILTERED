# ORBINETRA — Security Architecture

- **Frontend:** React `18.3.1`, Vite `6.4.6`, React Router DOM `7.18.8`, Three.js, Framer Motion (`client/`).
- **Backend:** Node.js `v26.5.0`, Express `4.21.2`, Mongoose `9.13.6`, Zod `4.6.7`, Helmet `8.0.0`, `express-rate-limit` `7.5.0`, Argon2id (`argon2@0.45.3`), Nodemailer `10.6.8` (`server/`).
- **Database:** MongoDB (`MONGODB_URI`, backend-only).

## Defense-in-Depth Layers
1. **Browser & Transport:** Strict Helmet CSP (`frame-ancestors 'none'`, no `http:` in `img-src`, no blanket `https:`/`ws:`/`wss:` in `connect-src`), `Permissions-Policy`, `Cache-Control: no-store` on `/api/auth` and `/api/users`, strict CORS origin matching `CLIENT_URL`, production HTTPS `CLIENT_URL` enforcement.
2. **Authentication & Sessions:** Argon2id password hashing, HttpOnly `SameSite=Lax` cookies (`Secure` in production or `SameSite=None`), HS256 JWT algorithm pinning (`createToken` / `verifySessionToken`), `tokenVersion` revocation on logout/password change/reset, CSRF `Origin`/`Referer` enforcement in production rejecting missing or untrusted headers.
3. **Authorization & Quota Protection:** Backend `requireAuth` + `allowRoles(...)` on admin, editorial, AI generation, provider usage, and manual refresh endpoints (`POST /api/news/refresh`, `POST /api/news/archive/refresh`). `refresh=true` ignored for non-staff across all explorer routes. Global daily per-provider on-demand cap (`NEWS_ON_DEMAND_DAILY_LIMIT`) backed atomically by MongoDB `ProviderStatus`.
4. **Data Protection:** Backend-only secrets with fail-closed startup validation (`NODE_ENV` defaults to `production`, `JWT_SECRET` and `OTP_HASH_SECRET` must be >=32 chars and distinct), AES-256-GCM field-level encryption for `phoneNumber` and `dateOfBirth` (`FIELD_ENCRYPTION_KEY`), strict `select: false` projections, immutable `email` and `userId` hooks.
5. **Observability & Hygiene:** Correlation ID (`X-Request-Id`), query-string-stripped `morgan` request logs and `404` responses, error-log secret redaction, public minimization on health/provider/coverage/sync/AI endpoints.
