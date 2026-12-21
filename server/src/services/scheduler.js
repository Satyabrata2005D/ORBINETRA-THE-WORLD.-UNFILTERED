import { env } from '../config/env.js';
import { databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import { syncMinuteStream, syncNews } from './ingestionService.js';

let intervalHandle = null;
let minuteStreamHandle = null;

export async function startScheduler() {
  if (env.nodeEnv === 'test') return;
  if (!databaseReady()) {
    console.warn('Scheduler disabled: MongoDB is not connected.');
    return;
  }

  // Trigger non-blocking initial sync if DB has 0 real articles
  const realCount = await Article.countDocuments({ isDemo: { $ne: true } }).catch(() => 0);
  if (realCount === 0) {
    console.log('No live articles in MongoDB yet. Running initial provider synchronization...');
    syncNews({ trigger: 'startup', force: true })
      .then((res) => console.log(`Initial sync finished: +${res.job?.insertedCount || 0} inserted, ${res.job?.skippedDuplicates || 0} deduplicated.`))
      .catch((err) => console.warn('Initial sync warning:', err.message));
  }

  const intervalMs = env.syncIntervalMinutes * 60 * 1000;
  intervalHandle = setInterval(() => {
    syncNews({ trigger: 'scheduled', force: true })
      .then((res) => console.log(`Scheduled sync: +${res.job?.insertedCount || 0} new articles.`))
      .catch((err) => console.warn('Scheduled sync error:', err.message));
  }, intervalMs);

  if (typeof intervalHandle.unref === 'function') intervalHandle.unref();
  console.log(`Background news scheduler active (every ${env.syncIntervalMinutes} min).`);

  if (env.newsApiAiKey) {
    let minuteStreamRunning = false;
    minuteStreamHandle = setInterval(() => {
      if (minuteStreamRunning) return;
      minuteStreamRunning = true;
      syncMinuteStream()
        .then((res) => {
          if (res.insertedCount > 0) {
            console.log(`NewsAPI.ai minute stream: +${res.insertedCount} new articles.`);
          }
        })
        .catch((err) => console.warn('Minute stream sync error:', err.message))
        .finally(() => { minuteStreamRunning = false; });
    }, 60 * 1000);
    if (typeof minuteStreamHandle.unref === 'function') minuteStreamHandle.unref();
    console.log('NewsAPI.ai minuteStreamArticles polling active (1 min interval).');
  }
}

export function stopScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
  if (minuteStreamHandle) {
    clearInterval(minuteStreamHandle);
    minuteStreamHandle = null;
  }
}
