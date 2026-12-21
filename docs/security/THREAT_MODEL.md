# ORBINETRA — Threat Model

## Critical Assets
- User credentials (Argon2id hashes), `phoneNumber`, `dateOfBirth`, verified `email`, permanent `userId`.
- Backend provider credentials (`MONGODB_URI`, `JWT_SECRET`, `OTP_HASH_SECRET`, `FIELD_ENCRYPTION_KEY`, `SMTP_PASS`, News/AI API keys).
- Paid API quotas (News aggregators, OpenAI, Gemini).
- Editorial integrity & publishing gates (AI drafts, admin controls).

## Trust Boundaries
- Browser (untrusted) ↔ Express API (server boundary).
- Anonymous/Reader ↔ Editor/Admin (RBAC boundary).
- Express API ↔ MongoDB (data boundary).
- Express API ↔ External News/AI/SMTP providers (third-party boundary).

## Top Threats & Status
| Threat | Severity | Control | Status |
|---|---|---|---|
| Anonymous drain of paid News APIs | High | Staff-only refresh routes, ignored `refresh=true`, global daily on-demand cap | PASS |
| Vulnerable `mongodb`/`mongoose`, `react-router`, `zod` | Critical/High | Upgraded to `mongoose@9.13.6`, `react-router-dom@7.18.8`, `zod@4.6.7` | PASS |
| Weak/default secrets or unset `NODE_ENV` | High | `validateRuntimeConfig()` fails closed; `NODE_ENV` defaults to `production` | PASS |
| Internal telemetry / quota / model leakage | Medium | Role-scoped responses; minimal `/health` & `/health/ready`; staff-only `/api/providers/usage` | PASS |
| Missing Origin/Referer CSRF bypass & query-string log leak | High | Strict `csrfOriginGuard`; query-free `morgan` & `404` path logging | PASS |
| Plaintext PII (`phoneNumber`, `dateOfBirth`) at rest | High | AES-256-GCM encryption via `FIELD_ENCRYPTION_KEY` + dry-run migration | PASS (code); BLOCKED on prod key/migration |
| Multi-node rate-limit state & staff MFA | Medium | Per-process limiter & no TOTP/passkey MFA yet | BLOCKED / Planned |
