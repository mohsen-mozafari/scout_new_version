import { decodeHTML } from 'entities';
import { httpUrl } from './feed';
import { HttpError, request } from './network';
import { formatCompactNumber } from './signals';
import { formatDuration } from './youtube';
import { youtubeWatchUrl } from './youtube-links';

async function fetchText(
  url: string,
  options: { signal?: AbortSignal; timeout?: number } = {},
): Promise<string> {
  return request(
    url,
    async (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.text();
    },
    { signal: options.signal },
    options.timeout ?? 12000,
  );
}

function youtubeThumbnailUrl(id: string, quality = 'hqdefault'): string {
  return `https://i.ytimg.com/vi/${id}/${quality}.jpg`;
}

const API = 'https://www.googleapis.com/youtube/v3';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{20,24}$/;

export type ParsedYouTubeTarget =
  | { kind: 'video'; videoId: string; raw: string }
  | { kind: 'channel'; channelId?: string; handle?: string; raw: string };

export type IntelVideo = {
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  thumbnail: string;
  duration?: string;
  views: number;
  likes: number;
  comments: number;
  hasCaptions: boolean;
  ratioToChannelAvg: number;
  isOutlier: boolean;
  url: string;
};

export type ChannelIntel = {
  channelId: string;
  title: string;
  handle?: string;
  description: string;
  thumbnail?: string;
  subscriberCount: number;
  videoCount: number;
  viewCount: number;
  averageRecentViews: number;
  recentVideos: IntelVideo[];
  topVideos: IntelVideo[];
  fetchedAt: number;
};

export type VideoIntel = {
  video: IntelVideo;
  channel: {
    channelId: string;
    title: string;
    handle?: string;
    subscriberCount: number;
    averageRecentViews: number;
  };
  siblingVideos: IntelVideo[];
  fetchedAt: number;
};

export type TranscriptResult = {
  available: boolean;
  language?: string;
  text?: string;
  reason?: string;
};

/**
 * Parses a YouTube video link/ID, channel link/ID, or @handle into a typed target.
 */
export function parseYouTubeTarget(input: string): ParsedYouTubeTarget | null {
  const raw = input.trim();
  if (!raw) return null;

  if (VIDEO_ID_RE.test(raw)) {
    return { kind: 'video', videoId: raw, raw };
  }

  if (CHANNEL_ID_RE.test(raw)) {
    return { kind: 'channel', channelId: raw, raw };
  }

  if (raw.startsWith('@') && raw.length >= 2 && !/\s/.test(raw)) {
    return { kind: 'channel', handle: raw.slice(1), raw };
  }

  let url: URL;
  try {
    url = new URL(raw.includes('://') ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isYoutubeHost =
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be' ||
    host === 'music.youtube.com';
  if (!isYoutubeHost) return null;

  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = segments[0];
    return id && VIDEO_ID_RE.test(id) ? { kind: 'video', videoId: id, raw } : null;
  }

  const vParam = url.searchParams.get('v');
  if (vParam && VIDEO_ID_RE.test(vParam)) {
    return { kind: 'video', videoId: vParam, raw };
  }

  if (
    (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed') &&
    segments[1] &&
    VIDEO_ID_RE.test(segments[1])
  ) {
    return { kind: 'video', videoId: segments[1], raw };
  }

  if (segments[0] === 'channel' && segments[1] && CHANNEL_ID_RE.test(segments[1])) {
    return { kind: 'channel', channelId: segments[1], raw };
  }

  if (segments[0]?.startsWith('@') && segments[0].length >= 2) {
    return { kind: 'channel', handle: decodeURIComponent(segments[0].slice(1)), raw };
  }

  return null;
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string; errors?: { reason?: string }[] } })
    | null;

  if (!res.ok || !body) {
    const reason = body?.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      throw new Error('سهمیه روزانه کلید YouTube Data API تمام شده است.');
    }
    if (reason === 'keyInvalid' || res.status === 400 || res.status === 403) {
      throw new Error('کلید YouTube Data API نامعتبر است یا دسترسی ندارد.');
    }
    throw new Error(body?.error?.message || `خطا در دریافت داده از یوتیوب (کد ${res.status}).`);
  }

  return body;
}

type ChannelApiItem = {
  id?: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
  };
  statistics?: {
    subscriberCount?: string;
    videoCount?: string;
    viewCount?: string;
  };
  contentDetails?: {
    relatedPlaylists?: { uploads?: string };
  };
};

type VideoApiItem = {
  id?: string;
  snippet?: {
    title?: string;
    description?: string;
    channelId?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
  contentDetails?: {
    duration?: string;
    caption?: string;
  };
};

function toPositiveInt(raw?: string): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function mapVideoItem(item: VideoApiItem, averageViews: number): IntelVideo | null {
  const id = item.id;
  if (!id || !VIDEO_ID_RE.test(id)) return null;
  const views = toPositiveInt(item.statistics?.viewCount);
  const ratio = averageViews > 0 ? Number((views / averageViews).toFixed(2)) : 1;
  const thumbRaw =
    item.snippet?.thumbnails?.medium?.url ??
    item.snippet?.thumbnails?.high?.url ??
    item.snippet?.thumbnails?.default?.url;
  const thumbnail = (thumbRaw ? httpUrl(thumbRaw) : undefined) ?? youtubeThumbnailUrl(id, 'mqdefault') ?? '';

  return {
    id,
    title: decodeHTML(item.snippet?.title ?? 'Untitled video'),
    description: decodeHTML(item.snippet?.description ?? '').slice(0, 600),
    channelId: item.snippet?.channelId ?? '',
    channelTitle: decodeHTML(item.snippet?.channelTitle ?? ''),
    publishedAt: item.snippet?.publishedAt ?? '',
    thumbnail,
    duration: formatDuration(item.contentDetails?.duration),
    views,
    likes: toPositiveInt(item.statistics?.likeCount),
    comments: toPositiveInt(item.statistics?.commentCount),
    hasCaptions: item.contentDetails?.caption === 'true',
    ratioToChannelAvg: ratio,
    isOutlier: ratio >= 2.0,
    url: youtubeWatchUrl(id) ?? `https://www.youtube.com/watch?v=${id}`,
  };
}

async function fetchVideosByIds(
  ids: string[],
  youtubeKey: string,
  signal?: AbortSignal,
): Promise<VideoApiItem[]> {
  const unique = [...new Set(ids.filter((id) => VIDEO_ID_RE.test(id)))].slice(0, 50);
  if (!unique.length) return [];
  const params = new URLSearchParams({
    part: 'snippet,statistics,contentDetails',
    id: unique.join(','),
    key: youtubeKey,
  });
  const data = await fetchJson<{ items?: VideoApiItem[] }>(`${API}/videos?${params}`, signal);
  return data.items ?? [];
}

/**
 * Fetches real channel data from YouTube Data API v3 using minimal quota:
 * 1 unit for channel info + 1 unit for uploads playlist + 1 unit for video stats.
 */
export async function fetchChannelIntel(
  target: { channelId?: string; handle?: string },
  youtubeKey: string,
  signal?: AbortSignal,
): Promise<ChannelIntel> {
  const key = youtubeKey.trim();
  if (!key) {
    throw new Error('برای دریافت آمار واقعی یوتیوب، ابتدا کلید YouTube Data API را در تنظیمات وارد کنید.');
  }

  const channelParams = new URLSearchParams({
    part: 'snippet,statistics,contentDetails',
    key,
  });
  if (target.channelId) {
    channelParams.set('id', target.channelId);
  } else if (target.handle) {
    channelParams.set('forHandle', target.handle.replace(/^@/, ''));
  } else {
    throw new Error('شناسه یا @handle کانال معتبر نیست.');
  }

  const channelRes = await fetchJson<{ items?: ChannelApiItem[] }>(
    `${API}/channels?${channelParams}`,
    signal,
  );
  const channelItem = channelRes.items?.[0];
  if (!channelItem?.id) {
    throw new Error('کانال موردنظر در یوتیوب پیدا نشد.');
  }

  const uploadsPlaylistId = channelItem.contentDetails?.relatedPlaylists?.uploads;
  let recentIds: string[] = [];

  if (uploadsPlaylistId) {
    const playlistParams = new URLSearchParams({
      part: 'contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: '25',
      key,
    });
    const playlistRes = await fetchJson<{
      items?: { contentDetails?: { videoId?: string } }[];
    }>(`${API}/playlistItems?${playlistParams}`, signal);
    recentIds = (playlistRes.items ?? [])
      .map((entry) => entry.contentDetails?.videoId ?? '')
      .filter((id) => VIDEO_ID_RE.test(id));
  }

  const rawVideos = await fetchVideosByIds(recentIds, key, signal);
  const viewNumbers = rawVideos
    .map((item) => toPositiveInt(item.statistics?.viewCount))
    .filter((v) => v > 0);
  const averageRecentViews =
    viewNumbers.length > 0
      ? Math.round(viewNumbers.reduce((acc, v) => acc + v, 0) / viewNumbers.length)
      : 0;

  const recentVideos = rawVideos
    .map((item) => mapVideoItem(item, averageRecentViews))
    .filter((v): v is IntelVideo => Boolean(v));

  const topVideos = [...recentVideos].sort((a, b) => b.views - a.views).slice(0, 10);

  return {
    channelId: channelItem.id,
    title: decodeHTML(channelItem.snippet?.title ?? 'Unknown Channel'),
    handle: channelItem.snippet?.customUrl,
    description: decodeHTML(channelItem.snippet?.description ?? '').slice(0, 500),
    thumbnail: channelItem.snippet?.thumbnails?.medium?.url ?? channelItem.snippet?.thumbnails?.default?.url,
    subscriberCount: toPositiveInt(channelItem.statistics?.subscriberCount),
    videoCount: toPositiveInt(channelItem.statistics?.videoCount),
    viewCount: toPositiveInt(channelItem.statistics?.viewCount),
    averageRecentViews,
    recentVideos,
    topVideos,
    fetchedAt: Date.now(),
  };
}

/**
 * Fetches real video stats + its channel's recent baseline so we know its exact ratio to channel average.
 */
export async function fetchVideoIntel(
  videoId: string,
  youtubeKey: string,
  signal?: AbortSignal,
): Promise<VideoIntel> {
  const key = youtubeKey.trim();
  if (!key) {
    throw new Error('برای دریافت آمار واقعی ویدیو، ابتدا کلید YouTube Data API را در تنظیمات وارد کنید.');
  }

  const rawVideos = await fetchVideosByIds([videoId], key, signal);
  const targetItem = rawVideos[0];
  if (!targetItem?.id) {
    throw new Error('ویدیو موردنظر در یوتیوب پیدا نشد.');
  }

  const channelId = targetItem.snippet?.channelId;
  let channelTitle = decodeHTML(targetItem.snippet?.channelTitle ?? '');
  let handle: string | undefined;
  let subscriberCount = 0;
  let averageRecentViews = 0;
  let siblingVideos: IntelVideo[] = [];

  if (channelId) {
    try {
      const channelIntel = await fetchChannelIntel({ channelId }, key, signal);
      channelTitle = channelIntel.title;
      handle = channelIntel.handle;
      subscriberCount = channelIntel.subscriberCount;
      averageRecentViews = channelIntel.averageRecentViews;
      siblingVideos = channelIntel.recentVideos.filter((v) => v.id !== videoId);
    } catch {
      // Fallback gracefully if channel lookup fails while video itself succeeded.
    }
  }

  const mapped = mapVideoItem(targetItem, averageRecentViews);
  if (!mapped) {
    throw new Error('اطلاعات ویدیو قابل خواندن نبود.');
  }

  return {
    video: mapped,
    channel: {
      channelId: channelId ?? '',
      title: channelTitle,
      handle,
      subscriberCount,
      averageRecentViews,
    },
    siblingVideos,
    fetchedAt: Date.now(),
  };
}

function stripCaptionXml(xml: string): string {
  return decodeHTML(
    xml
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/**
 * Attempts to extract public YouTube video captions/transcript from the watch page.
 * Always returns an explicit status so the UI can transparently report when captions are unavailable.
 */
export async function fetchVideoTranscript(
  videoId: string,
  signal?: AbortSignal,
): Promise<TranscriptResult> {
  if (!VIDEO_ID_RE.test(videoId)) {
    return { available: false, reason: 'شناسه ویدیو معتبر نیست.' };
  }

  try {
    const html = await fetchText(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      signal,
      timeout: 9000,
    });

    const tracksMatch = html.match(/"captionTracks":(\[[\s\S]*?\])/);
    if (!tracksMatch?.[1]) {
      return {
        available: false,
        reason: 'زیرنویس عمومی (Transcript) برای این ویدیو در یوتیوب در دسترس نیست.',
      };
    }

    const tracks = JSON.parse(tracksMatch[1]) as {
      baseUrl?: string;
      languageCode?: string;
      kind?: string;
    }[];

    if (!Array.isArray(tracks) || tracks.length === 0) {
      return {
        available: false,
        reason: 'زیرنویس عمومی برای این ویدیو ثبت نشده است.',
      };
    }

    const preferred =
      tracks.find((t) => t.languageCode === 'fa' && t.kind !== 'asr') ??
      tracks.find((t) => t.languageCode === 'en' && t.kind !== 'asr') ??
      tracks.find((t) => t.languageCode === 'en') ??
      tracks[0];

    if (!preferred?.baseUrl) {
      return {
        available: false,
        reason: 'آدرس فایل زیرنویس برای این ویدیو قابل خواندن نبود.',
      };
    }

    const captionUrl = preferred.baseUrl.replace(/\\u0026/g, '&');
    const captionXml = await fetchText(captionUrl, { signal, timeout: 9000 });
    const text = stripCaptionXml(captionXml);

    if (text.length < 30) {
      return {
        available: false,
        reason: 'متن زیرنویس این ویدیو خالی بود.',
      };
    }

    return {
      available: true,
      language: preferred.languageCode ?? 'auto',
      text: text.slice(0, 6500),
    };
  } catch {
    return {
      available: false,
      reason: 'استخراج زیرنویس در دسترس نبود (محدودیت ویدیو یا مرورگر وب). تحلیل بر پایه عنوان، توضیحات، آمار واقعی و تامنیل انجام می‌شود.',
    };
  }
}

export type ComparisonThumbnailPick<T> = {
  item: T;
  role: 'top' | 'baseline';
};

/**
 * Picks a balanced batch (default 8) of top/outlier videos and typical baseline videos
 * for a single multimodal Gemini thumbnail comparison request.
 */
export function selectComparisonThumbnails<T extends { views: number; ratioToChannelAvg?: number }>(
  videos: T[],
  maxTotal = 8,
): ComparisonThumbnailPick<T>[] {
  if (videos.length === 0) return [];
  const limit = Math.max(2, Math.min(maxTotal, videos.length));
  const sorted = [...videos].sort(
    (a, b) => (b.ratioToChannelAvg ?? b.views) - (a.ratioToChannelAvg ?? a.views),
  );
  const topCount = Math.ceil(limit / 2);
  const top = sorted.slice(0, topCount).map((item) => ({ item, role: 'top' as const }));
  const remaining = sorted.slice(topCount);
  const baselineCount = Math.min(limit - top.length, remaining.length);
  const baseline = remaining
    .slice(Math.max(0, remaining.length - baselineCount))
    .map((item) => ({ item, role: 'baseline' as const }));
  return [...top, ...baseline];
}

export function summarizeChannelIntelForPrompt(intel: ChannelIntel): string {
  const lines = [
    `کانال: ${intel.title}${intel.handle ? ` (${intel.handle})` : ''}`,
    `مشترک‌ها: ${formatCompactNumber(intel.subscriberCount)} | کل ویدیوها: ${intel.videoCount.toLocaleString()} | میانگین ویو ویدیوهای اخیر: ${formatCompactNumber(intel.averageRecentViews)}`,
    '',
    'پربازدیدترین ویدیوهای اخیر کانال:',
  ];

  intel.topVideos.slice(0, 8).forEach((v, idx) => {
    lines.push(
      `${idx + 1}. "${v.title}" — ویو: ${formatCompactNumber(v.views)} (${v.ratioToChannelAvg}x میانگین کانال) | لایک: ${formatCompactNumber(v.likes)} | کامنت: ${formatCompactNumber(v.comments)} | انتشار: ${v.publishedAt.slice(0, 10)}`,
    );
  });

  lines.push('', 'تازه‌ترین ویدیوهای کانال:');
  intel.recentVideos.slice(0, 8).forEach((v, idx) => {
    lines.push(
      `${idx + 1}. "${v.title}" — ویو: ${formatCompactNumber(v.views)} (${v.ratioToChannelAvg}x) | مدت: ${v.duration ?? '-'} | انتشار: ${v.publishedAt.slice(0, 10)}`,
    );
  });

  return lines.join('\n');
}
