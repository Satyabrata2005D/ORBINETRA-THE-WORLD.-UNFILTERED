import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/User.js';
import { encryptField, isEncryptedValue, isFieldEncryptionConfigured } from '../utils/fieldEncryption.js';

export async function runPiiEncryptionMigration({ apply = false, filter = {} } = {}) {
  if (apply && !isFieldEncryptionConfigured()) {
    throw new Error('FIELD_ENCRYPTION_KEY must be configured (32-byte base64 or 64-char hex) before running with --apply.');
  }

  const col = User.collection;
  const cursor = col.find(filter, { projection: { _id: 1, phoneNumber: 1, dateOfBirth: 1 } });

  const stats = {
    mode: apply ? 'apply' : 'dry-run',
    scanned: 0,
    plaintextPhone: 0,
    plaintextDob: 0,
    alreadyEncryptedPhone: 0,
    alreadyEncryptedDob: 0,
    updatedDocs: 0
  };

  for await (const doc of cursor) {
    stats.scanned += 1;
    const setPatch = {};

    if (doc.phoneNumber !== null && doc.phoneNumber !== undefined && doc.phoneNumber !== '') {
      if (isEncryptedValue(doc.phoneNumber)) {
        stats.alreadyEncryptedPhone += 1;
      } else {
        stats.plaintextPhone += 1;
        if (apply) setPatch.phoneNumber = encryptField(String(doc.phoneNumber));
      }
    }

    if (doc.dateOfBirth !== null && doc.dateOfBirth !== undefined && doc.dateOfBirth !== '') {
      if (isEncryptedValue(doc.dateOfBirth)) {
        stats.alreadyEncryptedDob += 1;
      } else {
        stats.plaintextDob += 1;
        if (apply) {
          const dobIso = doc.dateOfBirth instanceof Date && !Number.isNaN(doc.dateOfBirth.getTime())
            ? doc.dateOfBirth.toISOString().slice(0, 10)
            : String(doc.dateOfBirth).slice(0, 10);
          setPatch.dateOfBirth = encryptField(dobIso);
        }
      }
    }

    if (apply && Object.keys(setPatch).length > 0) {
      await col.updateOne({ _id: doc._id }, { $set: setPatch });
      stats.updatedDocs += 1;
    }
  }

  return stats;
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  const apply = process.argv.includes('--apply');
  const connected = await connectDatabase();
  if (!connected) {
    console.error('MongoDB is not connected.');
    process.exit(1);
  }
  try {
    const result = await runPiiEncryptionMigration({ apply });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}
