import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
const serverEnvPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: serverEnvPath });
dotenv.config({ path: rootEnvPath });

const requiredInProduction = ['JWT_SECRET', 'OTP_HASH_SECRET'];

if (process.env.NODE_ENV === 'production') {
  for (const key of requiredInProduction) {
    if (!process.env[key]) throw new Error(`${key} is required in production.`);
  }
}

export function getTenYearCutoffIso(referenceDate = new Date()) {
  const cutoff = new Date(Date.UTC(
    referenceDate.getUTCFullYear() - 10,
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  ));
  return cutoff.toISOString().slice(0, 10);
}

function numEnv(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  port: numEnv(process.env.PORT, 5001),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || 'development-only-change-this-secret-before-deploying',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  newsProvider: process.env.NEWS_PROVIDER || 'hybrid',
  newsApiKey: process.env.NEWSAPI_ORG_API_KEY || process.env.NEWS_API_KEY || '',
  newsApiAiKey: process.env.NEWSAPI_AI_API_KEY || process.env.EVENT_REGISTRY_API_KEY || '',
  newscatcherApiKey: process.env.NEWSCATCHER_API_KEY || '',
  allNewsApiKey: process.env.ALLNEWSAPI_KEY || '',
  worldNewsApiKey: process.env.WORLD_NEWS_API_KEY || '',
  apiLayerKey: process.env.APILAYER_API_KEY || '',
  mediastackApiKey: process.env.MEDIASTACK_API_KEY || (process.env.APILAYER_MEDIASTACK_ENABLED === 'true' ? process.env.APILAYER_API_KEY || '' : ''),
  gnewsApiKey: process.env.GNEWS_API_KEY || '',
  guardianApiKey: process.env.GUARDIAN_API_KEY || '',
  enableRssIngestion: process.env.ENABLE_RSS_INGESTION !== 'false',
  syncIntervalMinutes: Math.max(5, numEnv(process.env.SYNC_INTERVAL_MINUTES, 15)),
  refreshCooldownSeconds: Math.max(15, numEnv(process.env.REFRESH_COOLDOWN_SECONDS, 60)),
  onDemandDailyLimit: Math.max(0, numEnv(process.env.NEWS_ON_DEMAND_DAILY_LIMIT, 20)),
  historicalArchiveYears: 10,

  // AI Research, Verification, Article & Image Generation (backend-only — never exposed to client)
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  openaiImageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare',
  geminiImageModel: process.env.GEMINI_IMAGE_MODEL || 'gemini-nano-banana-3',
  aiResearchEnabled: process.env.AI_RESEARCH_ENABLED !== 'false',
  aiAutoPublishLowRisk: process.env.AI_AUTO_PUBLISH_LOW_RISK === 'true',
  aiRequireHumanReview: process.env.AI_REQUIRE_HUMAN_REVIEW !== 'false',
  aiDailyResearchLimit: Math.max(1, numEnv(process.env.AI_DAILY_RESEARCH_LIMIT, 100)),
  aiMaxResearchAttempts: Math.max(1, Math.min(5, numEnv(process.env.AI_MAX_RESEARCH_ATTEMPTS, 3))),
  aiImageGenerationEnabled: process.env.AI_IMAGE_GENERATION_ENABLED !== 'false',
  aiDailyImageLimit: Math.max(0, numEnv(process.env.AI_DAILY_IMAGE_LIMIT, 25)),
  aiDailySpendLimitUsd: Math.max(0, numEnv(process.env.AI_DAILY_SPEND_LIMIT_USD, 10)),

  // Email OTP Verification, Mailer, Age Policy & Avatar Storage (backend-only)
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: numEnv(process.env.SMTP_PORT, 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  emailFrom: process.env.EMAIL_FROM || 'ORBINETRA <no-reply@orbinetra.local>',
  otpHashSecret: process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || 'development-only-otp-hash-secret-change-in-production',
  emailOtpTtlMinutes: Math.max(2, Math.min(30, numEnv(process.env.EMAIL_OTP_TTL_MINUTES, 10))),
  emailOtpResendSeconds: Math.max(15, Math.min(300, numEnv(process.env.EMAIL_OTP_RESEND_SECONDS, 60))),
  emailOtpMaxAttempts: Math.max(3, Math.min(10, numEnv(process.env.EMAIL_OTP_MAX_ATTEMPTS, 5))),
  accountMinimumAgeYears: Math.max(0, Math.min(21, numEnv(process.env.ACCOUNT_MINIMUM_AGE_YEARS, 13))),
  avatarStorageProvider: process.env.AVATAR_STORAGE_PROVIDER || 'local',
  avatarLocalDir: process.env.AVATAR_LOCAL_DIR || path.resolve(__dirname, '../../uploads/avatars'),
  s3Bucket: process.env.S3_BUCKET || '',
  s3Region: process.env.S3_REGION || '',
  s3Endpoint: process.env.S3_ENDPOINT || '',
  s3PublicUrl: process.env.S3_PUBLIC_URL || '',
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID || '',
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY || ''
};
