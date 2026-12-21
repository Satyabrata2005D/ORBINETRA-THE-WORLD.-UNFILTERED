import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { databaseReady } from '../config/database.js';

export async function requireAuth(req, res, next) {
  if (!databaseReady()) {
    return res.status(503).json({ message: 'Authentication requires a configured MongoDB database.' });
  }

  try {
    const token = req.cookies?.session;
    if (!token) return res.status(401).json({ message: 'Please sign in to continue.' });

    const payload = jwt.verify(token, env.jwtSecret);
    const user = await User.findById(payload.sub).select('+phoneNumber +dateOfBirth +avatarStorageKey +tokenVersion');
    if (!user) return res.status(401).json({ message: 'Your session is no longer valid.' });
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
    }
    if (user.accountStatus === 'suspended') {
      return res.status(403).json({ message: 'This account has been suspended. Please contact support.' });
    }
    if (user.accountStatus === 'pending' || !user.emailVerifiedAt) {
      return res.status(403).json({ message: 'Please verify your email address before continuing.', code: 'EMAIL_NOT_VERIFIED' });
    }

    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ message: 'Please sign in to continue.' });
  }
}

export async function optionalAuth(req, res, next) {
  if (!databaseReady()) return next();
  try {
    const token = req.cookies?.session;
    if (!token) return next();
    const payload = jwt.verify(token, env.jwtSecret);
    const user = await User.findById(payload.sub).select('+tokenVersion name role accountStatus email emailVerifiedAt countryOfOrigin preferences');
    if (
      user
      && user.accountStatus === 'active'
      && Boolean(user.emailVerifiedAt)
      && (payload.tv ?? 0) === (user.tokenVersion ?? 0)
    ) {
      req.user = user;
    }
  } catch {
    // Invalid optional cookie simply proceeds unauthenticated
  }
  return next();
}

export function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ message: 'You do not have permission for this action.' });
    next();
  };
}
