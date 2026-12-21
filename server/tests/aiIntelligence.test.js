import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { Article } from '../src/models/Article.js';
import { NewsEvent } from '../src/models/NewsEvent.js';
import { User } from '../src/models/User.js';
import { AIResearchJob } from '../src/models/AIResearchJob.js';
import { AIResearchEvidence } from '../src/models/AIResearchEvidence.js';
import { AIVerificationResult } from '../src/models/AIVerificationResult.js';
import { EditorialReview } from '../src/models/EditorialReview.js';
import { PublicationLog } from '../src/models/PublicationLog.js';
import { GeneratedVisual } from '../src/models/GeneratedVisual.js';
import { AISettings } from '../src/models/AISettings.js';
import { createToken } from '../src/utils/jwt.js';
import { extractOpenAICitations, runOpenAIWebResearch } from '../src/services/OpenAIWebResearchService.js';
import { extractGeminiCitations, runGeminiWebResearch } from '../src/services/GeminiWebResearchService.js';
import { classifySourceTier, evaluateEvidenceBundle } from '../src/services/NewsFactVerificationService.js';
import { AI_ARTICLE_DISCLOSURE, auditGeneratedClaims, generateVerifiedArticle } from '../src/services/AIArticleGenerationService.js';
import { AI_IMAGE_LABEL, buildSafeEditorialPrompt, isValidVisualFilename, resolveOrGenerateArticleVisual, VISUAL_STORAGE_DIR } from '../src/services/AIImageGenerationService.js';
import { executeAIResearchPipeline } from '../src/services/AIResearchOrchestrator.js';
import { updateAISettings } from '../src/services/aiConfigService.js';

let server;
let baseUrl;
let dbConnected = false;
let savedSettings = null;

test.before(async () => {
  dbConnected = await connectDatabase();
  if (dbConnected) {
    savedSettings = await AISettings.findOne({ key: 'global_ai_controls' }).lean();
  }
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (dbConnected) {
    if (savedSettings) {
      const { _id, ...rest } = savedSettings;
      await AISettings.updateOne({ key: 'global_ai_controls' }, { $set: rest }, { upsert: true });
    } else {
      await AISettings.deleteOne({ key: 'global_ai_controls' });
    }
    await mongoose.disconnect();
  }
});

// Tiny valid 1x1 PNG buffer for mocked image generation tests
const MOCK_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('MOCKED OpenAI citation extraction strips ungrounded URLs and preserves real url_citation annotations', async () => {
  const mockResponse = {
    output_text: JSON.stringify({
      summary: 'Test summary grounded in official record.',
      sources: [
        { url: 'https://sci.gov.in/order/123?utm_source=x', title: 'Supreme Court Order', publisherName: 'Supreme Court of India', publishedDate: '2024-08-20', eventDate: '2024-08-09', eventDateConfidence: 'confirmed', isOfficialDocument: true },
        { url: 'https://fake-hallucinated-url.example/story', title: 'Invented Source', publisherName: 'Fabricator' }
      ],
      establishedFacts: ['Fact grounded in official filing.']
    }),
    output: [
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            annotations: [
              { type: 'url_citation', url: 'https://sci.gov.in/order/123?utm_source=x', title: 'Supreme Court Order' }
            ]
          }
        ]
      }
    ],
    usage: { input_tokens: 120, output_tokens: 80 }
  };

  const citations = extractOpenAICitations(mockResponse);
  assert.equal(citations.length, 1);
  assert.equal(citations[0].canonicalUrl, 'https://sci.gov.in/order/123');

  const res = await runOpenAIWebResearch(
    { countryCode: 'IN', countryName: 'India', city: 'Kolkata', date: '2024-08-09', dateMode: 'event' },
    { client: { responses: { create: async () => mockResponse } }, model: 'mock-openai' }
  );
  assert.equal(res.ok, true);
  assert.equal(res.sources.length, 1);
  assert.equal(res.sources[0].canonicalUrl, 'https://sci.gov.in/order/123');
  assert.ok(!res.sources.some((s) => s.sourceUrl.includes('fake-hallucinated-url')));
});

test('MOCKED Gemini citation extraction supports both Interactions API and generateContent groundingMetadata', async () => {
  const interResult = {
    output_text: JSON.stringify({
      summary: 'Grounded summary.',
      sources: [{ url: 'https://www.thehindu.com/news/national/example', title: 'The Hindu Report', publisherName: 'The Hindu', eventDate: '2024-08-09', eventDateConfidence: 'confirmed' }]
    }),
    outputs: [
      {
        type: 'google_search_result',
        result: [{ url: 'https://www.thehindu.com/news/national/example', title: 'The Hindu Report', snippet: 'Verified snippet.' }]
      }
    ],
    usage: { input_tokens: 100, output_tokens: 60 }
  };

  const interCites = extractGeminiCitations(interResult, 'interactions');
  assert.equal(interCites.length, 1);

  const gcResult = {
    candidates: [{
      groundingMetadata: {
        groundingChunks: [{ web: { uri: 'https://nhrc.nic.in/press-release/2024', title: 'NHRC Statement' } }]
      }
    }]
  };
  const gcCites = extractGeminiCitations(gcResult, 'generateContent');
  assert.equal(gcCites.length, 1);
  assert.equal(gcCites[0].domain, 'nhrc.nic.in');

  const res = await runGeminiWebResearch(
    { countryCode: 'IN', countryName: 'India', date: '2024-08-09', dateMode: 'event' },
    { client: { interactions: { create: async () => interResult } }, model: 'mock-gemini' }
  );
  assert.equal(res.ok, true);
  assert.equal(res.apiMode, 'interactions');
  assert.equal(res.sources.length, 1);
});

test('NewsFactVerificationService enforces Tier A/B/C/REJECTED, collapses syndicated copies, and flags contradictions & sensitivity', () => {
  assert.equal(classifySourceTier({ sourceUrl: 'https://nhrc.nic.in/report' }).tier, 'A');
  assert.equal(classifySourceTier({ sourceUrl: 'https://www.reuters.com/world/item' }).tier, 'B');
  assert.equal(classifySourceTier({ sourceUrl: 'https://x.com/anonymous/status/1' }).tier, 'REJECTED');
  assert.equal(classifySourceTier({ sourceUrl: 'https://regional-bulletin.example.in/news' }).tier, 'C');

  // Same syndicated URL returned by BOTH OpenAI and Gemini MUST count as only 1 independent source!
  const syndicatedOnly = evaluateEvidenceBundle({
    rawSources: [
      { researchProvider: 'openai', sourceUrl: 'https://www.thehindu.com/story-1?utm_source=a', title: 'Rail service expansion begins', publisherName: 'The Hindu', publishedDateText: '2026-11-10', eventDateText: '2026-11-10', eventDateConfidence: 'confirmed' },
      { researchProvider: 'gemini', sourceUrl: 'https://www.thehindu.com/story-1?utm_source=b', title: 'Rail service expansion begins', publisherName: 'The Hindu', publishedDateText: '2026-11-10', eventDateText: '2026-11-10', eventDateConfidence: 'confirmed' }
    ],
    queryContext: { countryCode: 'IN', countryName: 'India' }
  });
  assert.equal(syndicatedOnly.uniqueIndependentSources, 1);
  assert.equal(syndicatedOnly.syndicatedCollapsedCount, 1);
  assert.equal(syndicatedOnly.corroborationPassed, false);
  assert.equal(syndicatedOnly.verdict, 'NEEDS_VERIFICATION');

  // Contradicting event dates MUST be preserved & route to DISPUTED
  const disputed = evaluateEvidenceBundle({
    rawSources: [
      { researchProvider: 'openai', sourceUrl: 'https://www.reuters.com/a', title: 'Power outage restores downtown grid', publisherName: 'Reuters', eventDateText: '2026-11-08', eventDateConfidence: 'confirmed' },
      { researchProvider: 'gemini', sourceUrl: 'https://apnews.com/b', title: 'Substation repair finishes citywide', publisherName: 'AP News', eventDateText: '2026-11-09', eventDateConfidence: 'confirmed' }
    ],
    queryContext: { countryCode: 'US', countryName: 'United States' }
  });
  assert.equal(disputed.verdict, 'DISPUTED');
  assert.equal(disputed.eventDateConsensus.confidence, 'disputed');
  assert.ok(disputed.contradictions.length >= 1);
  assert.equal(disputed.autoPublishEligible, false);

  // REGRESSION CASE 1 (LOGIC): RG Kar Medical College, Kolkata, 9 Aug 2024 -> ALWAYS sensitive + blocked from auto-publish
  const rgKar = evaluateEvidenceBundle({
    rawSources: [
      { researchProvider: 'openai', sourceUrl: 'https://nhrc.nic.in/rg-kar-2024', title: 'NHRC notice on RG Kar Medical College Kolkata incident', publisherName: 'NHRC India', snippet: 'Cognizance of alleged sexual assault and death on 9 August 2024 at RG Kar Medical College Kolkata.', publishedDateText: '2024-08-12', eventDateText: '2024-08-09', eventDateConfidence: 'confirmed', isOfficialDocument: true },
      { researchProvider: 'gemini', sourceUrl: 'https://www.thehindu.com/rg-kar-case', title: 'Kolkata hospital incident triggers judicial probe', publisherName: 'The Hindu', snippet: 'Ongoing investigation into 9 August 2024 incident in Kolkata, West Bengal.', publishedDateText: '2024-08-10', eventDateText: '2024-08-09', eventDateConfidence: 'confirmed' }
    ],
    queryContext: { countryCode: 'IN', countryName: 'India', state: 'West Bengal', city: 'Kolkata', date: '2024-08-09', dateMode: 'event', keywords: 'RG Kar Medical College' }
  });
  assert.equal(rgKar.verdict, 'VERIFIED');
  assert.equal(rgKar.officialPlusIndependentPassed, true);
  assert.equal(rgKar.eventDateConsensus.dateIso, '2024-08-09');
  assert.equal(rgKar.riskLevel, 'sensitive');
  assert.equal(rgKar.autoPublishEligible, false);
  assert.ok(rgKar.sensitivityFlags.includes('sexual_assault'));

  // REGRESSION CASE 2 (LOGIC): Chinakuri No. 3 Colliery explosion, Kulti/Asansol, 13 Dec 2026 -> ALWAYS sensitive + human review
  const chinakuri = evaluateEvidenceBundle({
    rawSources: [
      { researchProvider: 'openai', sourceUrl: 'https://www.coalindia.in/disclosure/chinakuri-3', title: 'Regulatory filing regarding Chinakuri No. 3 Colliery explosion', publisherName: 'Coal India', snippet: 'Disclosure regarding 13 December 2026 colliery explosion incident near Kulti, Asansol, West Bengal.', publishedDateText: '2026-12-14', eventDateText: '2026-12-13', eventDateConfidence: 'confirmed', isOfficialDocument: true },
      { researchProvider: 'gemini', sourceUrl: 'https://www.telegraphindia.com/chinakuri-incident', title: 'Explosion reported at Chinakuri mine near Asansol', publisherName: 'The Telegraph India', snippet: 'Incident occurred on 13 December 2026 in Kulti region.', publishedDateText: '2026-12-13', eventDateText: '2026-12-13', eventDateConfidence: 'confirmed' }
    ],
    queryContext: { countryCode: 'IN', countryName: 'India', state: 'West Bengal', city: 'Kulti', date: '2026-12-13', dateMode: 'event', keywords: 'Chinakuri No. 3 Colliery' }
  });
  assert.equal(chinakuri.verdict, 'VERIFIED');
  assert.equal(chinakuri.eventDateConsensus.dateIso, '2026-12-13');
  assert.equal(chinakuri.riskLevel, 'sensitive');
  assert.equal(chinakuri.autoPublishEligible, false);
  assert.ok(chinakuri.sensitivityFlags.includes('disaster_major_accident'));
});

test('MOCKED AIArticleGenerationService enforces verification gate, disclosure label, and ungrounded-quote claim audit', async () => {
  // Refuses unverified input
  const blocked = await generateVerifiedArticle({
    verification: { verdict: 'UNVERIFIED' },
    evidenceSources: [],
    queryContext: {}
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.state, 'VERIFICATION_REQUIRED');

  const audit = auditGeneratedClaims({
    generatedText: 'Official said "completely fabricated direct quotation from nowhere" and reported 427 casualties.',
    evidenceSources: [{ title: 'Civic bridge opening', snippet: 'Local officials inaugurated a new footbridge on Tuesday.' }]
  });
  assert.equal(audit.passed, false);
  assert.ok(audit.warnings.length >= 2);

  const drafted = await generateVerifiedArticle(
    {
      verification: { verdict: 'VERIFIED', evidenceClassification: 'VERIFIED_FACT', contradictions: [], unknownOrMissing: [] },
      evidenceSources: [
        { qualityTier: 'A', publisherName: 'City Transit Authority', sourceUrl: 'https://transit.gov/opening', title: 'New solar metro station opens', snippet: 'The station opened with solar canopy panels.' },
        { qualityTier: 'B', publisherName: 'Reuters', sourceUrl: 'https://reuters.com/solar-metro', title: 'City inaugurates solar metro station', snippet: 'Commuters began using the solar-powered metro station.' }
      ],
      queryContext: { countryName: 'India', category: 'Environment' }
    },
    {
      geminiClient: {
        interactions: {
          create: async () => ({
            output_text: JSON.stringify({
              headline: 'Solar-powered metro station opens for commuters',
              summary: 'Transit officials inaugurated a solar-powered metro station citing municipal announcements and wire reports.',
              body: 'A new metro station equipped with solar canopy panels has opened to commuters according to the City Transit Authority and Reuters.',
              background: '',
              category: 'Environment',
              sourceReferences: ['https://transit.gov/opening', 'https://reuters.com/solar-metro']
            }),
            usage: { input_tokens: 90, output_tokens: 110 }
          })
        }
      },
      openaiClient: null,
      geminiModel: 'mock-gemini'
    }
  );
  assert.equal(drafted.ok, true);
  assert.equal(drafted.aiAssisted, true);
  assert.equal(drafted.aiDisclosure, AI_ARTICLE_DISCLOSURE);
  assert.ok(drafted.body.includes(AI_ARTICLE_DISCLOSURE));
  assert.equal(drafted.claimAudit.passed, true);
});

test('MOCKED AIImageGenerationService enforces priority workflow, safe sensitive prompts, filename validation, and AI label', async () => {
  assert.equal(isValidVisualFilename('../secret.env'), false);
  assert.equal(isValidVisualFilename('vis-abcdef123456.png'), true);

  const safePrompt = buildSafeEditorialPrompt({ headline: 'Colliery explosion incident', category: 'Incidents', countryName: 'India', sensitiveSafeMode: true });
  assert.ok(safePrompt.includes('NO photographs'));
  assert.ok(safePrompt.includes('NO explosions'));

  // Refuses AI generation before verification
  const refused = await resolveOrGenerateArticleVisual({
    headline: 'Unverified claim',
    verificationVerdict: 'UNVERIFIED',
    allowAIGeneration: true
  }, { bypassBudget: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.state, 'VERIFICATION_REQUIRED');

  // Priority 1 reuses legitimate publisher image without invoking AI
  const reused = await resolveOrGenerateArticleVisual({
    headline: 'Public library expansion',
    verificationVerdict: 'VERIFIED',
    publisherImageUrl: 'https://cdn.thehindu.com/photo/library.jpg',
    publisherSourceUrl: 'https://thehindu.com/story',
    allowAIGeneration: true
  }, { bypassBudget: true });
  assert.equal(reused.ok, true);
  assert.equal(reused.imageOrigin, 'publisher_original');
  assert.equal(reused.aiGenerated, false);

  // Priority 3 creates labelled illustration via mocked Gemini
  const generated = await resolveOrGenerateArticleVisual(
    {
      headline: 'Regional solar grid milestone',
      category: 'Environment',
      countryName: 'India',
      verificationVerdict: 'VERIFIED',
      sensitivityFlags: ['disaster_major_accident'],
      allowAIGeneration: true
    },
    {
      bypassBudget: true,
      geminiClient: {
        interactions: {
          create: async () => ({
            output_image: { data: MOCK_PNG_B64, mime_type: 'image/png' }
          })
        }
      },
      openaiClient: null,
      geminiImageModel: 'mock-nano-banana'
    }
  );
  try {
    assert.equal(generated.ok, true);
    assert.equal(generated.imageOrigin, 'ai_generated_illustration');
    assert.equal(generated.aiGenerated, true);
    assert.equal(generated.imageLabel, AI_IMAGE_LABEL);
    assert.equal(generated.sensitiveSafeMode, true);
    assert.ok(generated.publicUrl.startsWith('/api/ai-images/file/'));
  } finally {
    if (generated.filename) {
      await fs.unlink(path.join(VISUAL_STORAGE_DIR, generated.filename)).catch(() => {});
    }
    if (dbConnected) {
      await GeneratedVisual.deleteMany({ visualId: { $in: [reused.visualId, generated.visualId].filter(Boolean) } });
    }
  }
});

test('MOCKED End-to-End Orchestrator: zero-source refusal, low-risk auto-publish toggle, high-risk review gate, RBAC & public visibility', async (t) => {
  if (!dbConnected) return t.skip('MongoDB required for end-to-end orchestrator verification');

  const ts = Date.now();
  const cleanupArticleIds = [];
  const cleanupJobIds = [];

  try {
    // 1. Missing sources -> refuses to fabricate article
    const emptyRun = await executeAIResearchPipeline(
      { countryCode: 'IN', date: '2024-05-01', keywords: `NonexistentTestIncident${ts}`, forceAI: true },
      {
        bypassBudget: true,
        skipCache: true,
        skipNewsProviderSearch: true,
        runOpenAI: async () => ({ attempted: true, ok: true, state: 'SUCCESS_NO_RESULTS', sources: [], model: 'mock' }),
        runGemini: async () => ({ attempted: true, ok: true, state: 'SUCCESS_NO_RESULTS', sources: [], model: 'mock' })
      }
    );
    cleanupJobIds.push(emptyRun.job.jobId);
    assert.equal(emptyRun.job.status, 'COMPLETED_NO_EVIDENCE');
    assert.equal(emptyRun.article, null);

    // 2. Low-risk verified story with autoPublishLowRisk=false (default) -> EDITOR_REVIEW & HIDDEN from public feed
    await updateAISettings({ aiResearchEnabled: true, autoPublishLowRisk: false, requireHumanReview: true }, 'test');
    const reviewRun = await executeAIResearchPipeline(
      { countryCode: 'IN', date: '2026-11-20', category: 'Culture', keywords: `BotanicalExhibition${ts}`, forceAI: true },
      {
        bypassBudget: false,
        skipCache: true,
        skipNewsProviderSearch: true,
        runOpenAI: async () => ({
          attempted: true, ok: true, model: 'mock-openai', state: 'SUCCESS_WITH_RESULTS',
          sources: [{ researchProvider: 'openai', sourceUrl: `https://pib.gov.in/exhibit-${ts}`, canonicalUrl: `https://pib.gov.in/exhibit-${ts}`, publisherName: 'PIB India', title: 'National botanical exhibition opens', snippet: 'Exhibition inaugurated.', publishedDateText: '2026-11-20', eventDateText: '2026-11-20', eventDateConfidence: 'confirmed', isOfficialDocument: true }]
        }),
        runGemini: async () => ({
          attempted: true, ok: true, model: 'mock-gemini', state: 'SUCCESS_WITH_RESULTS',
          sources: [{ researchProvider: 'gemini', sourceUrl: `https://www.thehindu.com/exhibit-${ts}`, canonicalUrl: `https://www.thehindu.com/exhibit-${ts}`, publisherName: 'The Hindu', title: 'Botanical exhibition welcomes visitors', snippet: 'Visitors attended opening day.', publishedDateText: '2026-11-20', eventDateText: '2026-11-20', eventDateConfidence: 'confirmed' }]
        }),
        generateArticle: async () => ({
          ok: true, generatedBy: 'mock:dual', headline: `Botanical exhibition opens ${ts}`, summary: 'Neutral summary from two verified sources.',
          body: `Verified report.\n\n${AI_ARTICLE_DISCLOSURE}`, category: 'Culture',
          sourceUrls: [`https://pib.gov.in/exhibit-${ts}`, `https://www.thehindu.com/exhibit-${ts}`],
          sourcePublisherNames: ['PIB India', 'The Hindu'], aiAssisted: true, aiDisclosure: AI_ARTICLE_DISCLOSURE,
          evidenceClassification: 'AI_GENERATED_SUMMARY', claimAudit: { passed: true, warnings: [] }
        }),
        resolveVisual: async () => ({ ok: false, status: 'skipped', errorMessage: 'mock skip' })
      }
    );
    cleanupJobIds.push(reviewRun.job.jobId);
    assert.equal(reviewRun.job.status, 'EDITOR_REVIEW');
    assert.equal(reviewRun.article.editorialStatus, 'EDITOR_REVIEW');
    cleanupArticleIds.push(reviewRun.article._id);

    // Must NOT appear in public article detail endpoint while in EDITOR_REVIEW
    const hiddenRes = await fetch(`${baseUrl}/api/articles/${reviewRun.article.slug}`);
    assert.equal(hiddenRes.status, 404);

    // 3. Low-risk verified story with autoPublishLowRisk=true & requireHumanReview=false -> AUTO PUBLISHED
    await updateAISettings({ aiResearchEnabled: true, autoPublishLowRisk: true, requireHumanReview: false }, 'test');
    const autoRun = await executeAIResearchPipeline(
      { countryCode: 'IN', date: '2026-11-21', category: 'Culture', keywords: `LibraryFestival${ts}`, forceAI: true },
      {
        bypassBudget: false,
        skipCache: true,
        skipNewsProviderSearch: true,
        runOpenAI: async () => ({
          attempted: true, ok: true, model: 'mock-openai', state: 'SUCCESS_WITH_RESULTS',
          sources: [{ researchProvider: 'openai', sourceUrl: `https://pib.gov.in/lib-${ts}`, canonicalUrl: `https://pib.gov.in/lib-${ts}`, publisherName: 'PIB India', title: 'City library festival opens', snippet: 'Reading festival inaugurated.', publishedDateText: '2026-11-21', eventDateText: '2026-11-21', eventDateConfidence: 'confirmed', isOfficialDocument: true }]
        }),
        runGemini: async () => ({
          attempted: true, ok: true, model: 'mock-gemini', state: 'SUCCESS_WITH_RESULTS',
          sources: [{ researchProvider: 'gemini', sourceUrl: `https://www.thehindu.com/lib-${ts}`, canonicalUrl: `https://www.thehindu.com/lib-${ts}`, publisherName: 'The Hindu', title: 'Annual library fair draws readers', snippet: 'Public reading events began.', publishedDateText: '2026-11-21', eventDateText: '2026-11-21', eventDateConfidence: 'confirmed' }]
        }),
        generateArticle: async () => ({
          ok: true, generatedBy: 'mock:dual', headline: `Annual library festival opens ${ts}`, summary: 'Neutral summary.',
          body: `Festival report.\n\n${AI_ARTICLE_DISCLOSURE}`, category: 'Culture',
          sourceUrls: [`https://pib.gov.in/lib-${ts}`, `https://www.thehindu.com/lib-${ts}`],
          sourcePublisherNames: ['PIB India', 'The Hindu'], aiAssisted: true, aiDisclosure: AI_ARTICLE_DISCLOSURE,
          evidenceClassification: 'AI_GENERATED_SUMMARY', claimAudit: { passed: true, warnings: [] }
        }),
        resolveVisual: async () => ({ ok: false, status: 'skipped', errorMessage: 'mock skip' })
      }
    );
    cleanupJobIds.push(autoRun.job.jobId);
    assert.equal(autoRun.job.status, 'PUBLISHED');
    assert.equal(autoRun.article.editorialStatus, 'PUBLISHED');
    cleanupArticleIds.push(autoRun.article._id);

    // Appears publicly now!
    const pubRes = await fetch(`${baseUrl}/api/articles/${autoRun.article.slug}`);
    assert.equal(pubRes.status, 200);

    // 4. Kill-switch blocks research immediately
    await updateAISettings({ aiResearchEnabled: false }, 'test');
    const blockedRun = await executeAIResearchPipeline(
      { countryCode: 'IN', date: '2026-11-22', keywords: `BlockedKillSwitch${ts}`, forceAI: true },
      { bypassBudget: false, skipCache: true, skipNewsProviderSearch: true }
    );
    cleanupJobIds.push(blockedRun.job.jobId);
    assert.equal(blockedRun.blocked, true);
    assert.equal(blockedRun.job.status, 'BLOCKED');

    // 5. RBAC checks on AI & Editorial API endpoints
    const unauthStart = await fetch(`${baseUrl}/api/ai-research/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(unauthStart.status, 401);
    const unauthQueue = await fetch(`${baseUrl}/api/editorial/queue`);
    assert.equal(unauthQueue.status, 401);
    const publicStatus = await fetch(`${baseUrl}/api/ai/providers/status`);
    assert.equal(publicStatus.status, 200);

    const reader = await User.create({ name: 'AI Reader', email: `ai-reader-${ts}@example.com`, password: 'Password123!', role: 'reader', emailVerifiedAt: new Date() });
    const editor = await User.create({ name: 'AI Editor', email: `ai-editor-${ts}@example.com`, password: 'Password123!', role: 'editor', emailVerifiedAt: new Date() });
    try {
      const readerCookie = `session=${createToken(reader._id)}`;
      const editorCookie = `session=${createToken(editor._id)}`;

      assert.equal((await fetch(`${baseUrl}/api/editorial/pending`, { headers: { Cookie: readerCookie } })).status, 403);
      assert.equal((await fetch(`${baseUrl}/api/ai/settings`, { method: 'PATCH', headers: { Cookie: editorCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ autoPublishLowRisk: true }) })).status, 403);

      // Editor approves reviewRun article -> becomes publicly visible!
      const approveRes = await fetch(`${baseUrl}/api/ai-articles/${reviewRun.article._id}/approve`, {
        method: 'POST',
        headers: { Cookie: editorCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Verified sources checked.' })
      });
      assert.equal(approveRes.status, 200);
      assert.equal((await fetch(`${baseUrl}/api/articles/${reviewRun.article.slug}`)).status, 200);
    } finally {
      await User.deleteMany({ _id: { $in: [reader._id, editor._id] } });
    }
  } finally {
    await Article.deleteMany({ _id: { $in: cleanupArticleIds } });
    await AIResearchJob.deleteMany({ jobId: { $in: cleanupJobIds } });
    await AIResearchEvidence.deleteMany({ jobId: { $in: cleanupJobIds } });
    await AIVerificationResult.deleteMany({ jobId: { $in: cleanupJobIds } });
    await EditorialReview.deleteMany({ jobId: { $in: cleanupJobIds } });
    await PublicationLog.deleteMany({ jobId: { $in: cleanupJobIds } });
    await NewsEvent.deleteMany({ aiResearchJobId: { $in: cleanupJobIds } });
  }
});
