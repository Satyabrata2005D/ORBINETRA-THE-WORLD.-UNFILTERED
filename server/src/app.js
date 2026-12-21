import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';
import { env } from './config/env.js';
import articleRoutes from './routes/articleRoutes.js';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import newsExplorerRoutes from './routes/newsExplorerRoutes.js';
import engagementRoutes from './routes/engagementRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import {
  adminBackfill,
  aviationFlights,
  coverageReport,
  eventsList,
  listCountries,
  providersHealth,
  providersStatus,
  providersUsage,
  syncStatus
} from './controllers/newsExplorerController.js';
import { allowRoles, optionalAuth, requireAuth } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { readLocalAvatar, getAvatarStorageStatus } from './services/avatarStorageService.js';
import { getEmailServiceStatus } from './services/emailService.js';
import { databaseReady } from './config/database.js';

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'http:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'https:', 'ws:', 'wss:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'"]
    }
  }
}));
app.use(cors({
  origin: env.clientUrl,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Request-Id']
}));
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
// Attach a safe correlation / request ID header for structured diagnostics
app.use((req, res, next) => {
  const incoming = String(req.headers['x-request-id'] || '').trim();
  req.id = /^[a-zA-Z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
});
if (env.nodeEnv !== 'test') app.use(morgan('dev'));

// CSRF origin/referer check for mutating cookie-authenticated requests in production
app.use((req, res, next) => {
  if (
    env.nodeEnv === 'production'
    && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)
    && req.cookies?.session
  ) {
    let sourceOrigin = req.headers.origin || '';
    if (!sourceOrigin && req.headers.referer) {
      try { sourceOrigin = new URL(req.headers.referer).origin; } catch { sourceOrigin = 'invalid'; }
    }
    if (sourceOrigin && sourceOrigin !== env.clientUrl) {
      return res.status(403).json({ message: 'Cross-origin request rejected.' });
    }
  }
  return next();
});

const commonLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'production' ? 300 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests. Please slow down.' }
});
const avatarReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 1000 : 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many avatar requests. Please slow down.' }
});
const authOuterLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 500 : 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication requests. Please wait a few minutes.' }
});

function buildHealthPayload() {
  const email = getEmailServiceStatus();
  const storage = getAvatarStorageStatus();
  return {
    status: 'ok',
    brand: 'ORBINETRA',
    tagline: 'THE WORLD. UNFILTERED.',
    version: '1.0.0',
    emailOtp: { configured: email.smtpConfigured, mode: email.mode },
    avatarStorage: { provider: storage.provider, configured: storage.configured, persistent: storage.persistent },
    timestamp: new Date().toISOString()
  };
}

app.get('/health', (req, res) => res.json(buildHealthPayload()));
app.get('/health/ready', async (req, res) => {
  let dbOk = false;
  if (databaseReady()) {
    try {
      await mongoose.connection.db.admin().command({ ping: 1 }, { maxTimeMS: 2000 });
      dbOk = true;
    } catch {
      dbOk = false;
    }
  }
  const email = getEmailServiceStatus();
  const storage = getAvatarStorageStatus();
  const ready = dbOk;
  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: dbOk ? 'ok' : 'unavailable',
      emailOtp: email.smtpConfigured ? 'smtp_configured' : email.mode,
      avatarStorage: storage.configured ? storage.provider : 'unconfigured'
    },
    timestamp: new Date().toISOString()
  });
});
app.get('/api/health', (req, res) => res.json(buildHealthPayload()));

// Serve processed WebP profile avatars safely with nosniff headers & rate limit
app.get('/api/avatars/:filename', avatarReadLimiter, async (req, res) => {
  const buf = await readLocalAvatar(req.params.filename);
  if (!buf) return res.status(404).json({ message: 'Avatar not found.' });
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  return res.send(buf);
});

app.use('/api', commonLimiter);
app.get('/api/countries', listCountries);
app.get('/api/events', eventsList);
app.get('/api/aviation/flights', optionalAuth, aviationFlights);
app.get('/api/coverage', optionalAuth, coverageReport);
app.get('/api/sync/status', optionalAuth, syncStatus);
app.get('/api/providers/status', optionalAuth, providersStatus);
app.get('/api/providers/health', optionalAuth, providersHealth);
app.get('/api/providers/usage', optionalAuth, providersUsage);
app.get('/api/admin/dashboard', requireAuth, allowRoles('admin'), coverageReport);
app.post('/api/admin/backfill', requireAuth, allowRoles('admin'), adminBackfill);
app.use('/api/auth', authOuterLimiter, authRoutes);
app.use('/api/news', newsExplorerRoutes);
app.use('/api/articles', articleRoutes);
app.use('/api/users', userRoutes);
app.use('/api', aiRoutes);
app.use('/api', engagementRoutes);

// Serve built React frontend in full-stack single-port mode when client/dist exists (skipped in test harness)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDistDir = path.resolve(__dirname, '../../client/dist');
const clientIndexHtml = path.join(clientDistDir, 'index.html');
if (env.nodeEnv !== 'test' && fs.existsSync(clientIndexHtml)) {
  app.use(express.static(clientDistDir, {
    index: false,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.mp4')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
    }
  }));
  app.get(/^\/(?!api(?:\/|$)|health(?:\/|$)).*/, (req, res, next) => {
    res.sendFile(clientIndexHtml, (err) => {
      if (err) next(err);
    });
  });
}

app.use(notFound);
app.use(errorHandler);

export default app;
