# ORBINETRA — Production Security Checklist

- [ ] Set `NODE_ENV=production` in hosting secret manager.
- [ ] Configure unique >=32-char `JWT_SECRET` and `OTP_HASH_SECRET` (distinct).
- [ ] Configure 32-byte `FIELD_ENCRYPTION_KEY` (store in KMS/secret manager).
- [ ] Set `CLIENT_URL` to exact `https://` production origin (enables strict CORS, CSRF, and `Secure` cookies).
- [ ] Set `MONGODB_URI` with TLS enabled and least-privilege DB user; verify Atlas IP restrictions & encryption at rest.
- [ ] Rotate any previously exposed SMTP App Password and verify via `npm run verify:smtp`.
- [ ] Rotate failing/stale News API credentials (e.g., NewsCatcher `401` noted previously).
- [ ] Back up MongoDB before running `node server/src/scripts/encryptUserPii.js --apply` for any legacy plaintext user records.
- [ ] Configure durable S3 object storage for avatars (`AVATAR_STORAGE_PROVIDER=s3`).
- [ ] Add shared Redis store for `express-rate-limit` before horizontal scaling.
- [ ] Add TOTP/passkey MFA for `editor` and `admin` accounts.
- [ ] Enforce HTTPS redirect and HSTS at reverse proxy / edge.
