import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/database.js';
import { User } from '../src/models/User.js';
import { decryptField, encryptField, isEncryptedValue } from '../src/utils/fieldEncryption.js';
import { runPiiEncryptionMigration } from '../src/scripts/encryptUserPii.js';

let dbConnected = false;
const cleanupIds = [];

before(async () => {
  dbConnected = await connectDatabase();
});

after(async () => {
  if (dbConnected && cleanupIds.length) {
    await User.deleteMany({ _id: { $in: cleanupIds } });
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
});

test('Task 6: AES-256-GCM uses random IVs, authenticates ciphertext, and rejects tampering', () => {
  const ct1 = encryptField('+919876543210');
  const ct2 = encryptField('+919876543210');
  assert.equal(isEncryptedValue(ct1), true);
  assert.notEqual(ct1, ct2, 'Each encryption must generate a fresh random IV');
  assert.equal(decryptField(ct1), '+919876543210');

  // Tamper with auth tag / ciphertext byte
  const parts = ct1.split(':');
  const ctBuf = Buffer.from(parts[4], 'base64');
  ctBuf[0] ^= 0xff;
  parts[4] = ctBuf.toString('base64');
  assert.throws(() => decryptField(parts.join(':')));
});

test('Task 6: User stores ciphertext in MongoDB, decrypts in ownProfile only, omits in publicProfile, and supports dry-run migration', async () => {
  assert.equal(dbConnected, true);
  const stamp = Date.now();
  const user = await User.create({
    userId: `ORB-ENC-${String(stamp).slice(-6)}`,
    name: 'Encrypted PII User',
    email: `enc-pii-${stamp}@example.com`,
    emailVerifiedAt: new Date(),
    phoneNumber: '+919876543210',
    dateOfBirth: '1998-05-14',
    countryOfOrigin: 'IN',
    password: 'StrongTestPassword!123',
    role: 'reader',
    accountStatus: 'active',
    onboardingComplete: true
  });
  cleanupIds.push(user._id);

  // Raw MongoDB document must contain ciphertext, NEVER plaintext PII
  const raw = await User.collection.findOne({ _id: user._id });
  assert.equal(isEncryptedValue(raw.phoneNumber), true);
  assert.equal(isEncryptedValue(raw.dateOfBirth), true);
  assert.equal(String(raw.phoneNumber).includes('9876543210'), false);
  assert.equal(String(raw.dateOfBirth).includes('1998-05-14'), false);

  // ownProfile decrypts; publicProfile omits both fields
  const hydrated = await User.findById(user._id).select('+phoneNumber +dateOfBirth');
  const own = hydrated.ownProfile();
  assert.equal(own.phoneNumber, '+919876543210');
  assert.equal(own.dateOfBirth, '1998-05-14');
  const pub = hydrated.publicProfile();
  assert.equal('phoneNumber' in pub, false);
  assert.equal('dateOfBirth' in pub, false);

  // Legacy plaintext document -> dry-run reports counts without modifying DB
  const legacyId = new mongoose.Types.ObjectId();
  cleanupIds.push(legacyId);
  await User.collection.insertOne({
    _id: legacyId,
    userId: `ORB-LEG-${String(stamp).slice(-6)}`,
    name: 'Legacy User',
    email: `legacy-pii-${stamp}@example.com`,
    password: crypto.randomBytes(16).toString('hex'),
    phoneNumber: '+14155552671',
    dateOfBirth: new Date('1990-02-03T00:00:00.000Z'),
    role: 'reader',
    accountStatus: 'active'
  });

  const dry = await runPiiEncryptionMigration({ apply: false, filter: { _id: legacyId } });
  assert.equal(dry.plaintextPhone, 1);
  assert.equal(dry.plaintextDob, 1);
  assert.equal(dry.updatedDocs, 0);
  const rawAfterDry = await User.collection.findOne({ _id: legacyId });
  assert.equal(rawAfterDry.phoneNumber, '+14155552671');

  // Apply on isolated test doc encrypts in place
  const applied = await runPiiEncryptionMigration({ apply: true, filter: { _id: legacyId } });
  assert.equal(applied.updatedDocs, 1);
  const rawAfterApply = await User.collection.findOne({ _id: legacyId });
  assert.equal(isEncryptedValue(rawAfterApply.phoneNumber), true);
  assert.equal(isEncryptedValue(rawAfterApply.dateOfBirth), true);
  const legHydrated = await User.findById(legacyId).select('+phoneNumber +dateOfBirth');
  assert.equal(legHydrated.ownProfile().phoneNumber, '+14155552671');
  assert.equal(legHydrated.ownProfile().dateOfBirth, '1990-02-03');
});
