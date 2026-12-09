import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import { storySchema, type Story } from './feed';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';
import { defaultOptions, type Options, type Video } from './youtube';
import {
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  todayKey,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastSearchSession,
  type ResearchProject,
  type ThemeMode,
  type TimestampNote,
} from './research-utils';

export {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  buildDailyBriefing,
  clusterStories,
  computeViewVelocity,
  extractArticleFromHtml,
  formatProjectMarkdown,
  formatStoryBrief,
  formatTimestamp,
  formatVideoBrief,
  matchingKeywords,
  normalizeCustomFeedInput,
  parseTimestampInput,
  protectGlossaryTerms,
  restoreGlossaryTerms,
  todayKey,
  type ClusteredStory,
  type DailyBriefing,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastSearchSession,
  type ProductionTag,
  type QuotaTracker,
  type ResearchProject,
  type SavedSearch,
  type ThemeMode,
  type TimestampNote,
  type ViewVelocity,
} from './research-utils';

function mergeUniqueStrings(a: string[], b: string[], limit?: number) {
  const merged = [...new Set([...a, ...b])];
  return limit ? merged.slice(0, limit) : merged;
}

const STORAGE_KEY = 'scout:research:v1';
const MAX_READ_IDS = 800;
const MAX_HISTORY = 15;

const customSourceSchema = z.object({
  name: z.string().min(1),
  official: z.boolean(),
  site: z.string().min(1),
  feed: z.string().min(1),
  relevance: z.boolean().optional(),
});

const optionsSchema = z.object({
  order: z.enum(['relevance', 'date', 'viewCount', 'rating']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
  definition: z.enum(['any', 'high']).optional(),
  caption: z.enum(['any', 'closedCaption']).optional(),
  eventType: z.enum(['any', 'live', 'upcoming']).optional(),
  language: z.enum(['', 'en', 'fa']).optional(),
});

const videoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  channel: z.string(),
  channelId: z.string().optional(),
  date: z.string().optional(),
  image: z.string().optional(),
  duration: z.string().optional(),
  isHd: z.boolean().optional(),
  hasCaptions: z.boolean().optional(),
  liveStatus: z.enum(['live', 'upcoming']).optional(),
  stats: z.array(
    z.object({
      label: z.string(),
      count: z.string(),
    }),
  ),
});

const annotationSchema = z.object({
  tag: z.enum(PRODUCTION_TAGS).optional(),
  note: z.string().optional(),
});

const projectSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().optional(),
  storyIds: z.array(z.string()).default([]),
  videoIds: z.array(z.string()).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const glossarySchema = z.object({
  id: z.string(),
  source: z.string().min(1),
  target: z.string().min(1),
});

const timestampNoteSchema = z.object({
  id: z.string(),
  seconds: z.number(),
  text: z.string(),
  createdAt: z.number(),
});

const quotaSchema = z.object({
  date: z.string(),
  used: z.number(),
});

const persistedSchema = z.object({
  readIds: z.array(z.string()).default([]),
  disabledSources: z
    .object({
      space: z.array(z.string()).default([]),
      youtube: z.array(z.string()).default([]),
    })
    .default({ space: [], youtube: [] }),
  customSources: z
    .object({
      space: z.array(customSourceSchema).default([]),
      youtube: z.array(customSourceSchema).default([]),
    })
    .default({ space: [], youtube: [] }),
  watchlist: z.array(z.string()).default([]),
  searchHistory: z.array(z.string()).default([]),
  savedSearches: z
    .array(
      z.object({
        id: z.string(),
        query: z.string(),
        options: optionsSchema,
      }),
    )
    .default([]),
  lastSearch: z
    .object({
      query: z.string(),
      options: optionsSchema,
      items: z.array(videoSchema),
      next: z.string().optional(),
      savedAt: z.number(),
    })
    .nullable()
    .default(null),
  savedVideos: z.array(videoSchema).default([]),
  annotations: z.record(z.string(), annotationSchema).default({}),
  projects: z.array(projectSchema).default([]),
  glossary: z.array(glossarySchema).default(DEFAULT_GLOSSARY),
  timestampNotes: z.record(z.string(), z.array(timestampNoteSchema)).default({}),
  quota: quotaSchema.default({ date: todayKey(), used: 0 }),
  themeMode: z.enum(['cosmic', 'obsidian']).default('cosmic'),
  dailyReminderEnabled: z.boolean().default(false),
  dailyReminderHour: z.number().int().min(0).max(23).default(9),
  watchlistAlertsEnabled: z.boolean().default(false),
});

type Persisted = z.infer<typeof persistedSchema>;

const emptyPersisted: Persisted = {
  readIds: [],
  disabledSources: { space: [], youtube: [] },
  customSources: { space: [], youtube: [] },
  watchlist: [],
  searchHistory: [],
  savedSearches: [],
  lastSearch: null,
  savedVideos: [],
  annotations: {},
  projects: [],
  glossary: DEFAULT_GLOSSARY,
  timestampNotes: {},
  quota: { date: todayKey(), used: 0 },
  themeMode: 'cosmic',
  dailyReminderEnabled: false,
  dailyReminderHour: 9,
  watchlistAlertsEnabled: false,
};

const backupSchema = persistedSchema.extend({
  version: z.literal(1).default(1),
  exportedAt: z.number().optional(),
  savedStories: z.array(storySchema).default([]),
});

type ResearchStore = Persisted & {
  ready: boolean;
  load: () => Promise<void>;
  markRead: (id: string) => void;
  toggleRead: (id: string) => void;
  markAllRead: (ids: string[]) => void;
  toggleSourceEnabled: (desk: Desk, name: string) => void;
  addCustomSource: (desk: Desk, source: Source) => void;
  removeCustomSource: (desk: Desk, name: string) => void;
  getAllSources: (desk: Desk) => Source[];
  getActiveSources: (desk: Desk) => Source[];
  addKeyword: (keyword: string) => void;
  removeKeyword: (keyword: string) => void;
  pushSearchHistory: (query: string) => void;
  removeSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  saveSearch: (query: string, options: Options) => void;
  removeSavedSearch: (id: string) => void;
  setLastSearch: (session: LastSearchSession | null) => void;
  toggleSavedVideo: (video: Video) => void;
  setAnnotation: (key: string, patch: ItemAnnotation) => void;
  createProject: (name: string, description?: string) => ResearchProject;
  deleteProject: (projectId: string) => void;
  toggleItemInProject: (projectId: string, kind: 'story' | 'video', itemId: string) => void;
  addGlossaryEntry: (source: string, target: string) => void;
  removeGlossaryEntry: (id: string) => void;
  resetGlossary: () => void;
  addTimestampNote: (videoId: string, seconds: number, text: string) => void;
  removeTimestampNote: (videoId: string, noteId: string) => void;
  recordQuotaUsage: (units: number) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setDailyReminderEnabled: (enabled: boolean) => void;
  setDailyReminderHour: (hour: number) => void;
  setWatchlistAlertsEnabled: (enabled: boolean) => void;
  toggleStoryQuote: (storyId: string, quote: string) => void;
  exportBackup: (savedStories: Story[]) => string;
  importBackup: (raw: string, mode?: 'merge' | 'replace') => Promise<Story[]>;
};

let loadJob: Promise<void> | undefined;
let persistQueue: Promise<void> = Promise.resolve();
let mutatedBeforeReady = false;

function persist(state: ResearchStore) {
  if (!state.ready) {
    mutatedBeforeReady = true;
    return;
  }
  const payload: Persisted = {
    readIds: state.readIds,
    disabledSources: state.disabledSources,
    customSources: state.customSources,
    watchlist: state.watchlist,
    searchHistory: state.searchHistory,
    savedSearches: state.savedSearches,
    lastSearch: state.lastSearch,
    savedVideos: state.savedVideos,
    annotations: state.annotations,
    projects: state.projects,
    glossary: state.glossary,
    timestampNotes: state.timestampNotes,
    quota: state.quota,
    themeMode: state.themeMode,
    dailyReminderEnabled: state.dailyReminderEnabled,
    dailyReminderHour: state.dailyReminderHour,
    watchlistAlertsEnabled: state.watchlistAlertsEnabled,
  };
  const serialized = JSON.stringify(payload);
  persistQueue = persistQueue
    .then(() => AsyncStorage.setItem(STORAGE_KEY, serialized))
    .catch(() => undefined);
}

export const useResearch = create<ResearchStore>((set, get) => ({
  ...emptyPersisted,
  ready: false,

  load() {
    if (get().ready) return Promise.resolve();
    loadJob ??= (async () => {
      try {
        const json = await AsyncStorage.getItem(STORAGE_KEY);
        if (json) {
          const parsed = persistedSchema.parse(JSON.parse(json));
          const today = todayKey();
          const quota = parsed.quota.date === today ? parsed.quota : { date: today, used: 0 };
          if (mutatedBeforeReady) {
            // Merge any mutations made during startup hydration without overwriting persisted data
            const cur = get();
            const mergedVideoIds = new Set(cur.savedVideos.map((v) => v.id));
            const mergedProjectIds = new Set(cur.projects.map((p) => p.id));
            set({
              ...parsed,
              quota: { date: today, used: Math.max(quota.used, cur.quota.used) },
              readIds: mergeUniqueStrings(cur.readIds, parsed.readIds, MAX_READ_IDS),
              watchlist: mergeUniqueStrings(cur.watchlist, parsed.watchlist, 30),
              searchHistory: mergeUniqueStrings(cur.searchHistory, parsed.searchHistory, MAX_HISTORY),
              savedVideos: [
                ...cur.savedVideos,
                ...parsed.savedVideos.filter((v) => !mergedVideoIds.has(v.id)),
              ],
              projects: [
                ...cur.projects,
                ...parsed.projects.filter((p) => !mergedProjectIds.has(p.id)),
              ],
              annotations: { ...parsed.annotations, ...cur.annotations },
              ready: true,
            });
            mutatedBeforeReady = false;
            persist(get());
          } else {
            set({ ...parsed, quota, ready: true });
          }
        } else {
          set({ ready: true });
          if (mutatedBeforeReady) {
            mutatedBeforeReady = false;
            persist(get());
          }
        }
      } catch {
        set({ ready: true });
      }
    })().finally(() => {
      loadJob = undefined;
    });
    return loadJob;
  },

  markRead(id) {
    const current = get().readIds;
    if (current.includes(id)) return;
    const next = [id, ...current].slice(0, MAX_READ_IDS);
    set({ readIds: next });
    persist(get());
  },

  toggleRead(id) {
    const current = get().readIds;
    const next = current.includes(id)
      ? current.filter((item) => item !== id)
      : [id, ...current].slice(0, MAX_READ_IDS);
    set({ readIds: next });
    persist(get());
  },

  markAllRead(ids) {
    if (!ids.length) return;
    const existing = new Set(get().readIds);
    const merged = [...ids.filter((id) => !existing.has(id)), ...get().readIds].slice(
      0,
      MAX_READ_IDS,
    );
    set({ readIds: merged });
    persist(get());
  },

  toggleSourceEnabled(desk, name) {
    const current = get().disabledSources[desk];
    const nextDesk = current.includes(name)
      ? current.filter((item) => item !== name)
      : [...current, name];
    set({
      disabledSources: {
        ...get().disabledSources,
        [desk]: nextDesk,
      },
    });
    persist(get());
  },

  addCustomSource(desk, source) {
    const existing = get().customSources[desk].filter(
      (item) => item.name.toLowerCase() !== source.name.toLowerCase(),
    );
    set({
      customSources: {
        ...get().customSources,
        [desk]: [...existing, source],
      },
    });
    persist(get());
  },

  removeCustomSource(desk, name) {
    set({
      customSources: {
        ...get().customSources,
        [desk]: get().customSources[desk].filter((item) => item.name !== name),
      },
      disabledSources: {
        ...get().disabledSources,
        [desk]: get().disabledSources[desk].filter((item) => item !== name),
      },
    });
    persist(get());
  },

  getAllSources(desk) {
    return [...sources[desk], ...get().customSources[desk]];
  },

  getActiveSources(desk) {
    const disabled = new Set(get().disabledSources[desk]);
    return [...sources[desk], ...get().customSources[desk]].filter(
      (source) => Boolean(source.feed) && !disabled.has(source.name),
    );
  },

  addKeyword(keyword) {
    const clean = keyword.trim();
    if (!clean) return;
    const exists = get().watchlist.some((w) => w.toLowerCase() === clean.toLowerCase());
    if (exists) return;
    set({ watchlist: [clean, ...get().watchlist].slice(0, 30) });
    persist(get());
  },

  removeKeyword(keyword) {
    set({ watchlist: get().watchlist.filter((w) => w !== keyword) });
    persist(get());
  },

  pushSearchHistory(query) {
    const clean = query.trim();
    if (!clean) return;
    const filtered = get().searchHistory.filter((q) => q.toLowerCase() !== clean.toLowerCase());
    set({ searchHistory: [clean, ...filtered].slice(0, MAX_HISTORY) });
    persist(get());
  },

  removeSearchHistory(query) {
    set({ searchHistory: get().searchHistory.filter((q) => q !== query) });
    persist(get());
  },

  clearSearchHistory() {
    set({ searchHistory: [] });
    persist(get());
  },

  saveSearch(query, options) {
    const clean = query.trim();
    if (!clean) return;
    const id = `${clean.toLowerCase()}|${options.order}|${options.duration}|${options.days}`;
    const existing = get().savedSearches.filter((s) => s.id !== id);
    set({
      savedSearches: [{ id, query: clean, options: { ...defaultOptions, ...options } }, ...existing],
    });
    persist(get());
  },

  removeSavedSearch(id) {
    set({ savedSearches: get().savedSearches.filter((s) => s.id !== id) });
    persist(get());
  },

  setLastSearch(session) {
    set({ lastSearch: session });
    persist(get());
  },

  toggleSavedVideo(video) {
    const exists = get().savedVideos.some((v) => v.id === video.id);
    const next = exists
      ? get().savedVideos.filter((v) => v.id !== video.id)
      : [video, ...get().savedVideos];
    set({ savedVideos: next });
    persist(get());
  },

  setAnnotation(key, patch) {
    const prev = get().annotations[key] ?? {};
    const merged: ItemAnnotation = { ...prev, ...patch };
    if (!merged.tag) delete merged.tag;
    if (!merged.note?.trim()) delete merged.note;
    const next = { ...get().annotations };
    if (!merged.tag && !merged.note) {
      delete next[key];
    } else {
      next[key] = merged;
    }
    set({ annotations: next });
    persist(get());
  },

  createProject(name, description) {
    const now = Date.now();
    const project: ResearchProject = {
      id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      description: description?.trim() || undefined,
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    };
    set({ projects: [project, ...get().projects] });
    persist(get());
    return project;
  },

  deleteProject(projectId) {
    set({ projects: get().projects.filter((p) => p.id !== projectId) });
    persist(get());
  },

  toggleItemInProject(projectId, kind, itemId) {
    const next = get().projects.map((p) => {
      if (p.id !== projectId) return p;
      const listKey = kind === 'story' ? 'storyIds' : 'videoIds';
      const exists = p[listKey].includes(itemId);
      return {
        ...p,
        [listKey]: exists ? p[listKey].filter((id) => id !== itemId) : [itemId, ...p[listKey]],
        updatedAt: Date.now(),
      };
    });
    set({ projects: next });
    persist(get());
  },

  addGlossaryEntry(source, target) {
    const cleanSource = source.trim();
    const cleanTarget = target.trim();
    if (!cleanSource || !cleanTarget) return;
    const existing = get().glossary.filter(
      (g) => g.source.toLowerCase() !== cleanSource.toLowerCase(),
    );
    const entry: GlossaryEntry = {
      id: `gloss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source: cleanSource,
      target: cleanTarget,
    };
    set({ glossary: [entry, ...existing].slice(0, 80) });
    persist(get());
  },

  removeGlossaryEntry(id) {
    set({ glossary: get().glossary.filter((g) => g.id !== id) });
    persist(get());
  },

  resetGlossary() {
    set({ glossary: DEFAULT_GLOSSARY });
    persist(get());
  },

  addTimestampNote(videoId, seconds, text) {
    const clean = text.trim();
    if (!clean) return;
    const note: TimestampNote = {
      id: `ts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      seconds: Math.max(0, Math.floor(seconds)),
      text: clean,
      createdAt: Date.now(),
    };
    const existing = get().timestampNotes[videoId] ?? [];
    const sorted = [...existing, note].sort((a, b) => a.seconds - b.seconds);
    set({
      timestampNotes: {
        ...get().timestampNotes,
        [videoId]: sorted,
      },
    });
    persist(get());
  },

  removeTimestampNote(videoId, noteId) {
    const existing = get().timestampNotes[videoId] ?? [];
    const filtered = existing.filter((n) => n.id !== noteId);
    const next = { ...get().timestampNotes };
    if (filtered.length) next[videoId] = filtered;
    else delete next[videoId];
    set({ timestampNotes: next });
    persist(get());
  },

  recordQuotaUsage(units) {
    const today = todayKey();
    const current = get().quota;
    const used = (current.date === today ? current.used : 0) + Math.max(0, Math.round(units));
    set({ quota: { date: today, used } });
    persist(get());
  },

  setThemeMode(themeMode) {
    set({ themeMode });
    persist(get());
  },

  setDailyReminderEnabled(dailyReminderEnabled) {
    set({ dailyReminderEnabled });
    persist(get());
  },

  setDailyReminderHour(hour) {
    const clamped = Math.max(0, Math.min(23, Math.trunc(hour)));
    set({ dailyReminderHour: clamped });
    persist(get());
  },

  setWatchlistAlertsEnabled(watchlistAlertsEnabled) {
    set({ watchlistAlertsEnabled });
    persist(get());
  },

  toggleStoryQuote(storyId, quote) {
    const clean = quote.trim();
    if (!clean) return;
    const itemKey = `story:${storyId}`;
    const existing = get().annotations[itemKey];
    const currentNote = existing?.note ?? '';
    const line = `> ${clean}`;
    const lines = currentNote ? currentNote.split('\n\n') : [];
    const hasLine = lines.includes(line);
    const nextLines = hasLine ? lines.filter((l) => l !== line) : [...lines, line];
    const nextNote = nextLines.join('\n\n').trim();
    const nextAnn: ItemAnnotation = {
      tag: existing?.tag,
      note: nextNote || undefined,
    };
    const nextMap = { ...get().annotations };
    if (nextAnn.tag || nextAnn.note) {
      nextMap[itemKey] = nextAnn;
    } else {
      delete nextMap[itemKey];
    }
    set({ annotations: nextMap });
    persist(get());
  },

  exportBackup(savedStories) {
    const state = get();
    return JSON.stringify(
      {
        version: 1,
        exportedAt: Date.now(),
        savedStories,
        savedVideos: state.savedVideos,
        annotations: state.annotations,
        watchlist: state.watchlist,
        disabledSources: state.disabledSources,
        customSources: state.customSources,
        savedSearches: state.savedSearches,
        searchHistory: state.searchHistory,
        readIds: state.readIds,
        lastSearch: state.lastSearch,
        projects: state.projects,
        glossary: state.glossary,
        timestampNotes: state.timestampNotes,
      },
      null,
      2,
    );
  },

  async importBackup(raw, mode = 'merge') {
    const parsed = backupSchema.parse(JSON.parse(raw));
    if (mode === 'replace') {
      set({
        readIds: parsed.readIds.slice(0, MAX_READ_IDS),
        disabledSources: parsed.disabledSources,
        customSources: parsed.customSources,
        watchlist: parsed.watchlist.slice(0, 30),
        searchHistory: parsed.searchHistory.slice(0, MAX_HISTORY),
        savedSearches: parsed.savedSearches,
        lastSearch: parsed.lastSearch,
        savedVideos: parsed.savedVideos,
        annotations: parsed.annotations,
        projects: parsed.projects,
        glossary: parsed.glossary.length ? parsed.glossary : DEFAULT_GLOSSARY,
        timestampNotes: parsed.timestampNotes,
      });
      persist(get());
      return parsed.savedStories;
    }
    const current = get();
    const videoIds = new Set(current.savedVideos.map((v) => v.id));
    const mergedVideos = [
      ...current.savedVideos,
      ...parsed.savedVideos.filter((v) => !videoIds.has(v.id)),
    ];
    const mergeCustom = (desk: Desk) => {
      const names = new Set(current.customSources[desk].map((s) => s.name.toLowerCase()));
      return [
        ...current.customSources[desk],
        ...parsed.customSources[desk].filter((s) => !names.has(s.name.toLowerCase())),
      ];
    };
    const searchIds = new Set(current.savedSearches.map((s) => s.id));
    const mergedSavedSearches = [
      ...current.savedSearches,
      ...parsed.savedSearches.filter((s) => !searchIds.has(s.id)),
    ];
    const projectIds = new Set(current.projects.map((p) => p.id));
    const mergedProjects = [
      ...current.projects,
      ...parsed.projects.filter((p) => !projectIds.has(p.id)),
    ];
    const glossSources = new Set(current.glossary.map((g) => g.source.toLowerCase()));
    const mergedGlossary = [
      ...current.glossary,
      ...parsed.glossary.filter((g) => !glossSources.has(g.source.toLowerCase())),
    ];
    const mergedNotes: Record<string, TimestampNote[]> = { ...parsed.timestampNotes };
    for (const [vid, notes] of Object.entries(current.timestampNotes)) {
      const existingIds = new Set((mergedNotes[vid] ?? []).map((n) => n.id));
      mergedNotes[vid] = [...(mergedNotes[vid] ?? []), ...notes.filter((n) => !existingIds.has(n.id))].sort(
        (a, b) => a.seconds - b.seconds,
      );
    }

    set({
      readIds: mergeUniqueStrings(parsed.readIds, current.readIds, MAX_READ_IDS),
      disabledSources: {
        space: mergeUniqueStrings(parsed.disabledSources.space, current.disabledSources.space),
        youtube: mergeUniqueStrings(parsed.disabledSources.youtube, current.disabledSources.youtube),
      },
      customSources: {
        space: mergeCustom('space'),
        youtube: mergeCustom('youtube'),
      },
      watchlist: mergeUniqueStrings(parsed.watchlist, current.watchlist, 30),
      searchHistory: mergeUniqueStrings(parsed.searchHistory, current.searchHistory, MAX_HISTORY),
      savedSearches: mergedSavedSearches,
      savedVideos: mergedVideos,
      annotations: { ...parsed.annotations, ...current.annotations },
      projects: mergedProjects,
      glossary: mergedGlossary,
      timestampNotes: mergedNotes,
    });
    persist(get());
    return parsed.savedStories;
  },
}));

export function getCustomTrustedHosts(): string[] {
  const { customSources } = useResearch.getState();
  const hosts: string[] = [];
  for (const list of Object.values(customSources)) {
    for (const source of list) {
      for (const entry of [source.site, source.feed]) {
        if (!entry) continue;
        try {
          hosts.push(new URL(entry).hostname.replace(/^www\./, '').toLowerCase());
        } catch {
          // Ignore malformed host
        }
      }
    }
  }
  return hosts;
}
