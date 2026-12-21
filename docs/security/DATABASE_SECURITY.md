# ORBINETRA — Database Security Policy

- **Driver & ODM:** Upgraded to `mongoose@9.13.6` (resolves all 3 critical MongoDB driver advisories).
- **Schema Protections:** `User` enforces `unique` indexes on `email` and `userId`, `select: false` on `password`, `phoneNumber`, `dateOfBirth`, `avatarStorageKey`, and `tokenVersion`, and immutable identity middleware blocking `email`/`userId` updates across `save()`, `updateOne`, `updateMany`, `findOneAndUpdate`, `replaceOne`, and pipeline updates (`{ updatePipeline: true }`).
- **Least Privilege & Network:** Use separate dev/staging/prod DB credentials with readWrite scoped only to the app database. Never expose port `27017` publicly; restrict Atlas IP allowlist / VPC peering.
- **Backups:** Take encrypted `mongodump` / Atlas snapshots before any migration (`encryptUserPii.js --apply`). Store backups with restricted IAM access and test restores periodically in an isolated database.
- **Field Encryption:** `phoneNumber` and `dateOfBirth` are encrypted with AES-256-GCM when `FIELD_ENCRYPTION_KEY` is configured (`server/src/utils/fieldEncryption.js`).
