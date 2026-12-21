import assert from 'node:assert/strict';
import { test } from 'node:test';
import { env, validateRuntimeConfig } from '../src/config/env.js';
import { sendOtpEmail, setMailTransportOverride } from '../src/services/emailService.js';

const validJwt = 'a'.repeat(40);
const validOtp = 'b'.repeat(40);

const validProdEnv = {
  NODE_ENV: 'production',
  JWT_SECRET: validJwt,
  OTP_HASH_SECRET: validOtp,
  MONGODB_URI: 'mongodb+srv://example-host/orbinetra',
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '587',
  SMTP_USER: 'mailer@example.com',
  SMTP_PASS: 'example-app-password',
  EMAIL_FROM: 'ORBINETRA <mailer@example.com>',
  CLIENT_URL: 'https://orbinetra.example',
  FIELD_ENCRYPTION_KEY: 'c'.repeat(64)
};

test('Task 3: unset NODE_ENV defaults to production and enforces all production secrets', () => {
  const { NODE_ENV, ...withoutNodeEnv } = validProdEnv;
  void NODE_ENV;
  assert.equal(validateRuntimeConfig(withoutNodeEnv), 'production');

  assert.throws(() => validateRuntimeConfig({ NODE_ENV: 'development' }), /JWT_SECRET/);
  assert.throws(() => validateRuntimeConfig({ NODE_ENV: 'development', JWT_SECRET: 'short', OTP_HASH_SECRET: validOtp }), /JWT_SECRET/);
  assert.throws(() => validateRuntimeConfig({ NODE_ENV: 'development', JWT_SECRET: validJwt, OTP_HASH_SECRET: 'short' }), /OTP_HASH_SECRET/);
  assert.throws(() => validateRuntimeConfig({ NODE_ENV: 'development', JWT_SECRET: validJwt, OTP_HASH_SECRET: validJwt }), /distinct/);

  assert.throws(() => validateRuntimeConfig({ ...validProdEnv, MONGODB_URI: '' }), /MONGODB_URI/);
  assert.throws(() => validateRuntimeConfig({ ...validProdEnv, SMTP_PASS: '' }), /SMTP_PASS/);
  assert.throws(() => validateRuntimeConfig({ ...validProdEnv, CLIENT_URL: 'http://orbinetra.example' }), /https:\/\//);
  assert.throws(() => validateRuntimeConfig({ ...validProdEnv, FIELD_ENCRYPTION_KEY: 'not-a-key' }), /FIELD_ENCRYPTION_KEY/);

  assert.equal(validateRuntimeConfig({ NODE_ENV: 'test' }), 'test');
});

test('Task 3: console OTP fallback refuses to run outside exact development or test NODE_ENV', async () => {
  setMailTransportOverride(null);
  const prevNodeEnv = env.nodeEnv;
  const prevSmtpHost = env.smtpHost;
  try {
    env.smtpHost = '';
    env.nodeEnv = 'staging';
    await assert.rejects(
      () => sendOtpEmail({ to: 'user@example.com', name: 'Test', otp: '123456', purpose: 'register' }),
      (err) => err.code === 'EMAIL_SERVICE_UNCONFIGURED' && err.statusCode === 503
    );
    env.nodeEnv = 'production';
    await assert.rejects(
      () => sendOtpEmail({ to: 'user@example.com', name: 'Test', otp: '123456', purpose: 'register' }),
      (err) => err.code === 'EMAIL_SERVICE_UNCONFIGURED' && err.statusCode === 503
    );
  } finally {
    env.nodeEnv = prevNodeEnv;
    env.smtpHost = prevSmtpHost;
  }
});
