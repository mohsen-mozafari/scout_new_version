import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchFullArticle } from './article-reader';
import type { Story } from './feed';
import { useSaved } from './news-store';
import { useResearch } from './research-store';
import { translateArticleText, translateStory } from './translation';

const MAINTENANCE_KEY = 'scout:maintenance:last';
const MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const FEED_PREFIX = 'scout:feed:';
const ARTICLE_PREFIX = 'scout:article:v1:';
const STORY_FA_PREFIX = 'scout:fa:v1:';
const VIDEO_FA_PREFIX = 'scout:fa:vid:v1:';
const ARTICLE_FA_PREFIX = 'scout:fa:art:v1:';

const MAX_UNPROTECTED_ARTICLES = 80;
const MAX_ARTICLE_AGE_MS = 21 * 24 * 60 * 60 * 1000;
const MAX_UNPROTECTED_STORY_FA = 250;
const MAX_UNPROTECTED_VIDEO_FA = 120;
const MAX_UNPROTECTED_ARTICLE_FA = 60;

export type StorageReport = {
  totalBytes: number;
  feedBytes: number;
  articleBytes: number;
  articleCount: number;
  translationBytes: number;
  translationCount: number;
  libraryBytes: number;
  savedStoriesCount: number;
  savedVideosCount: number;
  projectsCount: number;
  lastOptimizedAt: number | null;
  health: 'healthy' | 'moderate' | 'heavy';
};

export type MaintenanceResult = {
  removedKeys: number;
  freedBytes: number;
};

export type OfflinePackProgress = {
  done: number;
  total: number;
  failed: number;
  failedTranslations: number;
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

async function readChunked(keys: readonly string[]): Promise<[string, string | null][]> {
  const results: [string, string | null][] = [];
  const chunkSize = 60;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const slice = keys.slice(i, i + chunkSize);
    const entries = await AsyncStorage.multiGet(slice);
    for (const entry of entries) {
      results.push([entry[0], entry[1]]);
    }
  }
  return results;
}

function getProtectedIds() {
  const savedStories = useSaved.getState().items;
  const { savedVideos, projects } = useResearch.getState();
  const storyIds = new Set<string>(savedStories.map((s) => s.id));
  const videoIds = new Set<string>(savedVideos.map((v) => v.id));
  for (const project of projects) {
    for (const id of project.storyIds) storyIds.add(id);
    for (const id of project.videoIds) videoIds.add(id);
  }
  return { storyIds, videoIds };
}

export async function getStorageReport(): Promise<StorageReport> {
  await Promise.all([useSaved.getState().load(), useResearch.getState().load()]);
  const allKeys = await AsyncStorage.getAllKeys();
  const scoutKeys = allKeys.filter((k) => k.startsWith('scout:'));
  const pairs = await readChunked(scoutKeys);

  let feedBytes = 0;
  let articleBytes = 0;
  let articleCount = 0;
  let translationBytes = 0;
  let translationCount = 0;
  let libraryBytes = 0;
  let lastOptimizedAt: number | null = null;

  for (const [k, val] of pairs) {
    const size = (val?.length ?? 0) * 2;
    if (k === MAINTENANCE_KEY && val) {
      const ts = Number(val);
      if (Number.isFinite(ts) && ts > 0) lastOptimizedAt = ts;
      continue;
    }
    if (k.startsWith(FEED_PREFIX)) {
      feedBytes += size;
    } else if (k.startsWith(ARTICLE_PREFIX)) {
      articleBytes += size;
      articleCount += 1;
    } else if (
      k.startsWith(STORY_FA_PREFIX) ||
      k.startsWith(VIDEO_FA_PREFIX) ||
      k.startsWith(ARTICLE_FA_PREFIX)
    ) {
      translationBytes += size;
      translationCount += 1;
    } else {
      libraryBytes += size;
    }
  }

  const totalBytes = feedBytes + articleBytes + translationBytes + libraryBytes;
  const health: StorageReport['health'] =
    totalBytes > 10 * 1024 * 1024
      ? 'heavy'
      : totalBytes > 4 * 1024 * 1024
        ? 'moderate'
        : 'healthy';

  return {
    totalBytes,
    feedBytes,
    articleBytes,
    articleCount,
    translationBytes,
    translationCount,
    libraryBytes,
    savedStoriesCount: useSaved.getState().items.length,
    savedVideosCount: useResearch.getState().savedVideos.length,
    projectsCount: useResearch.getState().projects.length,
    lastOptimizedAt,
    health,
  };
}

export async function runStorageMaintenance(options?: {
  force?: boolean;
  aggressive?: boolean;
}): Promise<MaintenanceResult> {
  const force = options?.force ?? false;
  const aggressive = options?.aggressive ?? false;

  if (!force) {
    const rawLast = await AsyncStorage.getItem(MAINTENANCE_KEY).catch(() => null);
    const last = rawLast ? Number(rawLast) : 0;
    if (Number.isFinite(last) && Date.now() - last < MAINTENANCE_INTERVAL_MS) {
      return { removedKeys: 0, freedBytes: 0 };
    }
  }

  await Promise.all([useSaved.getState().load(), useResearch.getState().load()]);
  const { storyIds, videoIds } = getProtectedIds();

  // Prune stale lastSearch session older than 14 days
  const research = useResearch.getState();
  if (research.lastSearch && Date.now() - research.lastSearch.savedAt > 14 * 24 * 60 * 60 * 1000) {
    research.setLastSearch(null);
  }

  const allKeys = await AsyncStorage.getAllKeys();
  const articleKeys = allKeys.filter((k) => k.startsWith(ARTICLE_PREFIX));
  const storyFaKeys = allKeys.filter((k) => k.startsWith(STORY_FA_PREFIX));
  const videoFaKeys = allKeys.filter((k) => k.startsWith(VIDEO_FA_PREFIX));
  const articleFaKeys = allKeys.filter((k) => k.startsWith(ARTICLE_FA_PREFIX));

  const toRemove: string[] = [];
  let freedBytes = 0;

  // 1. Prune unprotected articles (by age & cap, or all non-protected if aggressive)
  const unprotectedArticles = articleKeys.filter((k) => !storyIds.has(k.slice(ARTICLE_PREFIX.length)));
  if (unprotectedArticles.length > 0) {
    const pairs = await readChunked(unprotectedArticles);
    if (aggressive) {
      for (const [k, val] of pairs) {
        toRemove.push(k);
        freedBytes += (val?.length ?? 0) * 2;
      }
    } else {
      const now = Date.now();
      const parsed = pairs.map(([k, val]) => {
        let fetchedAt = 0;
        if (val) {
          try {
            const raw: unknown = JSON.parse(val);
            if (raw && typeof raw === 'object' && 'fetchedAt' in raw) {
              const candidate = raw.fetchedAt;
              if (typeof candidate === 'number') fetchedAt = candidate;
            }
          } catch {
            fetchedAt = 0;
          }
        }
        return { key: k, size: (val?.length ?? 0) * 2, fetchedAt };
      });
      parsed.sort((a, b) => b.fetchedAt - a.fetchedAt);
      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i];
        if (i >= MAX_UNPROTECTED_ARTICLES || (item.fetchedAt > 0 && now - item.fetchedAt > MAX_ARTICLE_AGE_MS)) {
          toRemove.push(item.key);
          freedBytes += item.size;
        }
      }
    }
  }

  // 2. Prune unprotected translation caches
  const prunePrefix = async (keys: string[], prefix: string, protectedSet: Set<string>, limit: number) => {
    const unprotected = keys.filter((k) => !protectedSet.has(k.slice(prefix.length)));
    if (!unprotected.length) return;
    const excess = aggressive ? unprotected : unprotected.slice(limit);
    if (!excess.length) return;
    const pairs = await readChunked(excess);
    for (const [k, val] of pairs) {
      toRemove.push(k);
      freedBytes += (val?.length ?? 0) * 2;
    }
  };

  await prunePrefix(storyFaKeys, STORY_FA_PREFIX, storyIds, MAX_UNPROTECTED_STORY_FA);
  await prunePrefix(videoFaKeys, VIDEO_FA_PREFIX, videoIds, MAX_UNPROTECTED_VIDEO_FA);
  await prunePrefix(articleFaKeys, ARTICLE_FA_PREFIX, storyIds, MAX_UNPROTECTED_ARTICLE_FA);

  if (toRemove.length > 0) {
    const chunkSize = 80;
    for (let i = 0; i < toRemove.length; i += chunkSize) {
      await AsyncStorage.multiRemove(toRemove.slice(i, i + chunkSize)).catch(() => undefined);
    }
  }

  await AsyncStorage.setItem(MAINTENANCE_KEY, String(Date.now())).catch(() => undefined);
  return { removedKeys: toRemove.length, freedBytes };
}

export async function downloadProjectOfflinePack(
  stories: Story[],
  onProgress?: (progress: OfflinePackProgress) => void,
): Promise<OfflinePackProgress> {
  const total = stories.length;
  let done = 0;
  let failed = 0;
  let failedTranslations = 0;
  onProgress?.({ done, total, failed, failedTranslations });

  for (const story of stories) {
    try {
      const article = await fetchFullArticle(story, false);
      let storyTranslateFailed = false;
      try {
        await translateStory(story);
      } catch {
        storyTranslateFailed = true;
      }
      if (article.paragraphs.length > 0) {
        try {
          await translateArticleText(
            story.id,
            story.title,
            article.paragraphs.slice(0, 20),
          );
        } catch {
          storyTranslateFailed = true;
        }
      }
      if (storyTranslateFailed) {
        failedTranslations += 1;
      }
    } catch {
      failed += 1;
    }
    done += 1;
    onProgress?.({ done, total, failed, failedTranslations });
  }

  return { done, total, failed, failedTranslations };
}
