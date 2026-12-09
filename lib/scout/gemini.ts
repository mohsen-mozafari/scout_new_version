import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_GEMINI_MODEL,
  type GeminiModelId,
  recordGeminiRequest,
} from './gemini-connection';
import { formatCompactNumber } from './signals';
import {
  type ChannelIntel,
  type IntelVideo,
  type TranscriptResult,
  type VideoIntel,
  summarizeChannelIntelForPrompt,
} from './youtube-intel';

function youtubeThumbnailUrl(id: string, quality = 'hqdefault'): string {
  return `https://i.ytimg.com/vi/${id}/${quality}.jpg`;
}

export const AI_CACHE_PREFIX = 'scout:ai:cache:v1:';

export const STUDIO_TRANSPARENCY_NOTE =
  'شفافیت داده: آمار خصوصی YouTube Studio (مانند CTR واقعی و نمودار Retention) در API عمومی یوتیوب در دسترس نیست؛ این تحلیل بر اساس عملکرد واقعی عمومی ویدیوها (ویو، لایک، کامنت و نسبت به میانگین کانال) و مقایسه بصری تامنیل‌ها تولید شده است.';

export type CachedAnalysisKind = 'video' | 'channel';

export type CachedAnalysis = {
  cacheKey: string;
  kind: CachedAnalysisKind;
  targetId: string;
  title: string;
  subtitle: string;
  thumbnail?: string;
  model: GeminiModelId;
  createdAt: number;
  markdown: string;
  transcriptAvailable: boolean;
  transcriptNote?: string;
  thumbnailsAnalyzed: number;
  ratioToChannelAvg?: number;
  statsSummary: string;
  contextForChat: string;
  transparencyNote: string;
};

export type GeminiChatMessage = {
  role: 'user' | 'model';
  text: string;
  createdAt: number;
};

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    result += BASE64_CHARS[(triple >> 18) & 0x3f];
    result += BASE64_CHARS[(triple >> 12) & 0x3f];
    result += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 0x3f] : '=';
    result += i + 2 < bytes.length ? BASE64_CHARS[triple & 0x3f] : '=';
  }
  return result;
}

export function buildCacheKey(kind: CachedAnalysisKind, targetId: string): string {
  return `${AI_CACHE_PREFIX}${kind}:${targetId}`;
}

export async function getCachedAnalysis(
  kind: CachedAnalysisKind,
  targetId: string,
): Promise<CachedAnalysis | null> {
  try {
    const raw = await AsyncStorage.getItem(buildCacheKey(kind, targetId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAnalysis>;
    if (!parsed.cacheKey || !parsed.markdown || !parsed.title) return null;
    return parsed as CachedAnalysis;
  } catch {
    return null;
  }
}

export async function saveCachedAnalysis(entry: CachedAnalysis): Promise<void> {
  try {
    await AsyncStorage.setItem(entry.cacheKey, JSON.stringify(entry));
  } catch {
    // Do not break display if local cache storage is full.
  }
}

export async function listCachedAnalyses(): Promise<CachedAnalysis[]> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(AI_CACHE_PREFIX));
    if (!keys.length) return [];
    const entries = await AsyncStorage.multiGet(keys);
    const items: CachedAnalysis[] = [];
    for (const [, raw] of entries) {
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as CachedAnalysis;
        if (parsed.cacheKey && parsed.markdown) items.push(parsed);
      } catch {
        // Ignore malformed cache item.
      }
    }
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteCachedAnalysis(cacheKey: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(cacheKey);
  } catch {
    // Ignore storage error.
  }
}

export async function clearAllCachedAnalyses(): Promise<number> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(AI_CACHE_PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
    return keys.length;
  } catch {
    return 0;
  }
}

/**
 * Selects 5 to 10 comparison thumbnails (Outlier/top videos vs typical videos from the same channel)
 * to send in a SINGLE multimodal Gemini request — optimal for the free tier.
 */
export function selectComparisonThumbnails(
  primaryVideos: IntelVideo[],
  maxCount = 8,
): { video: IntelVideo; group: 'top' | 'baseline' }[] {
  if (!primaryVideos.length) return [];
  const sorted = [...primaryVideos].sort((a, b) => b.views - a.views);
  if (sorted.length <= maxCount) {
    const split = Math.max(1, Math.ceil(sorted.length / 2));
    return sorted.map((video, idx) => ({
      video,
      group: idx < split ? 'top' : 'baseline',
    }));
  }

  const topCount = Math.ceil(maxCount / 2);
  const baseCount = maxCount - topCount;
  const top = sorted.slice(0, topCount).map((video) => ({ video, group: 'top' as const }));
  const midStart = Math.max(topCount, Math.floor((sorted.length - baseCount) / 2));
  const baseline = sorted
    .slice(midStart, midStart + baseCount)
    .map((video) => ({ video, group: 'baseline' as const }));

  return [...top, ...baseline];
}

async function fetchThumbnailParts(
  selection: { video: IntelVideo; group: 'top' | 'baseline' }[],
  signal?: AbortSignal,
): Promise<{ parts: GeminiPart[]; count: number }> {
  const results = await Promise.all(
    selection.map(async ({ video, group }, index) => {
      const url = youtubeThumbnailUrl(video.id, 'mqdefault') ?? video.thumbnail;
      if (!url) return null;
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) return null;
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.byteLength === 0 || bytes.byteLength > 220_000) return null;
        const data = bytesToBase64(bytes);
        const tag = group === 'top' ? 'پربازدید/Outlier' : 'عملکرد معمولی';
        const caption = `تصویر ${index + 1} [${tag} | ${formatCompactNumber(video.views)} ویو | ${video.ratioToChannelAvg}x میانگین کانال]: "${video.title}"`;
        return { caption, data };
      } catch {
        return null;
      }
    }),
  );

  const parts: GeminiPart[] = [];
  let count = 0;
  for (const item of results) {
    if (!item) continue;
    count += 1;
    parts.push({ text: item.caption });
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: item.data } });
  }
  return { parts, count };
}

async function callGeminiGenerate(params: {
  apiKey: string;
  model: GeminiModelId;
  contents: { role: 'user' | 'model'; parts: GeminiPart[] }[];
  systemInstruction?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { apiKey, model, contents, systemInstruction, signal } = params;
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('کلید Google Gemini API تنظیم نشده است. از بخش تنظیمات (Library → Settings) کلید خود را وارد کنید.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': trimmedKey,
    },
    body: JSON.stringify({
      ...(systemInstruction
        ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
        : {}),
      contents,
      generationConfig: {
        temperature: 0.45,
        maxOutputTokens: 2048,
      },
    }),
  });

  const body = (await response.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('کلید Gemini API معتبر نیست یا دسترسی ندارد.');
    }
    if (response.status === 429) {
      throw new Error('سهمیه رایگان لحظه‌ای Gemini پر شده است؛ یک دقیقه دیگر تلاش کنید یا مدل Flash-Lite را انتخاب کنید.');
    }
    throw new Error(body?.error?.message || `خطا در پاسخ Gemini (کد ${response.status}).`);
  }

  await recordGeminiRequest(1);

  const text = (body?.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('\n')
    .trim();

  if (!text) {
    throw new Error('پاسخ متنی از Gemini دریافت نشد.');
  }

  return text;
}

export async function analyzeVideoWithGemini(params: {
  intel: VideoIntel;
  transcript: TranscriptResult;
  apiKey: string;
  model?: GeminiModelId;
  includeThumbnails?: boolean;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<{ analysis: CachedAnalysis; fromCache: boolean }> {
  const {
    intel,
    transcript,
    apiKey,
    model = DEFAULT_GEMINI_MODEL,
    includeThumbnails = true,
    forceRefresh = false,
    signal,
  } = params;

  if (!forceRefresh) {
    const cached = await getCachedAnalysis('video', intel.video.id);
    if (cached) return { analysis: cached, fromCache: true };
  }

  const comparisonPool = [intel.video, ...intel.siblingVideos];
  const thumbSelection = includeThumbnails ? selectComparisonThumbnails(comparisonPool, 6) : [];
  const { parts: thumbParts, count: thumbnailsAnalyzed } = includeThumbnails
    ? await fetchThumbnailParts(thumbSelection, signal)
    : { parts: [], count: 0 };

  const statsSummary = `${formatCompactNumber(intel.video.views)} ویو (${intel.video.ratioToChannelAvg}× میانگین کانال ${formatCompactNumber(intel.channel.averageRecentViews)}) • ${formatCompactNumber(intel.video.likes)} لایک • ${formatCompactNumber(intel.video.comments)} کامنت`;

  const transcriptSection = transcript.available && transcript.text
    ? `متن زیرنویس ویدیو (زبان: ${transcript.language ?? 'auto'}):\n${transcript.text}`
    : `وضعیت زیرنویس: ${transcript.reason ?? 'زیرنویس در دسترس نیست.'}`;

  const promptText = [
    'تو یک تحلیل‌گر حرفه‌ای یوتیوب علمی و فضایی هستی. تحلیل را به فارسی دقیق، شفاف و ساختاریافته بنویس.',
    STUDIO_TRANSPARENCY_NOTE,
    '',
    '### داده‌های واقعی ویدیو از YouTube Data API:',
    `- عنوان: ${intel.video.title}`,
    `- کانال: ${intel.channel.title} (${formatCompactNumber(intel.channel.subscriberCount)} مشترک)`,
    `- آمار واقعی: ${statsSummary}`,
    `- تاریخ انتشار: ${intel.video.publishedAt.slice(0, 10)} | مدت: ${intel.video.duration ?? 'نامشخص'}`,
    `- توضیحات ویدیو: ${intel.video.description || 'ندارد'}`,
    '',
    transcriptSection,
    '',
    thumbnailsAnalyzed > 0
      ? `تعداد ${thumbnailsAnalyzed} تامنیل (شامل این ویدیو و مقایسه با ویدیوهای دیگر همین کانال) پیوست شده است.`
      : 'تصویر تامنیل ارسال نشده است.',
    '',
    'خروجی را دقیقاً در این ۴ بخش بنویس:',
    '1) **عملکرد واقعی و دلیل رشد (یا افت)** نسبت به میانگین کانال',
    '2) **کالبدشکافی قلاب شروع (Hook) و ساختار داستان‌گویی** (اگر زیرنویس موجود نبود، صراحتاً بنویس زیرنویس در دسترس نبود و بر پایه عنوان و توضیحات تحلیل کن)',
    '3) **تحلیل بصری تامنیل‌ها** (الگوی رنگ، کادر، متن روی تامنیل، کنتراست، سوژه و تفاوت تامنیل‌های پربازدید با معمولی)',
    '4) **۳ ایده عملی و بومی‌سازی‌شده** برای تولید محتوای مشابه در کانال فضایی فارسی',
  ].join('\n');

  const markdown = await callGeminiGenerate({
    apiKey,
    model,
    contents: [{ role: 'user', parts: [{ text: promptText }, ...thumbParts] }],
    signal,
  });

  const analysis: CachedAnalysis = {
    cacheKey: buildCacheKey('video', intel.video.id),
    kind: 'video',
    targetId: intel.video.id,
    title: intel.video.title,
    subtitle: intel.channel.title,
    thumbnail: intel.video.thumbnail,
    model,
    createdAt: Date.now(),
    markdown,
    transcriptAvailable: transcript.available,
    transcriptNote: transcript.available
      ? `زیرنویس (${transcript.language ?? 'auto'}) استخراج و تحلیل شد.`
      : transcript.reason,
    thumbnailsAnalyzed,
    ratioToChannelAvg: intel.video.ratioToChannelAvg,
    statsSummary,
    contextForChat: `${promptText.slice(0, 3500)}\n\n### تحلیل اولیه انجام‌شده:\n${markdown.slice(0, 2500)}`,
    transparencyNote: STUDIO_TRANSPARENCY_NOTE,
  };

  await saveCachedAnalysis(analysis);
  return { analysis, fromCache: false };
}

export async function analyzeChannelWithGemini(params: {
  intel: ChannelIntel;
  apiKey: string;
  model?: GeminiModelId;
  includeThumbnails?: boolean;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<{ analysis: CachedAnalysis; fromCache: boolean }> {
  const {
    intel,
    apiKey,
    model = DEFAULT_GEMINI_MODEL,
    includeThumbnails = true,
    forceRefresh = false,
    signal,
  } = params;

  if (!forceRefresh) {
    const cached = await getCachedAnalysis('channel', intel.channelId);
    if (cached) return { analysis: cached, fromCache: true };
  }

  const thumbSelection = includeThumbnails ? selectComparisonThumbnails(intel.recentVideos, 8) : [];
  const { parts: thumbParts, count: thumbnailsAnalyzed } = includeThumbnails
    ? await fetchThumbnailParts(thumbSelection, signal)
    : { parts: [], count: 0 };

  const summaryBlock = summarizeChannelIntelForPrompt(intel);
  const statsSummary = `${formatCompactNumber(intel.subscriberCount)} مشترک • میانگین ویو اخیر ${formatCompactNumber(intel.averageRecentViews)} • ${intel.recentVideos.length} ویدیو بررسی‌شده`;

  const promptText = [
    'تو یک تحلیل‌گر ارشد استراتژی کانال یوتیوب هستی. تحلیل را به فارسی دقیق، کاربردی و بدون کلی‌گویی بنویس.',
    STUDIO_TRANSPARENCY_NOTE,
    '',
    '### داده‌های واقعی کانال از YouTube Data API:',
    summaryBlock,
    '',
    thumbnailsAnalyzed > 0
      ? `تعداد ${thumbnailsAnalyzed} تامنیل واقعی از همین کانال (مقایسه ویدیوهای پربازدید/Outlier در برابر ویدیوهای معمولی) در همین یک درخواست پیوست شده است.`
      : 'تصویر تامنیل ارسال نشده است.',
    '',
    'خروجی را دقیقاً در این ۴ بخش بنویس:',
    '1) **الگوی ویدیوهای Outlier و پربازدید کانال** (چه موضوعات و تیترهایی بالاترین نسبت ویو به میانگین کانال را گرفته‌اند؟)',
    '2) **تحلیل بصری دسته‌ای تامنیل‌ها** (مقایسه رنگ، کادر، متن روی تامنیل، کنتراست و سوژه بین ویدیوهای Outlier و ویدیوهای معمولی کانال)',
    '3) **نقاط قوت و ضعف استراتژی محتوایی کانال**',
    '4) **فرمول قابل کپی‌برداری و بومی‌سازی** برای ساخت ۵ ویدیوی پرپتانسیل در کانال فضایی فارسی',
  ].join('\n');

  const markdown = await callGeminiGenerate({
    apiKey,
    model,
    contents: [{ role: 'user', parts: [{ text: promptText }, ...thumbParts] }],
    signal,
  });

  const topRatio = intel.topVideos[0]?.ratioToChannelAvg;
  const analysis: CachedAnalysis = {
    cacheKey: buildCacheKey('channel', intel.channelId),
    kind: 'channel',
    targetId: intel.channelId,
    title: intel.title,
    subtitle: intel.handle ? `${intel.handle} • کانال یوتیوب` : 'کانال یوتیوب',
    thumbnail: intel.thumbnail ?? intel.topVideos[0]?.thumbnail,
    model,
    createdAt: Date.now(),
    markdown,
    transcriptAvailable: false,
    transcriptNote: 'در تحلیل کل کانال، تمرکز روی آمار واقعی ویدیوها و مقایسه بصری دسته‌ای تامنیل‌ها است.',
    thumbnailsAnalyzed,
    ratioToChannelAvg: topRatio,
    statsSummary,
    contextForChat: `${promptText.slice(0, 3500)}\n\n### تحلیل اولیه کانال:\n${markdown.slice(0, 2500)}`,
    transparencyNote: STUDIO_TRANSPARENCY_NOTE,
  };

  await saveCachedAnalysis(analysis);
  return { analysis, fromCache: false };
}

export async function chatWithGemini(params: {
  messages: GeminiChatMessage[];
  contextSummary?: string;
  apiKey: string;
  model?: GeminiModelId;
  signal?: AbortSignal;
}): Promise<string> {
  const { messages, contextSummary, apiKey, model = DEFAULT_GEMINI_MODEL, signal } = params;

  const systemInstruction = [
    'تو دستیار هوشمند تحلیل یوتیوب و محتوای فضایی در اپلیکیشن MOHSEN SCOUT AI هستی. همیشه دقیق، مختصر، کاربردی و به فارسی پاسخ بده.',
    STUDIO_TRANSPARENCY_NOTE,
    contextSummary ? `\nزمینه داده‌های واقعی بارگذاری‌شده:\n${contextSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const contents = messages.slice(-12).map((msg) => ({
    role: msg.role,
    parts: [{ text: msg.text }],
  }));

  return callGeminiGenerate({
    apiKey,
    model,
    contents,
    systemInstruction,
    signal,
  });
}
