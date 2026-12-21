import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export function createToken(userId, tokenVersion = 0) {
  return jwt.sign({ sub: userId, tv: Number(tokenVersion) || 0 }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: env.nodeEnv === 'production',
    sameSite: env.nodeEnv === 'production' ? 'none' : 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/'
  };
}
