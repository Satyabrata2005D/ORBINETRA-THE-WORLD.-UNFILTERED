import mongoose from 'mongoose';
import { connectDatabase, databaseReady } from '../config/database.js';
import { syncNews } from '../services/ingestionService.js';

await connectDatabase();
if (!databaseReady()) {
  console.error('Cannot sync: MongoDB is unavailable.');
  process.exit(1);
}

const result = await syncNews({ trigger: 'manual', force: true });
console.log(JSON.stringify({
  ok: result.ok,
  status: result.job?.status,
  fetched: result.job?.fetchedCount,
  inserted: result.job?.insertedCount,
  updated: result.job?.updatedCount,
  skippedDuplicates: result.job?.skippedDuplicates,
  errors: result.job?.providerErrors?.length || 0,
  message: result.message
}, null, 2));

await mongoose.disconnect();
process.exit(result.ok ? 0 : 1);
