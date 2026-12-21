import { z } from 'zod';
import { databaseReady } from '../config/database.js';
import { ContactMessage } from '../models/ContactMessage.js';
import { Subscriber } from '../models/Subscriber.js';
import { sendSubscriptionConfirmationEmail, verifyUnsubscribeToken } from '../services/emailService.js';
import { buildUnsubscribeUrl, getRegionDisplayName } from '../services/notificationService.js';

const contactSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email(),
  category: z.enum(['General', 'Editorial', 'Technical Support', 'Partnerships', 'Correction']).default('General'),
  subject: z.string().trim().min(3).max(140),
  message: z.string().trim().min(10).max(2000)
});

const guestNewsletterSchema = z.object({
  email: z.string().trim().email()
});

function resolveUserRegion(user) {
  return String(user?.countryOfOrigin || user?.preferences?.preferredCountry || 'US').toUpperCase();
}

export async function submitContact(req, res, next) {
  try {
    const data = contactSchema.parse(req.body);
    let persisted = false;
    if (databaseReady()) {
      await ContactMessage.create(data);
      persisted = true;
    }
    return res.status(201).json({
      ok: true,
      persisted,
      message: persisted
        ? 'Your message has been logged for our editorial & support team.'
        : 'Message validated (showcase mode — connect MongoDB to store support tickets).'
    });
  } catch (error) { return next(error); }
}

export async function getNewsletterStatus(req, res, next) {
  try {
    if (!req.user) {
      return res.json({ authenticated: false, subscribed: false });
    }
    const regionCode = resolveUserRegion(req.user);
    const regionName = getRegionDisplayName(regionCode);
    if (!databaseReady()) {
      return res.json({
        authenticated: true,
        subscribed: false,
        email: req.user.email,
        subscriptionType: 'region',
        regionCode,
        regionName
      });
    }
    const existing = await Subscriber.findOne({ email: req.user.email.toLowerCase() }).lean();
    return res.json({
      authenticated: true,
      subscribed: Boolean(existing?.active),
      email: req.user.email,
      subscriptionType: existing?.subscriptionType || 'region',
      regionCode: existing?.regionCode || regionCode,
      regionName: getRegionDisplayName(existing?.regionCode || regionCode)
    });
  } catch (error) { return next(error); }
}

export async function subscribeNewsletter(req, res, next) {
  try {
    const isAuthenticated = Boolean(req.user);
    let email;
    let subscriptionType;
    let regionCode = null;
    let regionName = '';
    let userId = null;
    let name = 'Reader';

    if (isAuthenticated) {
      // Registered users subscribe automatically with their permanent account email and registered region.
      email = String(req.user.email).trim().toLowerCase();
      userId = req.user._id;
      name = req.user.name || 'Reader';
      subscriptionType = 'region';
      regionCode = resolveUserRegion(req.user);
      regionName = getRegionDisplayName(regionCode);
    } else {
      const parsed = guestNewsletterSchema.parse(req.body || {});
      email = parsed.email.toLowerCase();
      subscriptionType = 'breaking';
    }

    let persisted = false;
    if (databaseReady()) {
      await Subscriber.findOneAndUpdate(
        { email },
        {
          $set: {
            email,
            user: userId,
            subscriptionType,
            regionCode,
            active: true,
            unsubscribedAt: null,
            subscribedAt: new Date()
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
      persisted = true;
    }

    let confirmationSent = false;
    try {
      const delivery = await sendSubscriptionConfirmationEmail({
        to: email,
        name,
        subscriptionType,
        regionCode,
        regionName,
        unsubscribeUrl: buildUnsubscribeUrl(email)
      });
      confirmationSent = Boolean(delivery?.delivered);
    } catch {
      confirmationSent = false;
    }

    const message = isAuthenticated
      ? `Subscribed! You will receive email notifications whenever news is published for ${regionName} (${regionCode}).`
      : 'Subscribed! You will receive email alerts whenever breaking news is published on ORBINETRA.';

    return res.status(201).json({
      ok: true,
      persisted,
      subscribed: true,
      email,
      subscriptionType,
      regionCode,
      regionName,
      confirmationSent,
      message
    });
  } catch (error) { return next(error); }
}

export async function unsubscribeAuthenticated(req, res, next) {
  try {
    const email = String(req.user.email).trim().toLowerCase();
    if (databaseReady()) {
      await Subscriber.updateOne(
        { email },
        { $set: { active: false, unsubscribedAt: new Date() } }
      );
    }
    return res.json({
      ok: true,
      subscribed: false,
      message: 'You have unsubscribed from ORBINETRA email alerts.'
    });
  } catch (error) { return next(error); }
}

export async function unsubscribeByToken(req, res, next) {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    const token = String(req.query.token || '').trim();
    if (!email || !token || !verifyUnsubscribeToken(email, token)) {
      return res.status(400).type('html').send(
        '<!doctype html><html><body style="font-family:sans-serif;background:#f4f7f4;color:#0a1628;padding:48px;text-align:center;"><h1>Invalid Unsubscribe Link</h1><p>This link is invalid or expired.</p></body></html>'
      );
    }
    if (databaseReady()) {
      await Subscriber.updateOne(
        { email },
        { $set: { active: false, unsubscribedAt: new Date() } }
      );
    }
    return res.status(200).type('html').send(
      '<!doctype html><html><body style="font-family:sans-serif;background:#f4f7f4;color:#0a1628;padding:48px;text-align:center;"><h1>Unsubscribed</h1><p>You will no longer receive ORBINETRA news alerts at this email address.</p></body></html>'
    );
  } catch (error) { return next(error); }
}
