import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/User.js';
import { generateOrbinetraUserId, normalizeEmail } from '../utils/security.js';

export async function generateUniqueUserId() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = generateOrbinetraUserId();
    const exists = await User.exists({ userId: candidate });
    if (!exists) return candidate;
  }
  throw new Error('Could not generate a unique ORBINETRA User ID after 10 attempts.');
}

/**
 * Idempotent migration preserving all legacy users, password hashes, bookmarks,
 * roles, preferences, and timestamps. Never invents emailVerifiedAt dates.
 */
export async function migrateLegacyUserAccounts() {
  const users = await User.find({}).select('+phoneNumber +dateOfBirth +avatarStorageKey');
  let migrated = 0;
  let assignedIds = 0;
  let needsEmailVerification = 0;
  let needsOnboarding = 0;

  for (const user of users) {
    let changed = false;

    const normalized = normalizeEmail(user.email);
    if (user.email !== normalized) {
      user.email = normalized;
      changed = true;
    }

    if (!user.userId) {
      user.userId = await generateUniqueUserId();
      assignedIds += 1;
      changed = true;
    }

    if (!user.accountStatus) {
      user.accountStatus = 'active';
      changed = true;
    }

    const complete = Boolean(user.avatarUrl && user.phoneNumber && user.dateOfBirth && user.countryOfOrigin && user.emailVerifiedAt);
    if (user.onboardingComplete !== complete) {
      user.onboardingComplete = complete;
      changed = true;
    }

    if (!user.emailVerifiedAt) needsEmailVerification += 1;
    if (!user.avatarUrl || !user.phoneNumber || !user.dateOfBirth || !user.countryOfOrigin) needsOnboarding += 1;

    if (changed) {
      await user.save();
      migrated += 1;
    }
  }

  return {
    totalScanned: users.length,
    migrated,
    assignedIds,
    needsEmailVerification,
    needsOnboarding
  };
}

// Allow direct CLI execution: node src/scripts/migrateUserAccounts.js
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const connected = await connectDatabase();
  if (!connected) {
    console.error('MongoDB is required to run migrateUserAccounts.');
    process.exit(1);
  }
  try {
    const report = await migrateLegacyUserAccounts();
    console.log('Legacy user migration complete:', JSON.stringify(report, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}
