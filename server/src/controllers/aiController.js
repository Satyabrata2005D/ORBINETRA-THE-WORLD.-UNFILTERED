import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import { AIResearchJob } from '../models/AIResearchJob.js';
import { AIResearchEvidence } from '../models/AIResearchEvidence.js';
import { AIVerificationResult } from '../models/AIVerificationResult.js';
import { EditorialReview } from '../models/EditorialReview.js';
import { PublicationLog } from '../models/PublicationLog.js';
import { GeneratedVisual } from '../models/GeneratedVisual.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { parseStrictIsoDate } from '../utils/security.js';
import { getAIProvidersStatusSummary, getDailyAIUsage, updateAISettings } from '../services/aiConfigService.js';
import { executeAIResearchPipeline } from '../services/AIResearchOrchestrator.js';
import { evaluateEvidenceBundle } from '../services/NewsFactVerificationService.js';
import { generateVerifiedArticle } from '../services/AIArticleGenerationService.js';
import { isValidVisualFilename, resolveOrGenerateArticleVisual, VISUAL_STORAGE_DIR } from '../services/AIImageGenerationService.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const validIsoDate = z.string().regex(isoDateRegex).refine((v) => Boolean(parseStrictIsoDate(v)), 'Invalid calendar date.');

const startResearchSchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('ALL'),
  state: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  date: validIsoDate.optional(),
  from: validIsoDate.optional(),
  to: validIsoDate.optional(),
  dateMode: z.enum(['published', 'event']).default('published'),
  category: z.string().trim().max(40).default('All'),
  language: z.string().trim().min(2).max(5).default('en'),
  keywords: z.string().trim().max(160).optional(),
  forceAI: z.boolean().optional(),
  forceRefresh: z.boolean().optional(),
  generateArticle: z.boolean().optional(),
  generateImage: z.boolean().optional()
});

const settingsPatchSchema = z.object({
  aiResearchEnabled: z.boolean().optional(),
  autoPublishLowRisk: z.boolean().optional(),
  requireHumanReview: z.boolean().optional(),
  aiImageGenerationEnabled: z.boolean().optional(),
  dailyResearchLimit: z.number().int().min(0).max(10000).optional(),
  dailyImageLimit: z.number().int().min(0).max(1000).optional(),
  dailySpendLimitUsd: z.number().min(0).max(1000).optional(),
  maxResearchAttempts: z.number().int().min(1).max(5).optional()
});

const decisionSchema = z.object({
  notes: z.string().trim().max(500).optional()
});

export async function startResearchJob(req, res, next) {
  try {
    const input = startResearchSchema.parse(req.body || {});
    const result = await executeAIResearchPipeline({
      ...input,
      countryCode: input.country,
      trigger: req.user?.role === 'admin' ? 'admin_manual' : 'editor_manual',
      triggeredBy: req.user?.email || 'staff'
    });
    const statusCode = result.blocked ? 429 : (result.ok ? 200 : 502);
    return res.status(statusCode).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function listResearchJobs(req, res, next) {
  try {
    if (!databaseReady()) return res.json({ jobs: [] });
    const jobs = await AIResearchJob.find().sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ jobs });
  } catch (err) {
    return next(err);
  }
}

export async function getResearchJob(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const job = await AIResearchJob.findOne({ jobId: req.params.jobId }).lean();
    if (!job) return res.status(404).json({ message: 'Research job not found.' });
    return res.json({ job });
  } catch (err) {
    return next(err);
  }
}

export async function getResearchJobSources(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const sources = await AIResearchEvidence.find({ jobId: req.params.jobId }).sort({ qualityTier: 1, createdAt: 1 }).lean();
    return res.json({ jobId: req.params.jobId, sources, total: sources.length });
  } catch (err) {
    return next(err);
  }
}

export async function getResearchJobVerification(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const verification = await AIVerificationResult.findOne({ jobId: req.params.jobId }).sort({ verifiedAt: -1 }).lean();
    if (!verification) return res.status(404).json({ message: 'Verification record not found for this job.' });
    return res.json({ verification });
  } catch (err) {
    return next(err);
  }
}

export async function runVerification(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const jobId = String(req.body?.jobId || '').trim();
    if (!jobId) return res.status(400).json({ message: 'jobId is required.' });
    const evidence = await AIResearchEvidence.find({ jobId }).lean();
    if (!evidence.length) return res.status(404).json({ message: 'No collected evidence found for this jobId.' });

    const job = await AIResearchJob.findOne({ jobId }).lean();
    const evaluation = evaluateEvidenceBundle({ rawSources: evidence, queryContext: job?.query || {} });

    const doc = await AIVerificationResult.create({
      jobId,
      articleId: job?.generatedArticleId,
      verdict: evaluation.verdict,
      evidenceClassification: evaluation.evidenceClassification,
      totalRawSources: evaluation.totalRawSources,
      uniqueIndependentSources: evaluation.uniqueIndependentSources,
      syndicatedCollapsedCount: evaluation.syndicatedCollapsedCount,
      tierCounts: evaluation.tierCounts,
      independentSourceUrls: evaluation.independentSourceUrls,
      independentPublishers: evaluation.independentPublishers,
      corroborationPassed: evaluation.corroborationPassed,
      officialPlusIndependentPassed: evaluation.officialPlusIndependentPassed,
      eventDateConsensus: evaluation.eventDateConsensus,
      locationConsensus: evaluation.locationConsensus,
      establishedFacts: evaluation.establishedFacts,
      allegations: evaluation.allegations,
      unknownOrMissing: evaluation.unknownOrMissing,
      contradictions: evaluation.contradictions,
      claimTraceability: evaluation.claimTraceability,
      sensitivityFlags: evaluation.sensitivityFlags,
      riskLevel: evaluation.riskLevel,
      autoPublishEligible: evaluation.autoPublishEligible,
      autoPublishBlockedReasons: evaluation.autoPublishBlockedReasons,
      verifiedAt: new Date()
    });

    return res.json({ ok: true, verification: doc });
  } catch (err) {
    return next(err);
  }
}

export async function getArticleVerification(req, res, next) {
  try {
    if (!databaseReady()) return res.json({ verification: null, evidence: [], visual: null });
    const idParam = req.params.articleId;
    const query = mongoose.isValidObjectId(idParam)
      ? { $or: [{ _id: idParam }, { slug: idParam }, { articleId: idParam }] }
      : { $or: [{ slug: idParam }, { articleId: idParam }] };

    const article = await Article.findOne(query).select('_id aiResearchJobId verificationId aiAssisted aiDisclosure evidenceClassification verificationStatus editorialStatus sourceUrls sourcePublisherNames imageOrigin imageLabel lastVerifiedAt').lean();
    if (!article) return res.status(404).json({ message: 'Article not found.' });

    const isStaff = req.user && ['editor', 'admin'].includes(req.user.role);
    if (article.editorialStatus && article.editorialStatus !== 'PUBLISHED' && !isStaff) {
      return res.status(404).json({ message: 'Article not found.' });
    }

    const [verification, evidence, visual] = await Promise.all([
      article.verificationId
        ? AIVerificationResult.findById(article.verificationId).lean()
        : AIVerificationResult.findOne({ articleId: article._id }).sort({ verifiedAt: -1 }).lean(),
      article.aiResearchJobId
        ? AIResearchEvidence.find({ jobId: article.aiResearchJobId }).sort({ qualityTier: 1 }).lean()
        : AIResearchEvidence.find({ articleId: article._id }).sort({ qualityTier: 1 }).lean(),
      isStaff
        ? GeneratedVisual.findOne({ articleId: article._id }).sort({ generatedAt: -1 }).lean()
        : GeneratedVisual.findOne({ articleId: article._id }).sort({ generatedAt: -1 }).select('-storagePath -prompt').lean()
    ]);

    return res.json({ article, verification, evidence, visual });
  } catch (err) {
    return next(err);
  }
}

export async function generateArticleEndpoint(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const jobId = String(req.body?.jobId || '').trim();
    if (!jobId) return res.status(400).json({ message: 'jobId is required.' });
    const [job, verification, evidence] = await Promise.all([
      AIResearchJob.findOne({ jobId }).lean(),
      AIVerificationResult.findOne({ jobId }).sort({ verifiedAt: -1 }).lean(),
      AIResearchEvidence.find({ jobId }).lean()
    ]);
    if (!verification) return res.status(400).json({ message: 'Run verification before generating an article.' });

    const draft = await generateVerifiedArticle({
      verification,
      evidenceSources: evidence,
      queryContext: job?.query || {}
    });
    if (!draft.ok) return res.status(502).json(draft);
    return res.json(draft);
  } catch (err) {
    return next(err);
  }
}

async function resolveArticleForDecision(idParam) {
  const query = mongoose.isValidObjectId(idParam)
    ? { $or: [{ _id: idParam }, { slug: idParam }, { articleId: idParam }] }
    : { $or: [{ slug: idParam }, { articleId: idParam }] };
  return Article.findOne(query);
}

export async function approveArticle(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const { notes = '' } = decisionSchema.parse(req.body || {});
    const article = await resolveArticleForDecision(req.params.articleId);
    if (!article) return res.status(404).json({ message: 'Article not found.' });

    const prevStatus = article.editorialStatus;
    article.editorialStatus = 'PUBLISHED';
    article.publishedAtOnOrbinetra = article.publishedAtOnOrbinetra || new Date();
    article.lastVerifiedAt = new Date();
    await article.save();

    if (article.eventId || article.eventUri) {
      const evFilter = article.eventId ? { eventId: article.eventId } : { eventUri: article.eventUri };
      await NewsEvent.updateMany(evFilter, { $set: { editorialStatus: 'PUBLISHED' } }).catch(() => {});
    }

    await EditorialReview.findOneAndUpdate(
      { articleId: article._id },
      {
        $set: {
          status: 'APPROVED',
          reviewerId: req.user._id,
          reviewerEmail: req.user.email,
          decisionNotes: notes,
          reviewedAt: new Date()
        },
        $push: { history: { action: 'approved_and_published', actor: req.user.email, notes, at: new Date() } }
      },
      { upsert: true }
    );

    const idempotencyKey = `editor_approve:${article._id}`;
    await PublicationLog.updateOne(
      { idempotencyKey },
      {
        $set: {
          idempotencyKey,
          articleId: article._id,
          jobId: article.aiResearchJobId || '',
          action: 'EDITOR_APPROVED_PUBLISHED',
          actor: req.user.email,
          previousStatus: prevStatus,
          nextStatus: 'PUBLISHED',
          reason: notes || 'Approved by editor.'
        }
      },
      { upsert: true }
    );

    return res.json({ ok: true, article });
  } catch (err) {
    return next(err);
  }
}

export async function rejectArticle(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const { notes = '' } = decisionSchema.parse(req.body || {});
    const article = await resolveArticleForDecision(req.params.articleId);
    if (!article) return res.status(404).json({ message: 'Article not found.' });

    const prevStatus = article.editorialStatus;
    article.editorialStatus = 'REJECTED';
    article.verificationStatus = 'rejected';
    await article.save();

    if (article.eventId || article.eventUri) {
      const evFilter = article.eventId ? { eventId: article.eventId } : { eventUri: article.eventUri };
      await NewsEvent.updateMany(evFilter, { $set: { editorialStatus: 'REJECTED' } }).catch(() => {});
    }

    await EditorialReview.findOneAndUpdate(
      { articleId: article._id },
      {
        $set: {
          status: 'REJECTED',
          reviewerId: req.user._id,
          reviewerEmail: req.user.email,
          decisionNotes: notes,
          reviewedAt: new Date()
        },
        $push: { history: { action: 'rejected', actor: req.user.email, notes, at: new Date() } }
      },
      { upsert: true }
    );

    await PublicationLog.create({
      idempotencyKey: `editor_reject:${article._id}:${Date.now()}`,
      articleId: article._id,
      jobId: article.aiResearchJobId || '',
      action: 'REJECTED',
      actor: req.user.email,
      previousStatus: prevStatus,
      nextStatus: 'REJECTED',
      reason: notes || 'Rejected by editor.'
    });

    return res.json({ ok: true, article });
  } catch (err) {
    return next(err);
  }
}

export async function retractArticle(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const { notes = '' } = decisionSchema.parse(req.body || {});
    const article = await resolveArticleForDecision(req.params.articleId);
    if (!article) return res.status(404).json({ message: 'Article not found.' });

    const prevStatus = article.editorialStatus;
    article.editorialStatus = 'RETRACTED';
    await article.save();

    if (article.eventId || article.eventUri) {
      const evFilter = article.eventId ? { eventId: article.eventId } : { eventUri: article.eventUri };
      await NewsEvent.updateMany(evFilter, { $set: { editorialStatus: 'RETRACTED' } }).catch(() => {});
    }

    await EditorialReview.findOneAndUpdate(
      { articleId: article._id },
      {
        $set: {
          status: 'RETRACTED',
          reviewerId: req.user._id,
          reviewerEmail: req.user.email,
          decisionNotes: notes,
          reviewedAt: new Date()
        },
        $push: { history: { action: 'retracted', actor: req.user.email, notes, at: new Date() } }
      },
      { upsert: true }
    );

    await PublicationLog.create({
      idempotencyKey: `editor_retract:${article._id}:${Date.now()}`,
      articleId: article._id,
      jobId: article.aiResearchJobId || '',
      action: 'RETRACTED',
      actor: req.user.email,
      previousStatus: prevStatus,
      nextStatus: 'RETRACTED',
      reason: notes || 'Retracted by editor.'
    });

    return res.json({ ok: true, article });
  } catch (err) {
    return next(err);
  }
}

export async function generateImageEndpoint(req, res, next) {
  try {
    if (!databaseReady()) return res.status(503).json({ message: 'MongoDB not connected.' });
    const articleIdParam = String(req.body?.articleId || '').trim();
    const article = articleIdParam ? await resolveArticleForDecision(articleIdParam) : null;
    if (!article) return res.status(404).json({ message: 'Valid verified articleId is required before generating an illustration.' });
    if (['REJECTED', 'RETRACTED'].includes(article.editorialStatus)) {
      return res.status(400).json({ message: 'Cannot generate an illustration for a rejected or retracted article.' });
    }

    const oldVisual = await GeneratedVisual.findOne({ articleId: article._id }).sort({ generatedAt: -1 }).lean();

    const verification = article.verificationId
      ? await AIVerificationResult.findById(article.verificationId).lean()
      : null;

    const result = await resolveOrGenerateArticleVisual({
      articleId: article._id,
      jobId: article.aiResearchJobId || '',
      headline: article.title,
      category: article.category,
      countryName: article.country?.name || 'World',
      verificationVerdict: verification?.verdict || (article.verificationStatus === 'verified' ? 'VERIFIED' : 'UNVERIFIED'),
      sensitivityFlags: verification?.sensitivityFlags || [],
      publisherImageUrl: req.body?.forceAIIllustration ? '' : (article.imageOrigin === 'publisher_original' ? article.imageUrl : ''),
      allowAIGeneration: true
    });

    if (result.ok) {
      article.imageUrl = result.publicUrl;
      if (result.aiGenerated) article.generatedImageUrl = result.publicUrl;
      article.imageOrigin = result.imageOrigin;
      article.imageLabel = result.imageLabel || '';
      await article.save();
      if (oldVisual?.storagePath && result.storagePath && oldVisual.storagePath !== result.storagePath) {
        const resolvedOld = path.resolve(oldVisual.storagePath);
        if (resolvedOld.startsWith(path.resolve(VISUAL_STORAGE_DIR) + path.sep)) {
          await fs.unlink(resolvedOld).catch(() => {});
        }
      }
    }

    return res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function serveGeneratedImage(req, res) {
  const filename = req.params.filename;
  if (!isValidVisualFilename(filename)) {
    return res.status(400).json({ message: 'Invalid visual filename.' });
  }
  const fullPath = path.resolve(VISUAL_STORAGE_DIR, filename);
  if (!fullPath.startsWith(path.resolve(VISUAL_STORAGE_DIR) + path.sep)) {
    return res.status(400).json({ message: 'Invalid visual filename.' });
  }
  try {
    await fs.access(fullPath);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(fullPath);
  } catch {
    return res.status(404).json({ message: 'Generated visual not found.' });
  }
}

export async function getEditorialQueue(req, res, next) {
  try {
    if (!databaseReady()) return res.json({ items: [], total: 0 });
    const statusFilter = req.query.status && ['EDITOR_REVIEW', 'APPROVED', 'REJECTED', 'RETRACTED'].includes(String(req.query.status))
      ? { status: String(req.query.status) }
      : {};
    const items = await EditorialReview.find(statusFilter)
      .populate('articleId')
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    return res.json({ items, total: items.length });
  } catch (err) {
    return next(err);
  }
}

export async function getEditorialPending(req, res, next) {
  try {
    if (!databaseReady()) return res.json({ items: [], total: 0 });
    const items = await EditorialReview.find({ status: 'EDITOR_REVIEW' })
      .populate('articleId')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.json({ items, total: items.length });
  } catch (err) {
    return next(err);
  }
}

export async function getAIProviderStatus(req, res, next) {
  try {
    const summary = await getAIProvidersStatusSummary();
    const isStaff = req.user && ['editor', 'admin'].includes(req.user.role);
    if (!isStaff) {
      return res.json({
        providers: (summary.providers || []).map((p) => ({
          providerId: p.providerId,
          name: p.name,
          configured: p.configured,
          status: p.status,
          model: p.model
        }))
      });
    }
    return res.json(summary);
  } catch (err) {
    return next(err);
  }
}

export async function getAIProviderUsage(req, res, next) {
  try {
    const [summary, usage, recentLogs] = await Promise.all([
      getAIProvidersStatusSummary(),
      getDailyAIUsage(),
      databaseReady() ? PublicationLog.find().sort({ timestamp: -1 }).limit(20).lean() : Promise.resolve([])
    ]);
    return res.json({ usage, providers: summary.providers, settings: summary.settings, recentLogs });
  } catch (err) {
    return next(err);
  }
}

export async function patchAISettings(req, res, next) {
  try {
    const patch = settingsPatchSchema.parse(req.body || {});
    const updated = await updateAISettings(patch, req.user?.email || 'admin');
    return res.json({ ok: true, settings: updated });
  } catch (err) {
    return next(err);
  }
}
