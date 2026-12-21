import mongoose from 'mongoose';
import app from './app.js';
import { connectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';

await connectDatabase();

const server = app.listen(env.port, () => {
  console.log(`ORBINETRA API running on http://localhost:${env.port}`);
  startScheduler().catch((err) => console.warn('Scheduler startup failed:', err.message));
});

let shuttingDown = false;
function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received. Closing server gracefully.`);
  stopScheduler();

  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(exitCode || 1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    try {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    } catch {
      // Ignore disconnect errors during exit
    }
    clearTimeout(forceTimer);
    process.exit(exitCode);
  });
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.message : String(reason));
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err?.message || String(err));
  shutdown('UNCAUGHT_EXCEPTION', 1);
});
