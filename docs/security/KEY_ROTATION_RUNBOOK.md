# ORBINETRA — Key Rotation Runbook

1. **`JWT_SECRET`:** Generate a new >=32-byte random secret (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`). Update secret manager and redeploy. Existing cookies become invalid and users re-authenticate.
2. **`OTP_HASH_SECRET`:** Generate a separate >=32-byte secret (never reuse `JWT_SECRET`). Update secret manager and redeploy. In-flight OTPs expire safely (<=10 min).
3. **`FIELD_ENCRYPTION_KEY`:** Generate a 32-byte key (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Back up MongoDB first, decrypt with old key and re-encrypt with new key in an offline/isolated migration window before retiring the old key. Store securely in a KMS/secret manager.
4. **`SMTP_PASS`:** Revoke any previously shared/screenshot Gmail App Password immediately in Google Account → Security → App Passwords, generate a new 16-char App Password, update `SMTP_PASS`, restart, and run `npm run verify:smtp`.
5. **`MONGODB_URI`:** Create a new least-privilege DB user password in MongoDB Atlas/server, update `MONGODB_URI`, verify `/health/ready`, then revoke the old credential.
6. **External News & AI Keys (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `GNEWS_API_KEY`, `NEWS_API_KEY`, `NEWSCATCHER_API_KEY`, `ALLNEWSAPI_KEY`, `WORLD_NEWS_API_KEY`, `APILAYER_API_KEY`):** Rotate inside each provider dashboard, update backend secret manager, restart, and verify provider health as staff.
7. **S3 Credentials (`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`):** Create replacement IAM key, deploy, verify avatar upload/read, then deactivate and delete the old key.
