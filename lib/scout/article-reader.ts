import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import { httpUrl, type Story } from './feed';
import { HttpError, request, TimeoutError } from './network';
import { extractArticleFromHtml } from './research-utils';

const CACHE_PREFIX = 'scout:article:v1:';

const cachedArticleSchema = z.object({
  title: z.string(),
  paragraphs: z.array(z.string()),
  fetchedAt: z.number(),
  url: z.string(),
});

export type FullArticle = z.infer<typeof cachedArticleSchema>;

export async function getCachedArticle(storyId: string): Promise<FullArticle | undefined> {
  try {
    const raw = await AsyncStorage.getItem(`${CACHE_PREFIX}${storyId}`);
    if (!raw) return undefined;
    return cachedArticleSchema.parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export async function fetchFullArticle(story: Story, forceRefresh = false): Promise<FullArticle> {
  if (!forceRefresh) {
    const cached = await getCachedArticle(story.id);
    if (cached && cached.paragraphs.length > 0) return cached;
  }

  const safeUrl = httpUrl(story.url);
  if (!safeUrl) {
    throw new Error('This story does not have a valid web address.');
  }

  let html: string;
  try {
    const headers: Record<string, string> = {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    };
    if (typeof document === 'undefined') {
      headers['User-Agent'] =
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    }
    html = await request(
      safeUrl,
      async (res) => {
        if (!res.ok) throw new HttpError(res.status);
        return res.text();
      },
      { headers },
      14000,
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      throw new Error(
        'The publisher page took too long to respond. Try opening it in your browser.',
        { cause: error },
      );
    }
    if (error instanceof HttpError) {
      throw new Error(
        `The publisher returned HTTP ${error.status}. Some sites block reader mode; open the source link instead.`,
        { cause: error },
      );
    }
    throw new Error(
      'Could not load the full article directly. Open the publisher link in your browser instead.',
      { cause: error },
    );
  }

  const extracted = extractArticleFromHtml(html);
  const fallbackParagraphs = [story.body || story.summary].filter(Boolean);
  const paragraphs = extracted.paragraphs.length ? extracted.paragraphs : fallbackParagraphs;

  if (!paragraphs.length) {
    throw new Error('Could not extract readable text from this page. Open the publisher link instead.');
  }

  const article: FullArticle = {
    title: story.title || extracted.title || 'Article',
    paragraphs,
    fetchedAt: Date.now(),
    url: safeUrl,
  };

  await AsyncStorage.setItem(`${CACHE_PREFIX}${story.id}`, JSON.stringify(article)).catch(
    () => undefined,
  );
  return article;
}
