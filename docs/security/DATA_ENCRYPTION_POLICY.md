# ORBINETRA — Data Encryption Policy

- **In Transit:** Enforce HTTPS (TLS 1.2+, TLS 1.3 preferred) via reverse proxy / platform edge; `CLIENT_URL` must use `https://` in production; enable HSTS after confirming full HTTPS. Use TLS (`mongodb+srv://` / `tls=true`) for MongoDB.
- **Passwords:** Argon2id (`argon2@0.45.3`), one-way salted memory-hard hashing. Never encrypted reversibly, returned, or logged.
- **OTPs & Unsubscribe Tokens:** HMAC-SHA256 keyed by `OTP_HASH_SECRET` (distinct from `JWT_SECRET`); timing-safe comparison.
- **Field-Level PII (`server/src/utils/fieldEncryption.js`):**
  - Protected fields: `User.phoneNumber`, `User.dateOfBirth`.
  - Algorithm: Node.js `crypto` `aes-256-gcm` with fresh 12-byte random IV per write and 16-byte authentication tag stored as `enc:v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`.
  - Key: `FIELD_ENCRYPTION_KEY` (32 bytes base64 or 64-char hex). Never stored beside MongoDB data.
  - Access: Decrypted only inside `user.ownProfile()`; omitted from `user.publicProfile()`.
  - Legacy Migration: Run `node server/src/scripts/encryptUserPii.js --dry-run` first; back up MongoDB before running `--apply`.
- **Database At Rest:** Enable encryption at rest in MongoDB Atlas (or disk encryption on self-managed hosts) and encrypt backups.
