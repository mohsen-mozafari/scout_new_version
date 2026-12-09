import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { z } from 'zod';
import { storySchema, type Story } from './feed';
import { translatePartsOnline } from './online-translate';
import {
  protectGlossaryTerms,
  restoreGlossaryTerms,
  useResearch,
} from './research-store';
import { translateFields } from './translation-text';
import type { Video } from './youtube';

type Translator = {
  isReady(): Promise<boolean>;
  download(repair: boolean): Promise<boolean>;
  translateParts(parts: string[]): Promise<string[]>;
};
const bridge =
  Platform.OS === 'android' ? requireOptionalNativeModule<Translator>('ScoutTranslation') : null;

export const nativeOfflineAvailable = !!bridge;
export const translationAvailable = true;

export type TranslationMode = 'auto' | 'offline' | 'online';
export type TranslationEngine = 'offline' | 'online';
export type Translated = Pick<Story, 'title' | 'summary' | 'body'> & {
  engine?: TranslationEngine;
};
export type TranslatedVideo = {
  title: string;
  description: string;
  engine?: TranslationEngine;
};
export type ModelStatus =
  | 'Checking'
  | 'Not Downloaded'
  | 'Downloading'
  | 'Ready'
  | 'Error'
  | 'Unavailable';

const unavailable = 'On-device offline pack requires the installed Android app. Online mode is ready.';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Translation could not finish.';

const prefix = 'scout:fa:v1:';
const videoPrefix = 'scout:fa:vid:v1:';
const articlePrefix = 'scout:fa:art:v1:';
const modeKey = 'scout:translation:mode:v1';

const glossarySignature = () =>
  useResearch
    .getState()
    .glossary.map((g) => `${g.source}=${g.target}`)
    .join('|');

const cacheKey = (s: Story) => `${prefix}${s.id}`;
const fingerprint = (s: Story) => JSON.stringify([s.title, s.summary, s.body, glossarySignature()]);
const inFlight = new Map<string, Promise<Translated>>();
let operationQueue = Promise.resolve();

function queueOperation<T>(operation: () => Promise<T>) {
  const next = operationQueue.then(operation);
  operationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

let modelJob: Promise<void> | undefined;

export const useModel = create<{
  status: ModelStatus;
  mode: TranslationMode;
  problem: string;
  check: () => Promise<void>;
  download: (repair?: boolean) => Promise<void>;
  setMode: (mode: TranslationMode) => Promise<void>;
}>((set) => ({
  status: bridge ? 'Checking' : 'Unavailable',
  mode: 'auto',
  problem: bridge ? '' : unavailable,
  async setMode(mode) {
    set({ mode, problem: '' });
    await AsyncStorage.setItem(modeKey, mode).catch(() => undefined);
  },
  check() {
    void AsyncStorage.getItem(modeKey)
      .then((saved) => {
        if (saved === 'auto' || saved === 'offline' || saved === 'online') {
          set({ mode: saved });
        }
      })
      .catch(() => undefined);

    if (modelJob) return modelJob;
    if (!bridge) return Promise.resolve();
    set({ status: 'Checking', problem: '' });
    const native = bridge;
    modelJob = queueOperation(() => native.isReady())
      .then((ready) => set({ status: ready ? 'Ready' : 'Not Downloaded', problem: '' }))
      .catch((error: unknown) => set({ status: 'Error', problem: message(error) }))
      .finally(() => {
        modelJob = undefined;
      });
    return modelJob;
  },
  download(repair = false) {
    if (modelJob) return modelJob;
    if (!bridge) return Promise.resolve();
    set({ status: 'Downloading', problem: '' });
    const native = bridge;
    modelJob = queueOperation(() => native.download(repair))
      .then((ready) => {
        if (!ready) throw new Error('The Persian language pack was not installed.');
        set({ status: 'Ready', problem: '' });
      })
      .catch((error: unknown) => {
        set({ status: 'Error', problem: message(error) });
        throw new Error(message(error));
      })
      .finally(() => {
        modelJob = undefined;
      });
    return modelJob;
  },
}));

async function runTranslationWithGlossary(
  fields: { title: string; summary: string; body: string },
): Promise<Translated> {
  const glossary = useResearch.getState().glossary;
  const wrap =
    (fn: (parts: string[]) => Promise<string[]>) =>
    async (parts: string[]): Promise<string[]> => {
      const { parts: protectedParts, tokens } = protectGlossaryTerms(parts, glossary);
      const translatedParts = await fn(protectedParts);
      return restoreGlossaryTerms(translatedParts, tokens);
    };

  const mode = useModel.getState().mode;

  if (mode === 'offline') {
    if (!bridge) throw new Error(unavailable);
    const native = bridge;
    const out = await translateFields(fields, wrap((parts) => native.translateParts(parts)));
    return { ...out, engine: 'offline' };
  }
  if (mode === 'online' || !bridge) {
    const out = await translateFields(fields, wrap((parts) => translatePartsOnline(parts)));
    return { ...out, engine: 'online' };
  }

  const native = bridge;
  let usedOffline = false;
  let out: Pick<Story, 'title' | 'summary' | 'body'> | undefined;

  try {
    const ready = await native.isReady();
    if (ready) {
      out = await translateFields(fields, wrap((parts) => native.translateParts(parts)));
      usedOffline = true;
      useModel.setState({ status: 'Ready', problem: '' });
    }
  } catch {
    // Fall through to online translation seamlessly.
  }

  if (!out) {
    out = await translateFields(fields, wrap((parts) => translatePartsOnline(parts)));
  }
  return { ...out, engine: usedOffline ? 'offline' : 'online' };
}

export async function cachedTranslation(story: Story): Promise<Translated | undefined> {
  const json = await AsyncStorage.getItem(cacheKey(story));
  if (!json) return undefined;
  const record = z.object({
    content: z.string(),
    translation: storySchema.pick({ title: true, summary: true, body: true }).extend({
      engine: z.enum(['offline', 'online']).optional(),
    }),
  });
  try {
    const saved = record.parse(JSON.parse(json));
    return saved.content === fingerprint(story) ? saved.translation : undefined;
  } catch {
    return undefined;
  }
}

export function translateStory(story: Story): Promise<Translated> {
  const content = fingerprint(story);
  const jobKey = `${story.id}\n${content}`;
  const existing = inFlight.get(jobKey);
  if (existing) return existing;

  const job = queueOperation(async () => {
    const cached = await cachedTranslation(story).catch(() => undefined);
    if (cached) return cached;

    const translation = await runTranslationWithGlossary(story);
    await AsyncStorage.setItem(cacheKey(story), JSON.stringify({ content, translation })).catch(
      () => undefined,
    );
    return translation;
  }).finally(() => inFlight.delete(jobKey));

  inFlight.set(jobKey, job);
  return job;
}

export async function cachedVideoTranslation(video: Video): Promise<TranslatedVideo | undefined> {
  const json = await AsyncStorage.getItem(`${videoPrefix}${video.id}`);
  if (!json) return undefined;
  const schema = z.object({
    content: z.string(),
    translation: z.object({
      title: z.string(),
      description: z.string(),
      engine: z.enum(['offline', 'online']).optional(),
    }),
  });
  const content = JSON.stringify([video.title, video.description, glossarySignature()]);
  try {
    const saved = schema.parse(JSON.parse(json));
    return saved.content === content ? saved.translation : undefined;
  } catch {
    return undefined;
  }
}

export function translateVideo(video: Video): Promise<TranslatedVideo> {
  const content = JSON.stringify([video.title, video.description, glossarySignature()]);
  return queueOperation(async () => {
    const cached = await cachedVideoTranslation(video).catch(() => undefined);
    if (cached) return cached;

    const out = await runTranslationWithGlossary({
      title: video.title,
      summary: video.description.slice(0, 1200),
      body: '',
    });
    const translation: TranslatedVideo = {
      title: out.title,
      description: out.summary,
      engine: out.engine,
    };
    await AsyncStorage.setItem(
      `${videoPrefix}${video.id}`,
      JSON.stringify({ content, translation }),
    ).catch(() => undefined);
    return translation;
  });
}

export function translateArticleText(
  storyId: string,
  title: string,
  paragraphs: string[],
): Promise<{ title: string; paragraphs: string[]; engine?: TranslationEngine }> {
  const body = paragraphs.join('\n\n');
  const content = JSON.stringify([title, body, glossarySignature()]);
  return queueOperation(async () => {
    const raw = await AsyncStorage.getItem(`${articlePrefix}${storyId}`).catch(() => null);
    if (raw) {
      try {
        const parsed = z
          .object({
            content: z.string(),
            title: z.string(),
            paragraphs: z.array(z.string()),
            engine: z.enum(['offline', 'online']).optional(),
          })
          .parse(JSON.parse(raw));
        if (parsed.content === content) {
          return { title: parsed.title, paragraphs: parsed.paragraphs, engine: parsed.engine };
        }
      } catch {
        // Ignore corrupt cache
      }
    }

    const out = await runTranslationWithGlossary({ title, summary: '', body });
    const translatedParagraphs = out.body
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const result = {
      title: out.title,
      paragraphs: translatedParagraphs.length ? translatedParagraphs : [out.body],
      engine: out.engine,
    };
    await AsyncStorage.setItem(
      `${articlePrefix}${storyId}`,
      JSON.stringify({ content, ...result }),
    ).catch(() => undefined);
    return result;
  });
}

export function clearTranslationCache(saved: Story[]) {
  return queueOperation(async () => {
    const keep = new Set(saved.map(cacheKey));
    const remove = (await AsyncStorage.getAllKeys()).filter(
      (key) =>
        (key.startsWith(prefix) || key.startsWith(videoPrefix) || key.startsWith(articlePrefix)) &&
        !keep.has(key),
    );
    if (remove.length) await AsyncStorage.multiRemove(remove);
  });
}
