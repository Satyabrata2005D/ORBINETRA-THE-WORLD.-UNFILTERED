import { connectDatabase, databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import { seedArticles } from '../data/seedArticles.js';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

export async function seedDatabase() {
  const connected = databaseReady() || await connectDatabase();
  if (!connected) {
    console.warn('Skipping seed: MongoDB is unavailable.');
    return { seeded: 0, skipped: true };
  }

  const operations = seedArticles.map(({ id, ...article }) => ({
    updateOne: {
      filter: { slug: article.slug },
      update: { $set: article },
      upsert: true
    }
  }));

  await Article.syncIndexes();
  if (operations.length) {
    await Article.bulkWrite(operations);
  }
  return { seeded: operations.length, skipped: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedDatabase()
    .then(async (result) => {
      console.log('Seed completed:', result);
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error('Seed failed:', error);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
}
