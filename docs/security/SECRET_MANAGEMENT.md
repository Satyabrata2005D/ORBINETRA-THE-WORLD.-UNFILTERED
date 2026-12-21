# ORBINETRA — Secret Management Policy

## Classification (Backend-Only Private Variables)
Never copy values into `client/`, `VITE_*` variables, HTML, public assets, docs, logs, or git commits:
- `MONGODB_URI`, `JWT_SECRET`, `OTP_HASH_SECRET`, `FIELD_ENCRYPTION_KEY`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`
- `OPENAI_API_KEY`, `GEMINI_API_KEY`
- `GNEWS_API_KEY`, `NEWS_API_KEY`, `NEWSAPI_ORG_API_KEY`, `NEWSAPI_AI_API_KEY`, `NEWSCATCHER_API_KEY`, `ALLNEWSAPI_KEY`, `WORLD_NEWS_API_KEY`, `APILAYER_API_KEY`, `MEDIASTACK_API_KEY`, `GUARDIAN_API_KEY`
- `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`

## Allowed Public Client Variables
- `VITE_API_URL` (optional origin only — never a credential).

## Enforcement
- `.gitignore` excludes `.env`, `.env.*` (except `!.env.example`), `server/.env*`, `client/.env*`, `uploads`, `backups`, `*.pem`, `*.key`, `*.zip`, `*.dump`, `*.archive`.
- Dedicated project `.git` repo initialized on `security/hardening` with zero `.env` files committed.
- `validateRuntimeConfig()` enforces distinct `>=32`-char `JWT_SECRET` and `OTP_HASH_SECRET` outside `NODE_ENV=test`, and requires `MONGODB_URI`, SMTP credentials, `https://` `CLIENT_URL`, and 32-byte `FIELD_ENCRYPTION_KEY` in `production`.
- Production secrets must be stored in your hosting provider's encrypted secret manager, not in files.
