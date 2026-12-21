# ORBINETRA — Incident Response Plan

1. **Containment:** Immediately isolate affected credentials/sessions. For suspected JWT or account takeover, rotate `JWT_SECRET` (invalidates all active cookies) or increment affected user's `tokenVersion` and set `accountStatus: 'suspended'`.
2. **API Key / SMTP / DB Credential Compromise:** Revoke compromised key in the provider dashboard immediately (News APIs, OpenAI, Gemini, Gmail App Password, S3 IAM, MongoDB user). Generate replacement credentials and redeploy via secret manager.
3. **Suspected Breach / Data Exposure:** Preserve logs correlated by `X-Request-Id` (never delete evidence). Inspect `PublicationLog`, `SyncJob`, and MongoDB audit logs. Determine scope of accessed collections (`User`, `Subscriber`, etc.).
4. **Recovery:** Restore from clean encrypted backup if integrity is compromised, verify `/health/ready`, run `npm test`, and confirm provider quotas stabilize.
5. **Notification & Post-Incident:** Notify affected users/regulators where legally required, document root cause and timeline, add regression tests, and rotate dependent secrets.
