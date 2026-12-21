import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { maskEmail } from '../utils/security.js';

let transportOverride = null;
let cachedTransporter = null;
let cachedConfigSig = '';

export function setMailTransportOverride(fn) {
  transportOverride = fn;
}

function normalizedSmtpPass() {
  // Gmail displays 16-char App Passwords in groups of four; strip spaces safely.
  return String(env.smtpPass || '').replace(/\s+/g, '');
}

export function validateSmtpConfig() {
  const missing = [];
  if (!env.smtpHost) missing.push('SMTP_HOST');
  if (!env.smtpPort || Number.isNaN(env.smtpPort)) missing.push('SMTP_PORT');
  if (!env.emailFrom) missing.push('EMAIL_FROM');
  if (env.smtpHost === 'smtp.gmail.com' && !env.smtpUser) missing.push('SMTP_USER');
  if ((env.smtpUser || env.smtpHost === 'smtp.gmail.com') && !normalizedSmtpPass()) missing.push('SMTP_PASS');

  const warnings = [];
  if (env.smtpHost === 'smtp.gmail.com' && env.smtpPort === 587 && env.smtpSecure) {
    warnings.push('For Gmail port 587 (STARTTLS), set SMTP_SECURE=false.');
  }
  if (env.smtpHost === 'smtp.gmail.com' && env.smtpPort === 465 && !env.smtpSecure) {
    warnings.push('For Gmail port 465 (SSL/TLS), set SMTP_SECURE=true.');
  }

  return {
    valid: missing.length === 0,
    missing,
    warnings
  };
}

export function isSmtpConfigured() {
  return validateSmtpConfig().valid;
}

function getTransporter() {
  const pass = normalizedSmtpPass();
  const passDigest = crypto.createHash('sha256').update(pass).digest('hex').slice(0, 16);
  const sig = `${env.smtpHost}|${env.smtpPort}|${env.smtpSecure}|${env.smtpUser}|${passDigest}`;
  if (cachedTransporter && cachedConfigSig === sig) return cachedTransporter;
  cachedTransporter = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    ...(env.smtpUser ? { auth: { user: env.smtpUser, pass } } : {})
  });
  cachedConfigSig = sig;
  return cachedTransporter;
}

function classifySmtpError(err) {
  const code = err?.code || '';
  const responseCode = err?.responseCode;
  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return 'SMTP authentication failed. Verify SMTP_USER is your full Gmail address, 2-Step Verification is enabled, and SMTP_PASS is a valid 16-character Google App Password (no spaces).';
  }
  if (code === 'ECONNECTION' || code === 'ESOCKET' || code === 'ETIMEDOUT') {
    return `Could not reach SMTP server (${env.smtpHost}:${env.smtpPort}). Check SMTP_HOST, SMTP_PORT, SMTP_SECURE, and outbound network access.`;
  }
  return `Email delivery failed (${code || responseCode || 'SMTP_ERROR'}). Verify your SMTP configuration in server .env.`;
}

export async function verifySmtpConnection() {
  const check = validateSmtpConfig();
  if (!check.valid) {
    return {
      ok: false,
      mode: 'unconfigured',
      missing: check.missing,
      warnings: check.warnings,
      diagnostic: `SMTP is not fully configured. Missing: ${check.missing.join(', ')}.`
    };
  }
  try {
    await getTransporter().verify();
    return {
      ok: true,
      mode: 'smtp',
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      warnings: check.warnings,
      diagnostic: 'SMTP connection and authentication verified.'
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'smtp_error',
      host: env.smtpHost,
      port: env.smtpPort,
      code: err?.code || err?.responseCode || 'SMTP_ERROR',
      warnings: check.warnings,
      diagnostic: classifySmtpError(err)
    };
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOtpEmailTemplate({ purpose, name, otp, ttlMinutes }) {
  const safeName = escapeHtml(name || 'Reader');
  const titleMap = {
    register: 'Verify Your Email Address',
    reset: 'Password Reset Verification Code'
  };
  const leadMap = {
    register: 'Welcome to ORBINETRA — THE WORLD. UNFILTERED. Enter the six-digit verification code below to verify your permanent email address and finish creating your account.',
    reset: 'We received a request to reset your ORBINETRA account password. Enter the six-digit code below to continue. If you did not request this, you can safely ignore this email.'
  };
  const subjectMap = {
    register: `ORBINETRA — Your verification code (${ttlMinutes} min expiry)`,
    reset: `ORBINETRA — Password reset code (${ttlMinutes} min expiry)`
  };

  const title = titleMap[purpose] || titleMap.register;
  const lead = leadMap[purpose] || leadMap.register;
  const subject = subjectMap[purpose] || 'ORBINETRA Verification Code';

  const text = [
    'ORBINETRA — THE WORLD. UNFILTERED.',
    '',
    `Hello ${name || 'Reader'},`,
    '',
    lead,
    '',
    `Verification Code: ${otp}`,
    `Expires in: ${ttlMinutes} minutes`,
    '',
    'Note: Once verified during registration, your email address is permanently linked to your ORBINETRA account and cannot be changed.',
    'Security Notice: Never share this code with anyone. ORBINETRA staff will never ask for your verification code or password.'
  ].join('\n');

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f7f4;padding:32px 16px;color:#0f201a;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid rgba(12,59,46,0.14);border-radius:16px;padding:32px;">
      <div style="font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#125442;font-weight:700;margin-bottom:6px;">
        ORBINETRA · THE WORLD. UNFILTERED.
      </div>
      <h1 style="margin:0 0 12px;font-size:24px;color:#0a1628;">${escapeHtml(title)}</h1>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#43574f;">
        Hello ${safeName},<br/><br/>${escapeHtml(lead)}
      </p>
      <div style="margin:22px 0;padding:18px 20px;border-radius:12px;background:#0a1628;color:#ecfdf5;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.35em;">
        ${escapeHtml(otp)}
      </div>
      <p style="margin:0 0 10px;font-size:13px;color:#43574f;">
        This code expires in <strong>${ttlMinutes} minutes</strong> and can only be used once.
      </p>
      <p style="margin:18px 0 0;padding-top:14px;border-top:1px solid rgba(12,59,46,0.12);font-size:12px;color:#6c7d75;">
        Do not share this code with anyone. ORBINETRA will never ask for your verification code or password.
      </p>
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendOtpEmail({ to, name, otp, purpose = 'register', ttlMinutes = env.emailOtpTtlMinutes }) {
  const { subject, text, html } = buildOtpEmailTemplate({ purpose, name, otp, ttlMinutes });

  if (transportOverride) {
    return transportOverride({ to, from: env.emailFrom, subject, text, html, otp, purpose });
  }

  if (isSmtpConfigured()) {
    try {
      const info = await getTransporter().sendMail({
        from: env.emailFrom,
        to,
        subject,
        text,
        html
      });
      return { delivered: true, mode: 'smtp', messageId: info?.messageId || null };
    } catch (err) {
      const wrapped = new Error(classifySmtpError(err));
      wrapped.statusCode = 502;
      wrapped.code = 'EMAIL_DELIVERY_FAILED';
      throw wrapped;
    }
  }

  // Clearly marked dev/test fallback — NEVER runs outside exact development or test NODE_ENV
  if (env.nodeEnv === 'development' || env.nodeEnv === 'test') {
    if (env.nodeEnv === 'development') {
      console.warn(`[DEV TEST MAILER — SMTP NOT CONFIGURED] purpose=${purpose} to=${maskEmail(to)} otp=${otp} (expires ${ttlMinutes}m)`);
    }
    return { delivered: false, mode: 'dev_console_fallback', messageId: null };
  }

  const err = new Error('Email verification service (SMTP) is not configured on the server.');
  err.statusCode = 503;
  err.code = 'EMAIL_SERVICE_UNCONFIGURED';
  throw err;
}

export function getEmailServiceStatus() {
  const check = validateSmtpConfig();
  return {
    smtpConfigured: check.valid,
    mode: check.valid ? 'smtp' : ((env.nodeEnv === 'development' || env.nodeEnv === 'test') ? 'dev_test_mailer' : 'unconfigured'),
    missing: check.missing,
    warnings: check.warnings
  };
}

export function createUnsubscribeToken(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return crypto
    .createHmac('sha256', env.otpHashSecret)
    .update(`orbinetra-unsub:${normalized}`)
    .digest('hex');
}

export function verifyUnsubscribeToken(email, token) {
  if (!email || !token || typeof token !== 'string') return false;
  const expected = createUnsubscribeToken(email);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(token.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function deliverEmail({ to, subject, text, html, meta = {} }) {
  if (transportOverride) {
    return transportOverride({ to, from: env.emailFrom, subject, text, html, ...meta });
  }
  if (isSmtpConfigured()) {
    try {
      const info = await getTransporter().sendMail({
        from: env.emailFrom,
        to,
        subject,
        text,
        html
      });
      return { delivered: true, mode: 'smtp', messageId: info?.messageId || null };
    } catch (err) {
      const wrapped = new Error(classifySmtpError(err));
      wrapped.statusCode = 502;
      wrapped.code = 'EMAIL_DELIVERY_FAILED';
      throw wrapped;
    }
  }
  if (env.nodeEnv === 'development') {
    console.warn(`[DEV TEST MAILER — SMTP NOT CONFIGURED] type=${meta.type || 'notification'} to=${maskEmail(to)} subject=${subject}`);
  }
  return { delivered: false, mode: 'dev_console_fallback', messageId: null };
}

export async function sendSubscriptionConfirmationEmail({
  to,
  name,
  subscriptionType = 'breaking',
  regionCode = null,
  regionName = '',
  unsubscribeUrl = ''
}) {
  const safeName = escapeHtml(name || 'Reader');
  const isRegion = subscriptionType === 'region' && regionCode;
  const scopeLabel = isRegion
    ? `${regionName || regionCode} (${regionCode}) regional news`
    : 'all breaking global news';
  const subject = isRegion
    ? `ORBINETRA — Subscribed to ${regionName || regionCode} News Alerts`
    : 'ORBINETRA — Subscribed to Breaking News Alerts';
  const unsubLine = unsubscribeUrl ? `\nUnsubscribe anytime: ${unsubscribeUrl}` : '';

  const text = [
    'ORBINETRA — THE WORLD. UNFILTERED.',
    '',
    `Hello ${name || 'Reader'},`,
    '',
    `You are now subscribed to ${scopeLabel} notifications from ORBINETRA.`,
    isRegion
      ? `Whenever a new story is published covering ${regionName || regionCode}, we will notify you at this email address.`
      : 'Whenever breaking news is published on ORBINETRA, we will notify you at this email address.',
    unsubLine
  ].join('\n');

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f7f4;padding:32px 16px;color:#0f201a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid rgba(12,59,46,0.14);border-radius:16px;padding:32px;">
      <div style="font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#125442;font-weight:700;margin-bottom:6px;">
        ORBINETRA · THE WORLD. UNFILTERED.
      </div>
      <h1 style="margin:0 0 12px;font-size:24px;color:#0a1628;">Subscription Confirmed</h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#43574f;">
        Hello ${safeName},<br/><br/>
        You are now subscribed to <strong>${escapeHtml(scopeLabel)}</strong>.
        ${isRegion
          ? `Whenever new reporting covering <strong>${escapeHtml(regionName || regionCode)}</strong> is published on ORBINETRA, we will email you a concise digest with direct source attribution.`
          : 'Whenever breaking stories are published on ORBINETRA, we will send you timely email alerts with direct source attribution.'}
      </p>
      ${unsubscribeUrl ? `<p style="margin:20px 0 0;padding-top:14px;border-top:1px solid rgba(12,59,46,0.12);font-size:12px;color:#6c7d75;">Changed your mind? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#047857;text-decoration:underline;">Unsubscribe in one click</a>.</p>` : ''}
    </div>
  </div>`;

  return deliverEmail({
    to,
    subject,
    text,
    html,
    meta: { type: 'subscription_confirm', subscriptionType, regionCode }
  });
}

export async function sendNewsAlertEmail({
  to,
  name,
  subscriptionType = 'breaking',
  regionCode = null,
  regionName = '',
  articles = [],
  baseUrl = '',
  unsubscribeUrl = ''
}) {
  if (!articles.length) return { delivered: false, skipped: true };
  const isRegion = subscriptionType === 'region' && regionCode;
  const heading = isRegion
    ? `${regionName || regionCode} News Alert`
    : 'ORBINETRA Breaking News Alert';
  const subject = articles.length === 1
    ? `${isRegion ? `${regionName || regionCode} Alert` : 'Breaking'}: ${articles[0].title.slice(0, 90)}`
    : `${heading}: ${articles.length} new ${articles.length === 1 ? 'story' : 'stories'} published`;

  const listText = articles.map((a, idx) => {
    const storyUrl = a.slug ? `${baseUrl}/article/${encodeURIComponent(a.slug)}` : (a.source?.url || baseUrl);
    return `${idx + 1}. ${a.title}\n   Source: ${a.source?.name || 'Verified Publisher'}\n   Read: ${storyUrl}`;
  }).join('\n\n');

  const text = [
    'ORBINETRA — THE WORLD. UNFILTERED.',
    heading,
    '',
    `Hello ${name || 'Reader'},`,
    '',
    `The following ${articles.length === 1 ? 'story has' : 'stories have'} just been published on ORBINETRA:`,
    '',
    listText,
    unsubscribeUrl ? `\n\nUnsubscribe anytime: ${unsubscribeUrl}` : ''
  ].join('\n');

  const itemsHtml = articles.map((a) => {
    const storyUrl = a.slug ? `${baseUrl}/article/${encodeURIComponent(a.slug)}` : (a.source?.url || baseUrl);
    const sourceUrl = a.source?.url || storyUrl;
    const excerpt = a.excerpt || a.summary || '';
    return `
      <div style="padding:16px 0;border-bottom:1px solid rgba(12,59,46,0.12);">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#047857;font-weight:700;margin-bottom:4px;">
          ${a.breaking ? 'BREAKING · ' : ''}${escapeHtml(a.source?.name || 'Verified Publisher')}
        </div>
        <a href="${escapeHtml(storyUrl)}" style="font-size:17px;font-weight:700;color:#0a1628;text-decoration:none;line-height:1.35;">
          ${escapeHtml(a.title)}
        </a>
        ${excerpt ? `<p style="margin:8px 0 10px;font-size:13.5px;line-height:1.55;color:#43574f;">${escapeHtml(excerpt.slice(0, 220))}</p>` : ''}
        <div style="font-size:12px;">
          <a href="${escapeHtml(storyUrl)}" style="color:#b9440c;font-weight:600;text-decoration:none;">Read on ORBINETRA →</a>
          ${sourceUrl !== storyUrl ? ` &nbsp;·&nbsp; <a href="${escapeHtml(sourceUrl)}" style="color:#52675e;text-decoration:underline;">Original Publisher</a>` : ''}
        </div>
      </div>`;
  }).join('');

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f7f4;padding:32px 16px;color:#0f201a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid rgba(12,59,46,0.14);border-radius:16px;padding:32px;">
      <div style="font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#125442;font-weight:700;margin-bottom:6px;">
        ORBINETRA · THE WORLD. UNFILTERED.
      </div>
      <h1 style="margin:0 0 8px;font-size:24px;color:#0a1628;">${escapeHtml(heading)}</h1>
      <p style="margin:0 0 18px;font-size:14px;color:#43574f;">
        Hello ${escapeHtml(name || 'Reader')}, new reporting has just been published:
      </p>
      ${itemsHtml}
      ${unsubscribeUrl ? `<p style="margin:20px 0 0;font-size:12px;color:#6c7d75;">You received this alert because you subscribed on ORBINETRA. <a href="${escapeHtml(unsubscribeUrl)}" style="color:#047857;text-decoration:underline;">Unsubscribe in one click</a>.</p>` : ''}
    </div>
  </div>`;

  return deliverEmail({
    to,
    subject,
    text,
    html,
    meta: { type: 'news_alert', subscriptionType, regionCode, articleCount: articles.length }
  });
}
