import type { Story } from './feed';
import { clusterStories, computeViewVelocity } from './research-utils';
import type { Video } from './youtube';
import { youtubeWatchUrl } from './youtube-links';

export type OutlierTier = 'breakout' | 'outlier' | 'above' | 'normal';

export type OutlierSignal = {
  videoId: string;
  views: number;
  baselineViews: number;
  ratio: number;
  tier: OutlierTier;
  isOutlier: boolean;
  basis: 'channel' | 'peer';
  badgeLabel: string;
};

export type ContentGapStatus = 'untapped' | 'low-coverage' | 'saturated';

export type ContentGap = {
  id: string;
  headline: string;
  source: string;
  official: boolean;
  date: number | null;
  newsCount: number;
  youtubeMatches: number;
  maxYouTubeViews: number;
  gapScore: number;
  status: ContentGapStatus;
  keywords: string[];
  storyUrl: string;
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'over',
  'after',
  'about',
  'under',
  'between',
  'more',
  'than',
  'will',
  'could',
  'would',
  'have',
  'has',
  'had',
  'are',
  'was',
  'were',
  'been',
  'being',
  'new',
  'first',
  'says',
  'said',
  'news',
  'space',
  'video',
  'watch',
  'live',
  'today',
  'full',
  'update',
  'latest',
  'mission',
  'science',
]);

export function parseStatNumber(video: Video, label: 'views' | 'likes' | 'comments'): number {
  const entry = video.stats.find((s) => s.label === label);
  if (!entry) return 0;
  const parsed = Number(entry.count.replace(/[^\d]/g, ''));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return Math.round(value).toLocaleString();
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function channelKey(video: Video): string {
  return (video.channelId?.trim() || video.channel.trim().toLowerCase() || video.id).toLowerCase();
}

/**
 * Detects Outlier videos using per-channel average views when available (either from
 * an explicit channelAverageById map or multiple videos from the same channel), falling
 * back to the peer result-set median + recency velocity when a channel appears once.
 */
export function detectOutliers(
  videos: Video[],
  channelAverageById?: Record<string, number>,
  now = Date.now(),
): Record<string, OutlierSignal> {
  const viewList: number[] = [];
  const channelTotals = new Map<string, { sum: number; count: number }>();

  for (const video of videos) {
    const views = parseStatNumber(video, 'views');
    if (views <= 0) continue;
    viewList.push(views);
    const key = channelKey(video);
    const prev = channelTotals.get(key) ?? { sum: 0, count: 0 };
    channelTotals.set(key, { sum: prev.sum + views, count: prev.count + 1 });
  }

  const peerMedian = median(viewList);
  const signals: Record<string, OutlierSignal> = {};

  for (const video of videos) {
    const views = parseStatNumber(video, 'views');
    if (views <= 0) continue;

    const key = channelKey(video);
    const explicitAvg =
      (video.channelId && channelAverageById?.[video.channelId]) ||
      channelAverageById?.[key] ||
      0;
    const group = channelTotals.get(key);

    let baselineViews = 0;
    let basis: 'channel' | 'peer' = 'peer';

    if (explicitAvg > 0) {
      baselineViews = explicitAvg;
      basis = 'channel';
    } else if (group && group.count >= 2) {
      // Leave-one-out average when possible so a massive viral hit does not dilute its own ratio.
      const peerSum = group.sum - views;
      baselineViews = peerSum > 0 ? peerSum / (group.count - 1) : group.sum / group.count;
      basis = 'channel';
    } else if (peerMedian > 0) {
      baselineViews = peerMedian;
      basis = 'peer';
    }

    if (baselineViews <= 0) continue;

    const rawRatio = views / baselineViews;
    const velocity = computeViewVelocity(video, now);
    const recentBoost = velocity?.trending ? 1.15 : 1;
    const effectiveRatio = rawRatio * recentBoost;

    let tier: OutlierTier = 'normal';
    if (effectiveRatio >= 3.5) tier = 'breakout';
    else if (effectiveRatio >= (basis === 'channel' ? 2.0 : 2.3)) tier = 'outlier';
    else if (effectiveRatio >= 1.4) tier = 'above';

    const rounded = rawRatio >= 10 ? Math.round(rawRatio).toString() : rawRatio.toFixed(1);
    const isOutlier = tier === 'breakout' || tier === 'outlier';
    const badgeLabel =
      basis === 'channel' ? `${rounded}× میانگین کانال` : `${rounded}× میانگین نتایج`;

    signals[video.id] = {
      videoId: video.id,
      views,
      baselineViews: Math.round(baselineViews),
      ratio: Number(rawRatio.toFixed(2)),
      tier,
      isOutlier,
      basis,
      badgeLabel,
    };
  }

  return signals;
}

export function extractSignalKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(words)].slice(0, 8);
}

/**
 * Compares hot space news clusters against known YouTube videos to discover
 * high-momentum topics that have zero or weak YouTube coverage (Content Gaps).
 */
export function detectContentGaps(
  stories: Story[],
  videos: Video[],
  now = Date.now(),
): ContentGap[] {
  if (!stories.length) return [];

  const recentCutoff = now - 7 * 24 * 60 * 60 * 1000;
  const recentStories = stories.filter((s) => s.date === null || s.date >= recentCutoff);
  const pool = recentStories.length >= 5 ? recentStories.slice(0, 60) : stories.slice(0, 40);
  const clusters = clusterStories(pool).slice(0, 24);

  const indexedVideos = videos.map((v) => ({
    video: v,
    views: parseStatNumber(v, 'views'),
    tokens: new Set(extractSignalKeywords(`${v.title} ${v.description}`)),
  }));

  const gaps: ContentGap[] = [];

  for (const cluster of clusters) {
    const lead = cluster.story;
    const keywords = extractSignalKeywords(`${lead.title} ${lead.summary}`);
    if (keywords.length < 2) continue;

    let youtubeMatches = 0;
    let maxYouTubeViews = 0;

    for (const item of indexedVideos) {
      let overlap = 0;
      for (const kw of keywords) {
        if (item.tokens.has(kw)) overlap += 1;
      }
      if (overlap >= 2 || (keywords.length <= 3 && overlap >= 1 && item.tokens.size <= 6)) {
        youtubeMatches += 1;
        if (item.views > maxYouTubeViews) maxYouTubeViews = item.views;
      }
    }

    const newsCount = 1 + cluster.related.length;
    const ageHours = lead.date ? Math.max(1, (now - lead.date) / (3600 * 1000)) : 48;
    const recencyWeight = ageHours <= 24 ? 26 : ageHours <= 72 ? 16 : 8;
    const officialWeight = lead.official ? 14 : 6;
    const newsMomentum = Math.min(45, newsCount * 15) + recencyWeight + officialWeight;
    const coveragePenalty = youtubeMatches * 18 + (maxYouTubeViews >= 100_000 ? 15 : 0);
    const gapScore = Math.max(0, Math.min(100, Math.round(newsMomentum - coveragePenalty)));

    const status: ContentGapStatus =
      youtubeMatches === 0
        ? 'untapped'
        : youtubeMatches <= 2 && maxYouTubeViews < 150_000
          ? 'low-coverage'
          : 'saturated';

    gaps.push({
      id: lead.id,
      headline: lead.title,
      source: lead.source,
      official: lead.official,
      date: lead.date,
      newsCount,
      youtubeMatches,
      maxYouTubeViews,
      gapScore,
      status,
      keywords: keywords.slice(0, 5),
      storyUrl: lead.url,
    });
  }

  return gaps.sort((a, b) => b.gapScore - a.gapScore).slice(0, 12);
}

/**
 * Generates a structured, copy-ready prompt containing today's real space news,
 * detected Outlier YouTube videos, and Content Gaps for direct use in ChatGPT, Gemini, or Claude.
 */
export function buildDailySignalPrompt(params: {
  stories: Story[];
  videos: Video[];
  outliers: Record<string, OutlierSignal>;
  gaps: ContentGap[];
  now?: number;
}): string {
  const { stories, videos, outliers, gaps, now = Date.now() } = params;
  const dateStr = new Date(now).toISOString().slice(0, 10);

  const topStories = stories.slice(0, 8);
  const topOutliers = videos
    .map((video) => ({ video, signal: outliers[video.id] }))
    .filter((entry): entry is { video: Video; signal: OutlierSignal } => Boolean(entry.signal?.isOutlier))
    .sort((a, b) => b.signal.ratio - a.signal.ratio)
    .slice(0, 8);

  const topGaps = gaps.filter((g) => g.status !== 'saturated').slice(0, 6);

  const lines: string[] = [
    `تو یک استراتژیست ارشد محتوای علمی و فضایی برای یوتیوب فارسی هستی. بر اساس داده‌های واقعی امروز (${dateStr}) که توسط MOHSEN SCOUT AI جمع‌آوری شده، ۵ ایده ویدیوی پرپتانسیل با تیتر کلیک‌خور، قلاب ۳۰ ثانیه اول و ایده تامنیل پیشنهاد بده.`,
    '',
    '⚠️ نکته شفافیت: آمار خصوصی YouTube Studio (CTR واقعی و Retention) در دسترس نیست و تحلیل بر پایه داده‌های واقعی عمومی (ویو، لایک، نسبت به میانگین و پوشش خبری) است.',
    '',
    '---',
    `## ۱) شکاف‌های محتوایی (خبر داغ فضایی با پوشش کم در یوتیوب) [${topGaps.length}]`,
  ];

  if (topGaps.length === 0) {
    lines.push('- شکاف محتوایی مشخصی در داده‌های فعلی ثبت نشده است (برای دقت بیشتر ابتدا خبرها را بروزرسانی و یک جستجوی یوتیوب انجام دهید).');
  } else {
    topGaps.forEach((gap, index) => {
      const statusFa = gap.status === 'untapped' ? 'بدون ویدیو' : 'پوشش کم';
      lines.push(
        `${index + 1}. [${statusFa} | امتیاز ${gap.gapScore}/100] ${gap.headline} (${gap.source}، ${gap.newsCount} منبع خبری، ${gap.youtubeMatches} ویدیو در یوتیوب) — ${gap.storyUrl}`,
      );
    });
  }

  lines.push('', `## ۲) ویدیوهای Outlier (رشد غیرعادی نسبت به میانگین) [${topOutliers.length}]`);
  if (topOutliers.length === 0) {
    lines.push('- هنوز ویدیوی Outlier در نتایج فعلی یوتیوب شناسایی نشده است.');
  } else {
    topOutliers.forEach(({ video, signal }, index) => {
      const likes = parseStatNumber(video, 'likes');
      const comments = parseStatNumber(video, 'comments');
      const url = youtubeWatchUrl(video.id) ?? `https://www.youtube.com/watch?v=${video.id}`;
      lines.push(
        `${index + 1}. [${signal.ratio}x | ${formatCompactNumber(signal.views)} ویو در برابر میانگین ${formatCompactNumber(signal.baselineViews)}] "${video.title}" — کانال: ${video.channel} | لایک: ${formatCompactNumber(likes)} | کامنت: ${formatCompactNumber(comments)} | لینک: ${url}`,
      );
    });
  }

  lines.push('', `## ۳) خبرهای داغ فضایی روز [${topStories.length}]`);
  if (topStories.length === 0) {
    lines.push('- خبری بارگذاری نشده است.');
  } else {
    topStories.forEach((story, index) => {
      lines.push(`${index + 1}. [${story.source}] ${story.title} — ${story.url}`);
    });
  }

  lines.push(
    '',
    '---',
    'خروجی را دقیق و کاربردی به فارسی بده:',
    '1. اولویت‌بندی ۳ سوژه فوری امروز (چرا الان زمان ساختش است؟)',
    '2. برای هر سوژه: ۳ تیتر فارسی با زاویه کنجکاوی + قلاب ۱۵ ثانیه اول + ترکیب بصری تامنیل (کنتراست، سوژه، حداکثر ۳ کلمه متن)',
    '3. الگوی مشترک ویدیوهای Outlier بالا چیست و چطور آن را در کانال فضایی فارسی بومی‌سازی کنیم؟',
  );

  return lines.join('\n');
}
