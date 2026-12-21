import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export function createToken(userId, tokenVersion = 0) {
  return jwt.sign(
    { sub: userId, tv: Number(tokenVersion) || 0 },
    env.jwtSecret,
    { algorithm: 'HS256', expiresIn: env.jwtExpiresIn }
  );
}

export function verifySessionToken(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
}

export function sessionCookieOptions() {
  const configured = String(env.cookieSameSite || 'lax').toLowerCase();
  const sameSite = ['lax', 'strict', 'none'].includes(configured) ? configured : 'lax';
  return {
    httpOnly: true,
    secure: env.nodeEnv === 'production' || sameSite === 'none',
    sameSite,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/'
  };
}
