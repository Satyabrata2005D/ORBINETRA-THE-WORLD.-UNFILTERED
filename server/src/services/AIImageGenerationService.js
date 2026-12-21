import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { env } from '../config/env.js';
import { databaseReady } from '../config/database.js';
import { GeneratedVisual } from '../models/GeneratedVisual.js';
import { checkImageBudget, classifyAIError, getGeminiClient, getOpenAIClient, recordAIProviderStatus } from './aiConfigService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VISUAL_STORAGE_DIR = path.resolve(__dirname, '../../storage/generated-visuals');
export const AI_IMAGE_LABEL = 'AI-generated illustration — not an actual photograph of the incident.';

const SAFE_FILENAME_RE = /^[a-z0-9_-]{8,80}\.(png|jpg|jpeg|webp)$/i;
const MAX_VISUAL_BYTES = 15 * 1024 * 1024;

function isSafeRemoteImageUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (net.isIP(host)) {
      if (host.startsWith('10.') || host.startsWith('127.') || host.startsWith('169.254.') || host.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function verifyValidImageBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_VISUAL_BYTES) return null;
  try {
    const meta = await sharp(buf, { failOn: 'error', limitInputPixels: 25_000_000 }).metadata();
    if (!['png', 'jpeg', 'webp'].includes(meta?.format)) return null;
    return meta.format === 'jpeg' ? 'jpg' : meta.format;
  } catch {
    return null;
  }
}

export function isValidVisualFilename(filename) {
  return typeof filename === 'string' && SAFE_FILENAME_RE.test(filename);
}

/**
 * Builds a strictly non-deceptive, abstract editorial illustration prompt.
 * Never requests photorealistic depictions of crimes, explosions, disasters, victims,
 * injured people, or identifiable public figures.
 */
export function buildSafeEditorialPrompt({ headline, category, countryName, sensitiveSafeMode }) {
  if (sensitiveSafeMode) {
    return [
      'Create a minimalist, calm, clearly stylized editorial vector-like illustration suitable for an international journalism publication.',
      `Topic context (DO NOT depict literally): ${category || 'Global Affairs'} — ${countryName || 'World'}.`,
      'Visual style: deep midnight navy, muted emerald green, soft slate silver, subtle geometric cartographic lines and abstract architectural shapes.',
      'STRICT PROHIBITIONS: NO photographs, NO realistic scenes, NO people, NO faces, NO public figures, NO victims, NO blood, NO fire, NO explosions, NO smoke, NO weapons, NO text/watermarks/logos, NO dramatic disaster imagery.'
    ].join(' ');
  }

  return [
    'Create a clean, clearly stylized editorial illustration (NOT a photograph) for a global news intelligence publication.',
    `Subject theme: ${String(category || 'World')} — ${String(countryName || 'Global')}. Abstract visual metaphor inspired by: ${String(headline || 'Global News Brief').slice(0, 140)}.`,
    'Color palette: deep midnight navy, emerald green, soft off-white, subtle cyan and warm amber accents.',
    'STRICT PROHIBITIONS: NO photorealism, NO fake documentary imagery, NO identifiable real individuals or public figures, NO text/words/watermarks/logos, NO violence or disaster scenes.'
  ].join(' ');
}

/**
 * Priority workflow (Phase 9):
 * 1) Original legitimate publisher article image
 * 2) Authorized Tier A official institutional image
 * 3) Neutral, clearly labelled AI-generated editorial illustration (ONLY after verification!)
 */
export async function resolveOrGenerateArticleVisual({
  articleId,
  jobId,
  headline,
  category,
  countryName,
  verificationVerdict,
  sensitivityFlags = [],
  publisherImageUrl = '',
  publisherSourceUrl = '',
  officialImageUrl = '',
  officialSourceUrl = '',
  allowAIGeneration = true
}, options = {}) {
  const visualId = `vis-${crypto.randomBytes(6).toString('hex')}`;
  const isValidHttpImage = (u) => typeof u === 'string' && /^https?:\/\//i.test(u) && !u.includes('example.com') && !u.includes('example.org');

  // Priority 1: Original publisher image
  if (isValidHttpImage(publisherImageUrl)) {
    const rec = {
      visualId,
      articleId,
      jobId,
      imageOrigin: 'publisher_original',
      aiGenerated: false,
      imageLabel: '',
      provider: 'publisher',
      publicUrl: publisherImageUrl,
      rightsMetadata: {
        licenseNote: 'Original publisher feed thumbnail referenced with publisher attribution.',
        attributionRequired: true,
        sourceUrl: publisherSourceUrl || publisherImageUrl,
        reusable: false
      },
      sensitiveSafeMode: sensitivityFlags.length > 0,
      status: 'reused_publisher'
    };
    if (databaseReady()) await GeneratedVisual.create(rec).catch(() => {});
    return { ok: true, ...rec };
  }

  // Priority 2: Official institutional image
  if (isValidHttpImage(officialImageUrl)) {
    const rec = {
      visualId,
      articleId,
      jobId,
      imageOrigin: 'official_institutional',
      aiGenerated: false,
      imageLabel: 'Official institutional imagery — verify reuse permissions.',
      provider: 'official',
      publicUrl: officialImageUrl,
      rightsMetadata: {
        licenseNote: 'Referenced from official institutional/government source.',
        attributionRequired: true,
        sourceUrl: officialSourceUrl || officialImageUrl,
        reusable: false
      },
      sensitiveSafeMode: sensitivityFlags.length > 0,
      status: 'reused_publisher'
    };
    if (databaseReady()) await GeneratedVisual.create(rec).catch(() => {});
    return { ok: true, ...rec };
  }

  // Priority 3: Only generate AI illustration AFTER verification!
  if (!allowAIGeneration) {
    return { ok: false, status: 'skipped', state: 'AI_IMAGE_DISABLED', errorMessage: 'AI visual generation skipped by request.' };
  }
  if (!['VERIFIED', 'NEEDS_VERIFICATION', 'DISPUTED'].includes(verificationVerdict)) {
    return {
      ok: false,
      status: 'skipped',
      state: 'VERIFICATION_REQUIRED',
      errorMessage: 'AI illustration may only be generated after incident verification.'
    };
  }

  if (!options.bypassBudget) {
    const budget = await checkImageBudget();
    if (!budget.allowed) {
      return { ok: false, status: 'skipped', state: 'BUDGET_OR_DISABLED', errorMessage: budget.reason };
    }
  }

  const sensitiveSafeMode = sensitivityFlags.length > 0;
  const prompt = buildSafeEditorialPrompt({ headline, category, countryName, sensitiveSafeMode });

  let imageBuffer = null;
  let mimeType = 'image/png';
  let ext = 'png';
  let usedProvider = '';
  let usedModel = '';
  const errors = [];

  const geminiClient = options.geminiClient !== undefined ? options.geminiClient : getGeminiClient();
  const openaiClient = options.openaiClient !== undefined ? options.openaiClient : getOpenAIClient();

  // Attempt Gemini Nano Banana first when available
  if (geminiClient && options.preferProvider !== 'openai') {
    const model = options.geminiImageModel || env.geminiImageModel;
    try {
      let b64 = '';
      if (typeof geminiClient.interactions?.create === 'function') {
        const inter = await geminiClient.interactions.create({
          model,
          input: prompt
        });
        b64 = inter?.output_image?.data || '';
        if (inter?.output_image?.mime_type) mimeType = inter.output_image.mime_type;
      } else if (typeof geminiClient.models?.generateImages === 'function') {
        const res = await geminiClient.models.generateImages({
          model,
          prompt,
          config: { numberOfImages: 1, aspectRatio: '16:9' }
        });
        b64 = res?.generatedImages?.[0]?.image?.imageBytes || '';
      }
      if (b64) {
        imageBuffer = Buffer.from(b64, 'base64');
        ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
        usedProvider = 'gemini';
        usedModel = model;
        await recordAIProviderStatus('gemini_image', { ok: true, requests: 1, name: 'Google Gemini Image Generation (Nano Banana)', kind: 'ai_image', docsUrl: 'https://ai.google.dev/gemini-api/docs/image-generation' });
      }
    } catch (err) {
      const classified = classifyAIError(err, 'Gemini Image Generation');
      errors.push(`Gemini: ${classified.message}`);
      await recordAIProviderStatus('gemini_image', { ok: false, state: classified.state, errorMessage: classified.message, requests: 1, name: 'Google Gemini Image Generation (Nano Banana)', kind: 'ai_image', docsUrl: 'https://ai.google.dev/gemini-api/docs/image-generation' });
    }
  }

  // Fallback to OpenAI Image API (gpt-image-2.6-flare / configured model)
  if (!imageBuffer && openaiClient) {
    const model = options.openaiImageModel || env.openaiImageModel;
    try {
      const res = await openaiClient.images.generate({
        model,
        prompt,
        size: '1024x1024',
        n: 1
      });
      const first = res?.data?.[0];
      if (first?.b64_json) {
        imageBuffer = Buffer.from(first.b64_json, 'base64');
      } else if (first?.url && isSafeRemoteImageUrl(first.url)) {
        const fetched = await fetch(first.url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
        const ct = String(fetched.headers.get('content-type') || '').toLowerCase();
        const len = Number(fetched.headers.get('content-length') || 0);
        if (fetched.ok && ct.startsWith('image/') && (!len || len <= MAX_VISUAL_BYTES)) {
          imageBuffer = Buffer.from(await fetched.arrayBuffer());
          mimeType = ct.split(';')[0];
        }
      }
      if (imageBuffer) {
        const verifiedExt = await verifyValidImageBytes(imageBuffer);
        if (!verifiedExt) {
          imageBuffer = null;
          errors.push('OpenAI: Returned payload was not a valid image.');
        } else {
          usedProvider = 'openai';
          usedModel = model;
          ext = verifiedExt;
          mimeType = verifiedExt === 'jpg' ? 'image/jpeg' : `image/${verifiedExt}`;
          await recordAIProviderStatus('openai_image', { ok: true, requests: 1, name: 'OpenAI Image Generation API', kind: 'ai_image', docsUrl: 'https://developers.openai.com/api/docs/guides/image-generation' });
        }
      }
    } catch (err) {
      const classified = classifyAIError(err, 'OpenAI Image Generation');
      errors.push(`OpenAI: ${classified.message}`);
      await recordAIProviderStatus('openai_image', { ok: false, state: classified.state, errorMessage: classified.message, requests: 1, name: 'OpenAI Image Generation API', kind: 'ai_image', docsUrl: 'https://developers.openai.com/api/docs/guides/image-generation' });
    }
  }

  if (!imageBuffer) {
    const failedRec = {
      visualId,
      articleId,
      jobId,
      imageOrigin: 'none',
      aiGenerated: false,
      imageLabel: '',
      provider: 'none',
      prompt,
      sensitiveSafeMode,
      status: 'failed',
      errorMessage: errors.join(' | ') || 'No AI image provider returned image bytes.'
    };
    if (databaseReady()) await GeneratedVisual.create(failedRec).catch(() => {});
    return {
      ok: false,
      status: 'failed',
      state: 'PROVIDER_UNAVAILABLE',
      errorMessage: failedRec.errorMessage
    };
  }

  const verifiedFormat = await verifyValidImageBytes(imageBuffer);
  if (!verifiedFormat) {
    return { ok: false, status: 'failed', state: 'INVALID_IMAGE', errorMessage: 'Generated image failed binary verification.' };
  }
  ext = verifiedFormat;

  await fs.mkdir(VISUAL_STORAGE_DIR, { recursive: true });
  const filename = `${visualId}.${ext}`;
  const storagePath = path.join(VISUAL_STORAGE_DIR, filename);
  await fs.writeFile(storagePath, imageBuffer);

  const publicUrl = `/api/ai-images/file/${filename}`;
  const rec = {
    visualId,
    articleId,
    jobId,
    imageOrigin: 'ai_generated_illustration',
    aiGenerated: true,
    imageLabel: AI_IMAGE_LABEL,
    provider: usedProvider,
    model: usedModel,
    storagePath,
    filename,
    publicUrl,
    mimeType,
    byteSize: imageBuffer.length,
    prompt,
    rightsMetadata: {
      licenseNote: 'AI-generated neutral editorial illustration created by ORBINETRA; NOT a documentary photograph.',
      attributionRequired: true,
      sourceUrl: '',
      reusable: true
    },
    sensitiveSafeMode,
    status: 'created',
    generatedAt: new Date()
  };

  if (databaseReady()) await GeneratedVisual.create(rec).catch(() => {});
  return { ok: true, ...rec };
}
