import crypto from 'node:crypto';
import { databaseReady } from '../config/database.js';
import { getCountry } from '../data/countries.js';
import { Article } from '../models/Article.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { AIResearchJob } from '../models/AIResearchJob.js';
import { AIResearchEvidence } from '../models/AIResearchEvidence.js';
import { AIVerificationResult } from '../models/AIVerificationResult.js';
import { EditorialReview } from '../models/EditorialReview.js';
import { PublicationLog } from '../models/PublicationLog.js';
import { slugify } from '../utils/slugify.js';
import { parseStrictIsoDate } from '../utils/security.js';
import { checkResearchBudget, estimateResearchCostUsd, getAISettings } from './aiConfigService.js';
import { runOpenAIWebResearch } from './OpenAIWebResearchService.js';
import { runGeminiWebResearch } from './GeminiWebResearchService.js';
import { evaluateEvidenceBundle } from './NewsFactVerificationService.js';
import { generateVerifiedArticle } from './AIArticleGenerationService.js';
import { resolveOrGenerateArticleVisual } from './AIImageGenerationService.js';
import { newsEvents } from './ingestionService.js';
import { exploreNews } from './newsService.js';
import { notifySubscribersForNewArticles } from './notificationService.js';

const activeJobsByDedup = new Map();
const QUERY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function computeDedupKey(query = {}) {
  const parts = [
    String(query.countryCode || 'ALL').toUpperCase(),
    String(query.state || '').toLowerCase().trim(),
    String(query.city || '').toLowerCase().trim(),
    String(query.date || query.from || '').trim(),
    String(query.to || query.date || '').trim(),
    String(query.dateMode || 'published').toLowerCase(),
    String(query.category || 'All').toLowerCase(),
    String(query.language || 'en').toLowerCase(),
    String(query.keywords || '').toLowerCase().trim()
  ];
  return crypto.createHash('sha256').update(parts.join('||')).digest('hex').slice(0, 24);
}

function buildInitialStages() {
  return [
    { key: 'news_provider_search', label: 'News provider search', status: 'pending', detail: '' },
    { key: 'openai_research', label: 'OpenAI web research', status: 'pending', detail: '' },
    { key: 'gemini_research', label: 'Gemini web research', status: 'pending', detail: '' },
    { key: 'source_verification', label: 'Source verification', status: 'pending', detail: '' },
    { key: 'article_generation', label: 'Article preparation', status: 'pending', detail: '' },
    { key: 'image_generation', label: 'Visual preparation', status: 'pending', detail: '' },
    { key: 'editorial_publication', label: 'Editorial review / publication', status: 'pending', detail: '' }
  ];
}

function updateStage(stages, key, status, detail = '') {
  const stage = stages.find((s) => s.key === key);
  if (!stage) return;
  if (status === 'running' && !stage.startedAt) stage.startedAt = new Date();
  if (['completed', 'partial', 'skipped', 'failed', 'blocked'].includes(status)) {
    stage.finishedAt = new Date();
    if (!stage.startedAt) stage.startedAt = stage.finishedAt;
  }
  stage.status = status;
  stage.detail = String(detail || '').slice(0, 320);
}

function emitJobProgress(job) {
  newsEvents.emit('ai_research', {
    jobId: job.jobId,
    status: job.status,
    stages: job.stages,
    updatedAt: new Date().toISOString()
  });
}

/**
 * Evaluates whether existing news providers + MongoDB already satisfy the query
 * or whether independent AI web research should be triggered (Phase 4).
 */
export function evaluateSearchCoverage({ explorerResult = null, queryContext = {} }) {
  const existingCount = explorerResult?.pagination?.total || 0;
  const responseState = explorerResult?.responseState || '';
  const diagnostics = explorerResult?.providerDiagnostics || [];
  const providerErrors = diagnostics
    .filter((d) => !['SUCCESS_WITH_RESULTS', 'SUCCESS_NO_RESULTS'].includes(d.state))
    .map((d) => `${d.providerName}: ${d.state} (${d.message})`);

  const historicalUnsupported = responseState === 'PLAN_RESTRICTION'
    || diagnostics.some((d) => d.state === 'PLAN_RESTRICTION' || d.state === 'PROVIDER_QUOTA_EXCEEDED');

  const hasSpecificLocalTarget = Boolean(queryContext.city || queryContext.state || (queryContext.keywords && queryContext.keywords.length >= 4));

  let shouldRunAIResearch = false;
  let triggerReason = '';

  if (existingCount === 0 && historicalUnsupported) {
    shouldRunAIResearch = true;
    triggerReason = 'Connected news providers cannot access the requested historical date window or quota.';
  } else if (existingCount === 0 && responseState === 'SUCCESS_NO_RESULTS') {
    shouldRunAIResearch = true;
    triggerReason = 'All eligible news providers returned zero matching records.';
  } else if (existingCount === 0 && responseState === 'PROVIDER_UNAVAILABLE') {
    shouldRunAIResearch = true;
    triggerReason = 'Eligible news providers are currently unavailable.';
  } else if (existingCount === 0 && hasSpecificLocalTarget) {
    shouldRunAIResearch = true;
    triggerReason = 'Specific local or topical incident was not found in indexed news providers.';
  } else if (existingCount < 2 && queryContext.dateMode === 'event') {
    shouldRunAIResearch = true;
    triggerReason = 'Insufficient independent sources found for dated event/incident corroboration.';
  } else {
    triggerReason = `Coverage appears sufficient (${existingCount} indexed record(s)).`;
  }

  return {
    newsProvidersChecked: Boolean(explorerResult),
    existingMongoCount: existingCount,
    providerArticleCount: explorerResult?.refreshStats?.fetchedCount || 0,
    historicalUnsupported,
    providerErrors,
    triggerReason,
    shouldRunAIResearch
  };
}

/**
 * Full end-to-end orchestration pipeline (Phase 10).
 * Accepts optional dependency overrides (`deps`) for deterministic mocked tests.
 */
export async function executeAIResearchPipeline(input = {}, deps = {}) {
  const countryCode = String(input.countryCode || input.country || 'ALL').toUpperCase();
  const countryMeta = countryCode !== 'ALL' ? getCountry(countryCode) : null;
  const queryContext = {
    countryCode,
    countryName: countryMeta?.name || (countryCode === 'ALL' ? 'All Countries' : countryCode),
    state: String(input.state || '').trim(),
    city: String(input.city || '').trim(),
    date: String(input.date || '').trim(),
    from: String(input.from || input.date || '').trim(),
    to: String(input.to || input.date || '').trim(),
    dateMode: input.dateMode === 'event' ? 'event' : 'published',
    category: String(input.category || 'All').trim(),
    language: String(input.language || 'en').trim().toLowerCase(),
    keywords: String(input.keywords || input.query || '').trim()
  };

  const dedupKey = computeDedupKey(queryContext);
  const trigger = input.trigger || 'api_request';
  const triggeredBy = input.triggeredBy || 'system';
  const forceRefresh = Boolean(input.forceRefresh);
  const generateArticle = input.generateArticle !== false;
  const generateImage = input.generateImage !== false;

  // 1. Check in-flight deduplication
  if (!forceRefresh && activeJobsByDedup.has(dedupKey)) {
    return activeJobsByDedup.get(dedupKey);
  }

  // 2. Check persisted cached job within TTL
  if (!forceRefresh && databaseReady() && !deps.skipCache) {
    const recentCached = await AIResearchJob.findOne({
      dedupKey,
      status: { $in: ['PUBLISHED', 'EDITOR_REVIEW', 'COMPLETED_NO_EVIDENCE'] },
      createdAt: { $gte: new Date(Date.now() - QUERY_CACHE_TTL_MS) }
    })
      .sort({ createdAt: -1 })
      .lean();
    if (recentCached) {
      return { ok: true, cached: true, job: recentCached };
    }
  }

  // 3. Budget, daily quota, spend limit, and kill-switch check
  const budget = deps.bypassBudget
    ? { allowed: true, settings: await getAISettings(), usage: {} }
    : await checkResearchBudget();

  const jobId = `air-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const stages = buildInitialStages();

  const jobDoc = databaseReady()
    ? await AIResearchJob.create({
      jobId,
      dedupKey,
      trigger,
      triggeredBy,
      status: budget.allowed ? 'QUEUED' : 'BLOCKED',
      query: queryContext,
      stages,
      maxAttempts: budget.settings?.maxResearchAttempts || 3,
      errorSummary: budget.allowed ? '' : budget.reason,
      startedAt: new Date(),
      ...(budget.allowed ? {} : { finishedAt: new Date() })
    })
    : {
      jobId,
      dedupKey,
      trigger,
      triggeredBy,
      status: budget.allowed ? 'QUEUED' : 'BLOCKED',
      query: queryContext,
      stages,
      errorSummary: budget.allowed ? '' : budget.reason,
      save: async () => {},
      toObject() { return { ...this }; }
    };

  if (!budget.allowed) {
    updateStage(jobDoc.stages, 'news_provider_search', 'skipped', 'Skipped due to AI budget or kill-switch guard.');
    updateStage(jobDoc.stages, 'openai_research', 'blocked', budget.reason);
    updateStage(jobDoc.stages, 'gemini_research', 'blocked', budget.reason);
    await jobDoc.save();
    return { ok: false, blocked: true, state: 'AI_BLOCKED', message: budget.reason, job: jobDoc.toObject() };
  }

  const runPromise = (async () => {
    try {
      // STAGE 1: Search MongoDB archive + configured news API providers
      jobDoc.status = 'NEWS_PROVIDER_SEARCH';
      updateStage(jobDoc.stages, 'news_provider_search', 'running', 'Querying MongoDB archive and eligible news providers...');
      await jobDoc.save();
      emitJobProgress(jobDoc);

      let explorerResult = deps.explorerResult || null;
      if (!explorerResult && !deps.skipNewsProviderSearch) {
        try {
          explorerResult = await exploreNews({
            countryCode: queryContext.countryCode,
            date: queryContext.date || undefined,
            from: queryContext.from || undefined,
            to: queryContext.to || undefined,
            dateMode: queryContext.dateMode,
            category: queryContext.category,
            language: queryContext.language,
            query: [queryContext.keywords, queryContext.city, queryContext.state].filter(Boolean).join(' ').trim() || undefined,
            preset: (queryContext.date || queryContext.from) ? 'custom' : 'today',
            limit: 12
          });
        } catch (err) {
          explorerResult = {
            articles: [],
            pagination: { total: 0 },
            responseState: 'PROVIDER_UNAVAILABLE',
            providerDiagnostics: [{ providerName: 'News Providers', state: 'PROVIDER_UNAVAILABLE', message: err.message }]
          };
        }
      }

      const coverage = evaluateSearchCoverage({ explorerResult, queryContext });
      jobDoc.coverageEvaluation = coverage;
      updateStage(
        jobDoc.stages,
        'news_provider_search',
        coverage.providerErrors.length > 0 && coverage.existingMongoCount === 0 ? 'partial' : 'completed',
        `${coverage.existingMongoCount} stored record(s) found. ${coverage.triggerReason}`
      );
      await jobDoc.save();
      emitJobProgress(jobDoc);

      const newsProviderSources = (explorerResult?.articles || []).map((a) => ({
        researchProvider: 'news_provider',
        sourceUrl: a.source?.url || a.canonicalUrl,
        canonicalUrl: a.canonicalUrl || a.source?.url,
        publisherName: a.source?.name || 'News Provider',
        title: a.title,
        snippet: String(a.excerpt || '').slice(0, 1000),
        publishedAt: a.publishedAt,
        publishedDateText: a.publishedAt ? new Date(a.publishedAt).toISOString().slice(0, 10) : '',
        eventOccurredAt: a.eventOccurredAt,
        eventDateText: a.eventOccurredAt ? new Date(a.eventOccurredAt).toISOString().slice(0, 10) : '',
        eventDateConfidence: a.eventDateConfidence || 'unknown',
        countryCode: a.country?.code || queryContext.countryCode,
        state: a.incidentLocation?.state || queryContext.state,
        city: a.incidentLocation?.city || queryContext.city,
        imageUrl: a.imageUrl || '',
        citationVerified: true,
        evidenceOrigin: `news_provider:${a.provider?.id || 'stored'}`
      }));

      // If coverage is sufficient and not forced, stop without wasting AI tokens
      if (!coverage.shouldRunAIResearch && !input.forceAI) {
        updateStage(jobDoc.stages, 'openai_research', 'skipped', 'Existing news provider coverage is sufficient.');
        updateStage(jobDoc.stages, 'gemini_research', 'skipped', 'Existing news provider coverage is sufficient.');
        updateStage(jobDoc.stages, 'source_verification', 'skipped', 'Not triggered (sufficient indexed coverage).');
        updateStage(jobDoc.stages, 'article_generation', 'skipped', 'Not required.');
        updateStage(jobDoc.stages, 'image_generation', 'skipped', 'Not required.');
        updateStage(jobDoc.stages, 'editorial_publication', 'skipped', 'Existing records remain published.');
        jobDoc.status = 'COMPLETED_NO_EVIDENCE';
        jobDoc.finishedAt = new Date();
        await jobDoc.save();
        emitJobProgress(jobDoc);
        return { ok: true, skippedAI: true, coverage, job: jobDoc.toObject() };
      }

      // STAGE 2 & 3: Parallel independent web research via OpenAI Responses API & Gemini Interactions API
      jobDoc.status = 'OPENAI_RESEARCH';
      updateStage(jobDoc.stages, 'openai_research', 'running', 'Searching live web via OpenAI Responses API web_search...');
      updateStage(jobDoc.stages, 'gemini_research', 'running', 'Independently searching via Gemini Google Search grounding...');
      await jobDoc.save();
      emitJobProgress(jobDoc);

      const openaiRunner = deps.runOpenAI || runOpenAIWebResearch;
      const geminiRunner = deps.runGemini || runGeminiWebResearch;

      const [openaiRes, geminiRes] = await Promise.all([
        openaiRunner(queryContext),
        geminiRunner(queryContext)
      ]);

      jobDoc.openaiResult = {
        attempted: Boolean(openaiRes.attempted),
        ok: Boolean(openaiRes.ok),
        model: openaiRes.model || '',
        state: openaiRes.state || 'NOT_RUN',
        statusCode: openaiRes.statusCode,
        errorMessage: openaiRes.errorMessage || '',
        sourcesFound: openaiRes.sources?.length || 0,
        summary: String(openaiRes.summary || '').slice(0, 1200),
        inputTokens: openaiRes.inputTokens || 0,
        outputTokens: openaiRes.outputTokens || 0,
        durationMs: openaiRes.durationMs || 0
      };

      jobDoc.geminiResult = {
        attempted: Boolean(geminiRes.attempted),
        ok: Boolean(geminiRes.ok),
        model: geminiRes.model || '',
        apiMode: geminiRes.apiMode || '',
        state: geminiRes.state || 'NOT_RUN',
        statusCode: geminiRes.statusCode,
        errorMessage: geminiRes.errorMessage || '',
        sourcesFound: geminiRes.sources?.length || 0,
        summary: String(geminiRes.summary || '').slice(0, 1200),
        inputTokens: geminiRes.inputTokens || 0,
        outputTokens: geminiRes.outputTokens || 0,
        durationMs: geminiRes.durationMs || 0
      };

      updateStage(
        jobDoc.stages,
        'openai_research',
        openaiRes.ok ? 'completed' : (openaiRes.attempted ? 'failed' : 'skipped'),
        openaiRes.ok ? `Found ${openaiRes.sources?.length || 0} citation-verified source(s).` : (openaiRes.errorMessage || openaiRes.state)
      );
      updateStage(
        jobDoc.stages,
        'gemini_research',
        geminiRes.ok ? 'completed' : (geminiRes.attempted ? 'failed' : 'skipped'),
        geminiRes.ok ? `Found ${geminiRes.sources?.length || 0} grounded source(s).` : (geminiRes.errorMessage || geminiRes.state)
      );

      const combinedInputTokens = (openaiRes.inputTokens || 0) + (geminiRes.inputTokens || 0);
      const combinedOutputTokens = (openaiRes.outputTokens || 0) + (geminiRes.outputTokens || 0);
      jobDoc.tokenUsage = {
        inputTokens: combinedInputTokens,
        outputTokens: combinedOutputTokens,
        totalTokens: combinedInputTokens + combinedOutputTokens
      };
      jobDoc.costEstimateUsd = estimateResearchCostUsd({
        openaiInput: openaiRes.inputTokens || 0,
        openaiOutput: openaiRes.outputTokens || 0,
        geminiInput: geminiRes.inputTokens || 0,
        geminiOutput: geminiRes.outputTokens || 0
      });

      // STAGE 4: Source Verification & Independent Corroboration
      jobDoc.status = 'VERIFYING';
      updateStage(jobDoc.stages, 'source_verification', 'running', 'Evaluating source authenticity tiers, syndication overlap, dates, and contradictions...');
      await jobDoc.save();
      emitJobProgress(jobDoc);

      const rawSources = [
        ...newsProviderSources,
        ...(openaiRes.sources || []),
        ...(geminiRes.sources || [])
      ];

      const verification = evaluateEvidenceBundle({
        rawSources,
        researchFindings: [openaiRes, geminiRes].filter((r) => r.ok),
        queryContext
      });

      // Persist individual evidence records
      if (databaseReady() && verification.annotatedSources.length > 0) {
        await AIResearchEvidence.bulkWrite(
          verification.annotatedSources.map((s) => ({
            updateOne: {
              filter: { jobId, canonicalUrl: s.canonicalUrl, researchProvider: s.researchProvider },
              update: {
                $set: {
                  jobId,
                  researchProvider: s.researchProvider,
                  sourceUrl: s.sourceUrl,
                  canonicalUrl: s.canonicalUrl,
                  publisherName: s.publisherName || s.domain || 'Web Source',
                  domain: s.domain || '',
                  syndicationClusterKey: s.syndicationClusterKey || '',
                  title: String(s.title || s.domain || 'Untitled source').slice(0, 400),
                  normalizedTitle: s.normalizedTitle || '',
                  snippet: String(s.snippet || '').slice(0, 2000),
                  publishedAt: s.publishedDateText ? new Date(`${s.publishedDateText}T00:00:00Z`) : undefined,
                  publishedDateText: s.publishedDateText || '',
                  eventOccurredAt: s.eventDateText ? new Date(`${s.eventDateText}T00:00:00Z`) : undefined,
                  eventDateText: s.eventDateText || '',
                  eventDateConfidence: s.eventDateConfidence || 'unknown',
                  qualityTier: s.qualityTier,
                  tierReason: s.tierReason,
                  isOfficialDocument: Boolean(s.isOfficialDocument),
                  countryCode: s.countryCode || '',
                  state: s.state || '',
                  city: s.city || '',
                  citationVerified: Boolean(s.citationVerified),
                  evidenceOrigin: s.evidenceOrigin || ''
                }
              },
              upsert: true
            }
          })),
          { ordered: false }
        ).catch(() => {});
      }

      const verifDoc = databaseReady()
        ? await AIVerificationResult.create({
          jobId,
          verdict: verification.verdict,
          evidenceClassification: verification.evidenceClassification,
          totalRawSources: verification.totalRawSources,
          uniqueIndependentSources: verification.uniqueIndependentSources,
          syndicatedCollapsedCount: verification.syndicatedCollapsedCount,
          tierCounts: verification.tierCounts,
          independentSourceUrls: verification.independentSourceUrls,
          independentPublishers: verification.independentPublishers,
          corroborationPassed: verification.corroborationPassed,
          officialPlusIndependentPassed: verification.officialPlusIndependentPassed,
          eventDateConsensus: verification.eventDateConsensus,
          locationConsensus: verification.locationConsensus,
          establishedFacts: verification.establishedFacts,
          allegations: verification.allegations,
          unknownOrMissing: verification.unknownOrMissing,
          contradictions: verification.contradictions,
          claimTraceability: verification.claimTraceability,
          sensitivityFlags: verification.sensitivityFlags,
          riskLevel: verification.riskLevel,
          autoPublishEligible: verification.autoPublishEligible,
          autoPublishBlockedReasons: verification.autoPublishBlockedReasons,
          verifiedAt: new Date()
        })
        : null;

      jobDoc.verificationId = verifDoc?._id;
      jobDoc.evidenceCount = verification.annotatedSources.length;
      updateStage(
        jobDoc.stages,
        'source_verification',
        verification.uniqueIndependentSources > 0 ? 'completed' : (openaiRes.ok || geminiRes.ok ? 'completed' : 'failed'),
        `Verdict: ${verification.verdict} (${verification.uniqueIndependentSources} independent source(s); Tier A:${verification.tierCounts.A} B:${verification.tierCounts.B} C:${verification.tierCounts.C}).`
      );
      await jobDoc.save();
      emitJobProgress(jobDoc);

      // If NO credible sources exist, NEVER fabricate an article!
      if (verification.uniqueIndependentSources === 0) {
        const bothFailed = !openaiRes.ok && !geminiRes.ok && (openaiRes.attempted || geminiRes.attempted);
        updateStage(jobDoc.stages, 'article_generation', 'skipped', 'Zero credible cited sources available; refusing to fabricate an article.');
        updateStage(jobDoc.stages, 'image_generation', 'skipped', 'Skipped (no verified incident).');
        updateStage(jobDoc.stages, 'editorial_publication', 'skipped', 'Nothing queued for publication.');
        jobDoc.status = bothFailed ? 'PARTIAL' : 'COMPLETED_NO_EVIDENCE';
        jobDoc.errorSummary = bothFailed
          ? `OpenAI (${openaiRes.state}): ${openaiRes.errorMessage} | Gemini (${geminiRes.state}): ${geminiRes.errorMessage}`
          : '';
        jobDoc.finishedAt = new Date();
        await jobDoc.save();
        emitJobProgress(jobDoc);
        return {
          ok: !bothFailed,
          job: jobDoc.toObject(),
          verification,
          article: null
        };
      }

      // STAGE 5: Article Generation (strictly from verified evidence!)
      let generatedArticleDoc = null;
      let articleGenRes = null;
      if (generateArticle) {
        jobDoc.status = 'ARTICLE_GENERATING';
        updateStage(jobDoc.stages, 'article_generation', 'running', 'Drafting source-supported article without inventing details...');
        await jobDoc.save();
        emitJobProgress(jobDoc);

        const articleGenerator = deps.generateArticle || generateVerifiedArticle;
        articleGenRes = await articleGenerator({
          verification,
          evidenceSources: verification.annotatedSources,
          queryContext
        });

        if (!articleGenRes.ok) {
          updateStage(jobDoc.stages, 'article_generation', 'failed', articleGenRes.errorMessage || articleGenRes.state);
          updateStage(jobDoc.stages, 'image_generation', 'skipped', 'Skipped because article draft did not complete.');
          updateStage(jobDoc.stages, 'editorial_publication', 'skipped', 'Pending working AI generation credits.');
          jobDoc.status = 'PARTIAL';
          jobDoc.errorSummary = articleGenRes.errorMessage || articleGenRes.state;
          jobDoc.finishedAt = new Date();
          await jobDoc.save();
          emitJobProgress(jobDoc);
          return {
            ok: false,
            job: jobDoc.toObject(),
            verification,
            article: null,
            errorMessage: jobDoc.errorSummary
          };
        }

        const draftInputTokens = Number(articleGenRes.inputTokens || 0);
        const draftOutputTokens = Number(articleGenRes.outputTokens || 0);
        if (draftInputTokens > 0 || draftOutputTokens > 0) {
          jobDoc.tokenUsage = {
            inputTokens: (jobDoc.tokenUsage?.inputTokens || 0) + draftInputTokens,
            outputTokens: (jobDoc.tokenUsage?.outputTokens || 0) + draftOutputTokens,
            totalTokens: (jobDoc.tokenUsage?.totalTokens || 0) + draftInputTokens + draftOutputTokens
          };
          const draftProviderIsOpenAI = String(articleGenRes.generatedBy || '').startsWith('openai:');
          jobDoc.costEstimateUsd = Number((
            (jobDoc.costEstimateUsd || 0) + estimateResearchCostUsd(
              draftProviderIsOpenAI
                ? { openaiInput: draftInputTokens, openaiOutput: draftOutputTokens }
                : { geminiInput: draftInputTokens, geminiOutput: draftOutputTokens }
            )
          ).toFixed(5));
        }

        // If the generated text triggered claim-audit warnings, block auto-publish and force editor review!
        const blockedReasons = [...verification.autoPublishBlockedReasons];
        if (articleGenRes.claimAudit && !articleGenRes.claimAudit.passed) {
          blockedReasons.push(...articleGenRes.claimAudit.warnings);
        }

        // Stage 6: Image selection or labelled neutral illustration
        let visualRes = null;
        if (generateImage) {
          jobDoc.status = 'IMAGE_GENERATING';
          updateStage(jobDoc.stages, 'image_generation', 'running', 'Resolving licensed publisher image or preparing labelled neutral illustration...');
          await jobDoc.save();
          emitJobProgress(jobDoc);

          const publisherImg = verification.annotatedSources.find((s) => s.qualityTier === 'B' && s.imageUrl)?.imageUrl || '';
          const officialImg = verification.annotatedSources.find((s) => s.qualityTier === 'A' && s.imageUrl)?.imageUrl || '';
          const imageResolver = deps.resolveVisual || resolveOrGenerateArticleVisual;

          visualRes = await imageResolver({
            jobId,
            headline: articleGenRes.headline,
            category: articleGenRes.category,
            countryName: verification.locationConsensus.countryName || queryContext.countryName,
            verificationVerdict: verification.verdict,
            sensitivityFlags: verification.sensitivityFlags,
            publisherImageUrl: publisherImg,
            officialImageUrl: officialImg,
            allowAIGeneration: Boolean(budget.settings?.aiImageGenerationEnabled)
          });

          updateStage(
            jobDoc.stages,
            'image_generation',
            visualRes?.ok ? 'completed' : 'skipped',
            visualRes?.ok ? `Visual ready (${visualRes.imageOrigin}).` : (visualRes?.errorMessage || 'No visual attached.')
          );
          if (visualRes?.ok && visualRes.aiGenerated) {
            jobDoc.costEstimateUsd = Number((jobDoc.costEstimateUsd + 0.04).toFixed(5));
          }
        } else {
          updateStage(jobDoc.stages, 'image_generation', 'skipped', 'Skipped by caller.');
        }

        // Determine final editorial status (Phase 8: auto-publish ONLY when admin enabled AND low-risk AND all checks pass)
        const settings = budget.settings || await getAISettings();
        const canAutoPublish = Boolean(
          settings.autoPublishLowRisk === true
          && settings.requireHumanReview === false
          && verification.autoPublishEligible === true
          && blockedReasons.length === 0
          && verification.riskLevel === 'low'
        );

        const nextEditorialStatus = canAutoPublish ? 'PUBLISHED' : 'EDITOR_REVIEW';
        const articleIdKey = `ai-${dedupKey}`;
        const rawPubCandidate = verification.annotatedSources.find((s) => s.publishedDateText)?.publishedDateText
          || queryContext.date
          || queryContext.from
          || '';
        const pubDateIso = parseStrictIsoDate(rawPubCandidate)
          ? rawPubCandidate
          : new Date().toISOString().slice(0, 10);
        const rawEventCandidate = verification.eventDateConsensus?.dateIso || '';
        const eventDateIso = parseStrictIsoDate(rawEventCandidate) ? rawEventCandidate : '';

        const primarySource = verification.independentRepresentatives[0] || verification.annotatedSources[0];
        const slug = `${slugify(articleGenRes.headline).slice(0, 72)}-${dedupKey.slice(0, 6)}`;

        if (databaseReady()) {
          const existingArticle = await Article.findOne({ articleId: articleIdKey }).select('editorialStatus').lean();
          const finalEditorialStatus = existingArticle && ['REJECTED', 'RETRACTED'].includes(existingArticle.editorialStatus)
            ? existingArticle.editorialStatus
            : nextEditorialStatus;

          // Idempotent upsert by articleIdKey so reruns never duplicate published stories or resurrect retracted ones!
          generatedArticleDoc = await Article.findOneAndUpdate(
            { articleId: articleIdKey },
            {
              $set: {
                articleId: articleIdKey,
                title: articleGenRes.headline,
                excerpt: articleGenRes.summary.slice(0, 690),
                summary: articleGenRes.summary.slice(0, 990),
                content: articleGenRes.body,
                category: articleGenRes.category,
                country: {
                  code: verification.locationConsensus.countryCode || queryContext.countryCode,
                  name: verification.locationConsensus.countryName || queryContext.countryName
                },
                aboutCountries: verification.locationConsensus.countryCode && verification.locationConsensus.countryCode !== 'ALL'
                  ? [verification.locationConsensus.countryCode]
                  : [],
                incidentLocation: {
                  countryCode: verification.locationConsensus.countryCode || '',
                  countryName: verification.locationConsensus.countryName || '',
                  state: verification.locationConsensus.state || '',
                  city: verification.locationConsensus.city || ''
                },
                source: {
                  name: primarySource.publisherName || 'Cited Sources',
                  url: primarySource.sourceUrl,
                  country: primarySource.countryCode || ''
                },
                sourceUrls: articleGenRes.sourceUrls,
                sourcePublisherNames: articleGenRes.sourcePublisherNames,
                author: 'ORBINETRA AI Research Desk',
                imageUrl: visualRes?.ok ? visualRes.publicUrl : '',
                generatedImageUrl: visualRes?.ok && visualRes.aiGenerated ? visualRes.publicUrl : '',
                imageOrigin: visualRes?.ok ? visualRes.imageOrigin : 'none',
                imageLabel: visualRes?.ok ? (visualRes.imageLabel || '') : '',
                publishedAt: new Date(`${pubDateIso}T12:00:00Z`),
                ...(eventDateIso ? {
                  eventOccurredAt: new Date(`${eventDateIso}T12:00:00Z`),
                  eventDateConfidence: verification.eventDateConsensus.confidence === 'disputed' ? 'inferred' : verification.eventDateConsensus.confidence,
                  eventDateSource: 'ai_multi_source_verification'
                } : {
                  eventDateConfidence: 'unknown'
                }),
                verificationStatus: verification.verdict === 'VERIFIED' ? 'verified' : (verification.verdict === 'DISPUTED' ? 'disputed' : 'needs_verification'),
                editorialStatus: finalEditorialStatus,
                evidenceClassification: articleGenRes.evidenceClassification,
                generatedBy: articleGenRes.generatedBy,
                aiAssisted: true,
                aiDisclosure: articleGenRes.aiDisclosure,
                aiResearchJobId: jobId,
                verificationId: verifDoc?._id,
                provider: {
                  id: 'ai_research',
                  name: `AI Research (${articleGenRes.generatedBy})`,
                  independentlyFactChecked: verification.verdict === 'VERIFIED'
                },
                isDemo: false,
                lastVerifiedAt: new Date(),
                lastSyncedAt: new Date(),
                ...(canAutoPublish ? { publishedAtOnOrbinetra: new Date() } : {})
              },
              $setOnInsert: {
                slug,
                firstDetectedAt: new Date(),
                firstIngestedAt: new Date()
              }
            },
            { upsert: true, returnDocument: 'after' }
          );

          // Link verification & evidence to the article
          if (verifDoc) {
            verifDoc.articleId = generatedArticleDoc._id;
            await verifDoc.save();
          }
          if (!existingArticle && finalEditorialStatus === 'PUBLISHED' && process.env.NODE_ENV !== 'test') {
            notifySubscribersForNewArticles([generatedArticleDoc.toObject ? generatedArticleDoc.toObject() : generatedArticleDoc]).catch(() => {});
          }
          await AIResearchEvidence.updateMany({ jobId }, { $set: { articleId: generatedArticleDoc._id } });

          // Persist corresponding NewsEvent cluster for Events & Incidents discovery
          if (eventDateIso) {
            const eventUri = `orb-ai-evt-${dedupKey}`;
            await NewsEvent.updateOne(
              { eventUri },
              {
                $set: {
                  eventUri,
                  eventId: eventUri,
                  title: articleGenRes.headline,
                  summary: articleGenRes.summary,
                  eventDate: new Date(`${eventDateIso}T12:00:00Z`),
                  eventOccurredAt: new Date(`${eventDateIso}T12:00:00Z`),
                  eventDateConfidence: verification.eventDateConsensus.confidence === 'disputed' ? 'inferred' : verification.eventDateConsensus.confidence,
                  eventLocation: {
                    city: verification.locationConsensus.city,
                    state: verification.locationConsensus.state,
                    countryCode: verification.locationConsensus.countryCode,
                    countryName: verification.locationConsensus.countryName
                  },
                  countryCodes: verification.locationConsensus.countryCode && verification.locationConsensus.countryCode !== 'ALL'
                    ? [verification.locationConsensus.countryCode]
                    : [],
                  category: articleGenRes.category,
                  articleCount: verification.uniqueIndependentSources,
                  sources: articleGenRes.sourcePublisherNames,
                  providerId: 'ai_research',
                  verificationStatus: verification.verdict === 'VERIFIED' ? 'verified' : 'needs_verification',
                  editorialStatus: nextEditorialStatus,
                  aiResearchJobId: jobId,
                  supportingSourceUrls: articleGenRes.sourceUrls,
                  disputedClaims: verification.contradictions,
                  lastVerifiedAt: new Date(),
                  lastSyncedAt: new Date()
                },
                $addToSet: { relatedArticleIds: generatedArticleDoc._id },
                $setOnInsert: { firstDetectedAt: new Date() }
              },
              { upsert: true }
            ).catch(() => {});
          }

          // Create or update EditorialReview record
          const reviewDoc = await EditorialReview.findOneAndUpdate(
            { articleId: generatedArticleDoc._id },
            {
              $set: {
                jobId,
                status: canAutoPublish ? 'APPROVED' : 'EDITOR_REVIEW',
                riskLevel: verification.riskLevel,
                sensitivityFlags: verification.sensitivityFlags,
                autoPublishBlockedReasons: blockedReasons
              },
              $push: {
                history: {
                  action: canAutoPublish ? 'auto_published' : 'queued_for_editor_review',
                  actor: 'system',
                  notes: canAutoPublish ? 'All low-risk verification checks passed.' : blockedReasons.join(' | ').slice(0, 400),
                  at: new Date()
                }
              }
            },
            { upsert: true, returnDocument: 'after' }
          );
          jobDoc.editorialReviewId = reviewDoc._id;
          jobDoc.generatedArticleId = generatedArticleDoc._id;

          // Idempotent publication log
          const idempotencyKey = `${canAutoPublish ? 'auto_pub' : 'review'}:${articleIdKey}:${jobId}`;
          await PublicationLog.updateOne(
            { idempotencyKey },
            {
              $setOnInsert: {
                idempotencyKey,
                articleId: generatedArticleDoc._id,
                jobId,
                action: canAutoPublish ? 'AUTO_PUBLISHED' : 'QUEUED_FOR_REVIEW',
                actor: 'system',
                previousStatus: 'VERIFIED',
                nextStatus: nextEditorialStatus,
                reason: canAutoPublish ? 'Eligible low-risk story auto-published.' : (blockedReasons[0] || 'Human editorial approval required.')
              }
            },
            { upsert: true }
          ).catch(() => {});
        }

        updateStage(jobDoc.stages, 'article_generation', 'completed', `Draft generated by ${articleGenRes.generatedBy}.`);
        updateStage(
          jobDoc.stages,
          'editorial_publication',
          'completed',
          canAutoPublish ? 'Published automatically (low-risk, verified, auto-publish enabled).' : `Queued in Editor Review (${blockedReasons[0] || 'human approval default'}).`
        );
        jobDoc.status = canAutoPublish ? 'PUBLISHED' : 'EDITOR_REVIEW';
        jobDoc.finishedAt = new Date();
        await jobDoc.save();
        emitJobProgress(jobDoc);

        return {
          ok: true,
          job: jobDoc.toObject(),
          verification,
          article: generatedArticleDoc ? generatedArticleDoc.toObject() : {
            title: articleGenRes.headline,
            summary: articleGenRes.summary,
            editorialStatus: nextEditorialStatus,
            aiDisclosure: articleGenRes.aiDisclosure
          }
        };
      }

      jobDoc.status = 'COMPLETED_NO_EVIDENCE';
      jobDoc.finishedAt = new Date();
      await jobDoc.save();
      emitJobProgress(jobDoc);
      return { ok: true, job: jobDoc.toObject(), verification, article: null };
    } catch (fatal) {
      jobDoc.status = 'FAILED';
      jobDoc.errorSummary = fatal.message;
      jobDoc.finishedAt = new Date();
      await jobDoc.save().catch(() => {});
      emitJobProgress(jobDoc);
      throw fatal;
    } finally {
      activeJobsByDedup.delete(dedupKey);
    }
  })();

  activeJobsByDedup.set(dedupKey, runPromise);
  return runPromise;
}
