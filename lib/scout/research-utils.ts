import { decodeHTML } from 'entities';
import { DAY, httpUrl, type Story } from './feed';
import { URL } from './urls';
import type { Options, Video } from './youtube';

export const PRODUCTION_TAGS = [
  'Video Idea',
  'Shorts',
  'Script',
  'Needs Check',
  'Done',
] as const;

export type ProductionTag = (typeof PRODUCTION_TAGS)[number];

export type ItemAnnotation = {
  tag?: ProductionTag;
  note?: string;
};

export type SavedSearch = {
  id: string;
  query: string;
  options: Options;
};

export type LastSearchSession = {
  query: string;
  options: Options;
  items: Video[];
  next?: string;
  savedAt: number;
};

export type ResearchProject = {
  id: string;
  name: string;
  description?: string;
  storyIds: string[];
  videoIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type GlossaryEntry = {
  id: string;
  source: string;
  target: string;
};

export type TimestampNote = {
  id: string;
  seconds: number;
  text: string;
  createdAt: number;
};

export type QuotaTracker = {
  date: string;
  used: number;
};

export type ThemeMode = 'cosmic' | 'obsidian';

export const DAILY_YOUTUBE_QUOTA_LIMIT = 10_000;

export const DEFAULT_GLOSSARY: GlossaryEntry[] = [
  { id: 'exoplanet', source: 'Exoplanet', target: 'سیاره فراخورشیدی' },
  { id: 'redshift', source: 'Redshift', target: 'انتقال به سرخ' },
  { id: 'jwst', source: 'JWST', target: 'تلسکوپ جیمز وب' },
  { id: 'starship', source: 'Starship', target: 'استارشیپ' },
  { id: 'dark-matter', source: 'Dark Matter', target: 'ماده تاریک' },
  { id: 'shorts', source: 'Shorts', target: 'شورتس' },
  { id: 'rpm', source: 'RPM', target: 'RPM' },
  { id: 'monetization', source: 'Monetization', target: 'درآمدزایی' },
];

export function todayKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeCustomFeedInput(raw: string): {
  feed: string;
  site: string;
  isYouTube: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter an RSS/Atom URL or YouTube channel ID/URL.');

  if (/^UC[\w-]{18,30}$/.test(trimmed)) {
    return {
      feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`,
      site: `https://www.youtube.com/channel/${trimmed}`,
      isYouTube: true,
    };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = httpUrl(withScheme);
  if (!valid) throw new Error('Enter a valid http(s) feed URL or YouTube channel URL.');
  const parsed = new URL(valid);
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

  if (host === 'youtube.com' || host === 'm.youtube.com') {
    if (parsed.pathname === '/feeds/videos.xml' && parsed.searchParams.get('channel_id')) {
      const channelId = parsed.searchParams.get('channel_id') ?? '';
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
        site: `https://www.youtube.com/channel/${encodeURIComponent(channelId)}`,
        isYouTube: true,
      };
    }
    const channelMatch = parsed.pathname.match(/^\/channel\/(UC[\w-]{18,30})(?:\/|$)/);
    if (channelMatch) {
      const channelId = channelMatch[1];
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
        site: `https://www.youtube.com/channel/${channelId}`,
        isYouTube: true,
      };
    }
    throw new Error(
      'For YouTube channels, paste a channel URL (/channel/UC...) or the UC... channel ID.',
    );
  }

  return {
    feed: valid,
    site: `${parsed.protocol}//${parsed.hostname}/`,
    isYouTube: false,
  };
}

export function matchingKeywords(
  story: Pick<Story, 'title' | 'summary' | 'body' | 'source'>,
  watchlist: string[],
): string[] {
  if (!watchlist.length) return [];
  const haystack = `${story.title} ${story.summary} ${story.body} ${story.source}`.toLowerCase();
  return watchlist.filter((word) => {
    const clean = word.trim().toLowerCase();
    return clean.length > 0 && haystack.includes(clean);
  });
}

export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function parseTimestampInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const segments = trimmed.split(':');
  if (segments.length > 3 || segments.some((p) => !/^\d+$/.test(p))) return null;
  const parts = segments.map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 1) return Math.floor(parts[0]);
  if (parts.length === 2) {
    if (parts[1] >= 60) return null;
    return Math.floor(parts[0] * 60 + parts[1]);
  }
  if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) return null;
    return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  return null;
}

export function formatStoryBrief(
  story: Story,
  translated?: { title: string; summary: string; body: string },
): string {
  const lines: string[] = [story.title];
  if (translated?.title && translated.title !== story.title) {
    lines.push(translated.title);
  }
  const dateText = story.date
    ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(
        story.date,
      )
    : 'Unknown date';
  lines.push(`Source: ${story.source} (${dateText})`);
  if (story.summary) {
    lines.push('', story.summary);
  }
  if (translated?.summary) {
    lines.push('', translated.summary);
  }
  lines.push('', `Link: ${story.url}`);
  return lines.join('\n');
}

export function formatVideoBrief(video: Video, notes?: TimestampNote[]): string {
  const lines: string[] = [video.title, `Channel: ${video.channel}`];
  if (video.duration) lines.push(`Duration: ${video.duration}`);
  if (video.stats.length) {
    lines.push(`Stats: ${video.stats.map((s) => `${s.count} ${s.label}`).join(' · ')}`);
  }
  if (notes?.length) {
    lines.push('', 'Timestamp notes:');
    for (const note of notes) {
      lines.push(`- [${formatTimestamp(note.seconds)}] ${note.text}`);
    }
  }
  lines.push(`Link: https://www.youtube.com/watch?v=${video.id}`);
  return lines.join('\n');
}

export function formatProjectMarkdown({
  project,
  stories,
  videos,
  annotations,
  timestampNotes,
  translations,
}: {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  translations?: Record<string, { title?: string; summary?: string }>;
}): string {
  const lines: string[] = [`# ${project.name}`];
  if (project.description?.trim()) {
    lines.push('', project.description.trim());
  }
  lines.push(
    '',
    `> Generated by MOHSEN SCOUT · ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}, ${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`,
  );

  if (stories.length > 0) {
    lines.push('', '## Stories & Articles');
    for (const story of stories) {
      const ann = annotations[`story:${story.id}`];
      const tr = translations?.[story.id];
      lines.push('', `### ${story.title}`);
      if (tr?.title && tr.title !== story.title) {
        lines.push(`**فارسی:** ${tr.title}`);
      }
      lines.push(`- **Source:** ${story.source}${ann?.tag ? ` · **Tag:** ${ann.tag}` : ''}`);
      lines.push(`- **Link:** ${story.url}`);
      if (story.summary) lines.push('', story.summary);
      if (tr?.summary) lines.push('', `> ${tr.summary}`);
      if (ann?.note?.trim()) lines.push('', `**Note:** ${ann.note.trim()}`);
    }
  }

  if (videos.length > 0) {
    lines.push('', '## Reference Videos');
    for (const video of videos) {
      const ann = annotations[`video:${video.id}`];
      const notes = timestampNotes[video.id] ?? [];
      lines.push('', `### ${video.title}`);
      lines.push(
        `- **Channel:** ${video.channel}${video.duration ? ` · ${video.duration}` : ''}${ann?.tag ? ` · **Tag:** ${ann.tag}` : ''}`,
      );
      if (video.stats.length) {
        lines.push(`- **Stats:** ${video.stats.map((s) => `${s.count} ${s.label}`).join(' · ')}`);
      }
      lines.push(`- **Link:** https://www.youtube.com/watch?v=${video.id}`);
      if (ann?.note?.trim()) lines.push('', `**Note:** ${ann.note.trim()}`);
      if (notes.length > 0) {
        lines.push('', '**Timestamps:**');
        for (const n of notes) {
          lines.push(`- \`${formatTimestamp(n.seconds)}\` ${n.text}`);
        }
      }
    }
  }

  return lines.join('\n');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces glossary terms with neutral numeric tokens before translation
 * so neither offline ML Kit nor online translation alters technical terms.
 */
export function protectGlossaryTerms(
  parts: string[],
  glossary: GlossaryEntry[],
): { parts: string[]; tokens: { token: string; target: string }[] } {
  const active = glossary
    .filter((entry) => entry.source.trim().length > 0 && entry.target.trim().length > 0)
    .sort((a, b) => b.source.trim().length - a.source.trim().length);
  if (!active.length) return { parts, tokens: [] };

  const tokens: { token: string; target: string }[] = [];
  const nextParts = parts.map((text) => {
    let current = text;
    for (const entry of active) {
      const pattern = new RegExp(`\\b${escapeRegExp(entry.source.trim())}\\b`, 'gi');
      if (pattern.test(current)) {
        const index = tokens.length;
        const token = `XGLOSS${index}X`;
        tokens.push({ token, target: entry.target.trim() });
        current = current.replace(pattern, token);
      }
    }
    return current;
  });

  return { parts: nextParts, tokens };
}

export function restoreGlossaryTerms(
  parts: string[],
  tokens: { token: string; target: string }[],
): string[] {
  if (!tokens.length) return parts;
  return parts.map((text) => {
    let current = text;
    for (const { token, target } of tokens) {
      const pattern = new RegExp(escapeRegExp(token), 'gi');
      current = current.replace(pattern, target);
    }
    return current;
  });
}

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
  'about',
  'after',
  'before',
  'under',
  'near',
  'new',
  'will',
  'has',
  'have',
  'are',
  'was',
  'were',
  'its',
  'our',
  'your',
  'how',
  'why',
  'what',
  'when',
  'where',
  'says',
  'could',
  'may',
  'more',
  'first',
]);

function headlineTokens(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

export type ClusteredStory = {
  story: Story;
  related: Story[];
};

export function clusterStories(stories: Story[]): ClusteredStory[] {
  const clusters: { primary: Story; tokens: Set<string>; related: Story[] }[] = [];

  for (const story of stories) {
    const tokens = headlineTokens(story.title);
    let matchedCluster: (typeof clusters)[number] | undefined;

    if (tokens.size >= 3) {
      for (const cluster of clusters) {
        if (cluster.primary.source === story.source) continue;
        if (
          cluster.primary.date &&
          story.date &&
          Math.abs(cluster.primary.date - story.date) > 3 * DAY
        ) {
          continue;
        }
        let overlap = 0;
        for (const t of tokens) {
          if (cluster.tokens.has(t)) overlap++;
        }
        const union = tokens.size + cluster.tokens.size - overlap;
        const jaccard = union > 0 ? overlap / union : 0;
        if (overlap >= 3 && jaccard >= 0.34) {
          matchedCluster = cluster;
          break;
        }
      }
    }

    if (matchedCluster) {
      matchedCluster.related.push(story);
    } else {
      clusters.push({ primary: story, tokens, related: [] });
    }
  }

  return clusters.map((c) => ({ story: c.primary, related: c.related }));
}

export type ViewVelocity = {
  label: string;
  trending: boolean;
  perDay: number;
};

function compactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

export function computeViewVelocity(video: Video, now = Date.now()): ViewVelocity | null {
  const viewsEntry = video.stats.find((s) => s.label === 'views');
  if (!viewsEntry || !video.date) return null;
  const views = Number(viewsEntry.count);
  const published = Date.parse(video.date);
  if (!Number.isFinite(views) || !Number.isFinite(published) || views <= 0) return null;

  const ageHours = Math.max(1, (now - published) / (60 * 60 * 1000));
  const perDay = (views / ageHours) * 24;
  if (ageHours < 48) {
    const perHour = views / ageHours;
    return {
      label: `${compactCount(perHour)}/hr`,
      trending: perHour >= 500 || perDay >= 10_000,
      perDay,
    };
  }
  return {
    label: `${compactCount(perDay)}/day`,
    trending: perDay >= 10_000,
    perDay,
  };
}

export type DailyBriefing = {
  recentUnreadCount: number;
  watchlistHitCount: number;
  trendingClusterCount: number;
  topHeadline?: string;
};

export function buildDailyBriefing(
  stories: Story[],
  readIds: string[],
  watchlist: string[],
  now = Date.now(),
): DailyBriefing {
  const readSet = new Set(readIds);
  const cutoff = now - DAY;
  const recentUnread = stories.filter(
    (s) => !readSet.has(s.id) && (!s.date || s.date >= cutoff),
  );
  const watchlistHits = recentUnread.filter(
    (s) => matchingKeywords(s, watchlist).length > 0,
  );
  const clusters = clusterStories(stories);
  const trendingClusters = clusters.filter((c) => c.related.length > 0);
  const topHeadline =
    watchlistHits[0]?.title ?? trendingClusters[0]?.story.title ?? recentUnread[0]?.title;

  return {
    recentUnreadCount: recentUnread.length,
    watchlistHitCount: watchlistHits.length,
    trendingClusterCount: trendingClusters.length,
    topHeadline,
  };
}

export function extractArticleFromHtml(html: string): {
  title?: string;
  paragraphs: string[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHTML(titleMatch[1].replace(/\s+/g, ' ').trim()) : undefined;

  // Prefer <article> or <main> when available to avoid nav/footer noise.
  const articleMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const scope = articleMatch ? articleMatch[1] : html;

  const cleaned = scope
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const rawParagraphs = [...cleaned.matchAll(/<(p|h2|h3|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => decodeHTML(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
    .filter((text) => {
      if (text.length < 35) return false;
      const lower = text.toLowerCase();
      if (
        lower.includes('cookie policy') ||
        lower.includes('all rights reserved') ||
        lower.includes('subscribe to our newsletter') ||
        lower.includes('accept cookies')
      ) {
        return false;
      }
      return true;
    });

  const seen = new Set<string>();
  const paragraphs: string[] = [];
  for (const p of rawParagraphs) {
    if (seen.has(p)) continue;
    seen.add(p);
    paragraphs.push(p);
    if (paragraphs.length >= 60) break;
  }

  return { title, paragraphs };
}
