import { databaseReady } from '../config/database.js';
import { env } from '../config/env.js';
import { Subscriber } from '../models/Subscriber.js';
import { User } from '../models/User.js';
import { createUnsubscribeToken, sendNewsAlertEmail } from './emailService.js';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_ARTICLES_PER_EMAIL = 6;
const MAX_NOTIFIED_KEYS = 100;

export function getRegionDisplayName(code) {
  if (!code || code === 'ALL') return 'Global';
  try {
    return regionNames.of(String(code).toUpperCase()) || String(code).toUpperCase();
  } catch {
    return String(code).toUpperCase();
  }
}

export function resolvePublicBaseUrl() {
  if (env.nodeEnv === 'production' && env.clientUrl) {
    return env.clientUrl.replace(/\/+$/, '');
  }
  return `http://localhost:${env.port}`;
}

export function buildUnsubscribeUrl(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const token = createUnsubscribeToken(normalized);
  return `${resolvePublicBaseUrl()}/api/newsletter/unsubscribe?email=${encodeURIComponent(normalized)}&token=${encodeURIComponent(token)}`;
}

function getArticleKey(article) {
  return String(article?.articleId || article?.canonicalUrl || article?.slug || article?._id || '').trim();
}

function getArticleCountryCodes(article) {
  const codes = new Set();
  if (article?.country?.code) codes.add(String(article.country.code).toUpperCase());
  if (article?.incidentLocation?.countryCode) codes.add(String(article.incidentLocation.countryCode).toUpperCase());
  if (article?.publisherCountry) codes.add(String(article.publisherCountry).toUpperCase());
  if (article?.source?.country) codes.add(String(article.source.country).toUpperCase());
  if (Array.isArray(article?.aboutCountries)) {
    for (const c of article.aboutCountries) {
      if (c) codes.add(String(c).toUpperCase());
    }
  }
  return codes;
}

export async function notifySubscribersForNewArticles(rawArticles = [], { force = false } = {}) {
  if (!databaseReady() || !Array.isArray(rawArticles) || rawArticles.length === 0) {
    return { notifiedCount: 0, sentEmails: 0, failedEmails: 0 };
  }

  const published = rawArticles.filter((a) => (
    a
    && a.title
    && getArticleKey(a)
    && (!a.editorialStatus || a.editorialStatus === 'PUBLISHED')
    && !a.isDemo
  ));
  if (!published.length) {
    return { notifiedCount: 0, sentEmails: 0, failedEmails: 0 };
  }

  const allRegionsInBatch = new Set();
  const breakingArticles = [];
  for (const article of published) {
    for (const code of getArticleCountryCodes(article)) allRegionsInBatch.add(code);
    if (article.breaking) breakingArticles.push(article);
  }

  const queryOr = [];
  if (breakingArticles.length > 0) {
    queryOr.push({ subscriptionType: 'breaking' });
  }
  if (allRegionsInBatch.size > 0) {
    queryOr.push({ subscriptionType: 'region', regionCode: { $in: Array.from(allRegionsInBatch) } });
  }
  if (!queryOr.length) {
    return { notifiedCount: 0, sentEmails: 0, failedEmails: 0 };
  }

  const now = Date.now();
  const subscribers = await Subscriber.find({
    active: true,
    $or: queryOr
  })
    .select('email user subscriptionType regionCode subscribedAt lastNotifiedAt notifiedArticleKeys')
    .lean();

  if (!subscribers.length) {
    return { notifiedCount: 0, sentEmails: 0, failedEmails: 0 };
  }

  const userIds = subscribers.map((s) => s.user).filter(Boolean);
  const userNameMap = new Map();
  if (userIds.length > 0) {
    const users = await User.find({ _id: { $in: userIds } }).select('_id name').lean();
    for (const u of users) userNameMap.set(String(u._id), u.name);
  }

  const baseUrl = resolvePublicBaseUrl();
  let sentEmails = 0;
  let failedEmails = 0;

  for (const sub of subscribers) {
    if (!force && sub.lastNotifiedAt && now - new Date(sub.lastNotifiedAt).getTime() < ALERT_COOLDOWN_MS) {
      continue;
    }

    const seenKeys = new Set(Array.isArray(sub.notifiedArticleKeys) ? sub.notifiedArticleKeys : []);
    const candidates = sub.subscriptionType === 'region' && sub.regionCode
      ? published.filter((a) => getArticleCountryCodes(a).has(sub.regionCode))
      : breakingArticles;

    const fresh = candidates
      .filter((a) => !seenKeys.has(getArticleKey(a)))
      .slice(0, MAX_ARTICLES_PER_EMAIL);

    if (!fresh.length) continue;

    try {
      await sendNewsAlertEmail({
        to: sub.email,
        name: sub.user ? userNameMap.get(String(sub.user)) : 'Reader',
        subscriptionType: sub.subscriptionType,
        regionCode: sub.regionCode,
        regionName: sub.regionCode ? getRegionDisplayName(sub.regionCode) : '',
        articles: fresh,
        baseUrl,
        unsubscribeUrl: buildUnsubscribeUrl(sub.email)
      });

      const sentKeys = fresh.map(getArticleKey).filter(Boolean);
      await Subscriber.updateOne(
        { _id: sub._id },
        {
          $set: { lastNotifiedAt: new Date(now) },
          $push: {
            notifiedArticleKeys: {
              $each: sentKeys,
              $slice: -MAX_NOTIFIED_KEYS
            }
          }
        }
      );
      sentEmails += 1;
    } catch (err) {
      failedEmails += 1;
      console.warn(`[notificationService] Alert dispatch failed (${err?.code || 'ERROR'}).`);
    }
  }

  return {
    notifiedCount: sentEmails,
    sentEmails,
    failedEmails
  };
}
