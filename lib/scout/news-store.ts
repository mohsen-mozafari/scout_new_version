import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import { parseFeed, rankStories, storySchema, type Story } from './feed';
import { feedProblem, feedText } from './network';
import { useResearch } from './research-store';
import { type Desk } from './sources';

const snapshotSchema = z.object({
  stories: z.array(storySchema),
  updated: z.number().nullable(),
  problem: z.string().optional(),
});
const feedCacheSchema = z.record(z.string(), snapshotSchema);
const savedSchema = z.array(storySchema);
type Snapshot = z.infer<typeof snapshotSchema>;
type DeskState = {
  snapshots: Record<string, Snapshot>;
  items: Story[];
  updated: number | null;
  pending: boolean;
  hydrated: boolean;
  storageError?: boolean;
};
const fresh = (): DeskState => ({
  snapshots: {},
  items: [],
  updated: null,
  pending: false,
  hydrated: false,
});
const key = (desk: Desk) => `scout:feed:${desk}`;
const pending: Partial<Record<Desk, Promise<void>>> = {};
const controllers: Partial<Record<Desk, AbortController>> = {};
const cacheMs = 12 * 60_000;
function compactCache(snapshots: Record<string, Snapshot>) {
  const copy: Record<string, Snapshot> = {};
  let budget = 450_000; // Keep each platform storage row well below Android's cursor limit.
  const lists = new Map<string, Story[]>();
  for (const [name, snapshot] of Object.entries(snapshots)) {
    copy[name] = { ...snapshot, stories: [] };
    lists.set(
      name,
      [...snapshot.stories].sort((a, b) => (b.date ?? 0) - (a.date ?? 0)),
    );
  }
  // Rotate across sources so one long feed cannot crowd out every other publisher.
  while (lists.size && budget > 0) {
    for (const [name, list] of lists) {
      const story = list.shift();
      if (!story) {
        lists.delete(name);
        continue;
      }
      const size = JSON.stringify(story).length;
      if (size <= budget) {
        copy[name].stories.push(story);
        budget -= size;
      }
    }
  }
  return JSON.stringify(copy);
}
function summarize(snapshots: Record<string, Snapshot>) {
  return {
    snapshots,
    items: rankStories(Object.values(snapshots).flatMap((s) => s.stories)),
    updated: Math.max(...Object.values(snapshots).map((s) => s.updated ?? 0), 0) || null,
  };
}
export const useNews = create<{
  space: DeskState;
  youtube: DeskState;
  refresh: (desk: Desk, manual?: boolean) => Promise<void>;
  clear: () => Promise<void>;
}>((set, get) => ({
  space: fresh(),
  youtube: fresh(),
  refresh(desk, manual = false) {
    if (pending[desk]) return pending[desk];
    const controller = new AbortController();
    controllers[desk] = controller;
    const update = (patch: Partial<DeskState>) => {
      if (!controller.signal.aborted) set((state) => ({ [desk]: { ...state[desk], ...patch } }));
    };
    const job = (async () => {
      if (!get()[desk].hydrated) {
        try {
          const saved = await AsyncStorage.getItem(key(desk));
          if (saved) update(summarize(feedCacheSchema.parse(JSON.parse(saved))));
          update({ hydrated: true, storageError: false });
        } catch {
          update({ hydrated: true, storageError: true });
        }
      }
      if (controller.signal.aborted) return;
      const current = get()[desk];
      if (!manual && current.updated && Date.now() - current.updated < cacheMs) return;
      update({ pending: true });
      await useResearch.getState().load();
      const queue = useResearch.getState().getActiveSources(desk);
      const activeNames = new Set(queue.map((source) => source.name));
      const snapshots: Record<string, Snapshot> = {};
      for (const [name, snap] of Object.entries(current.snapshots)) {
        if (activeNames.has(name)) snapshots[name] = snap;
      }
      const worker = async () => {
        while (queue.length && !controller.signal.aborted) {
          const source = queue.shift();
          if (!source?.feed) continue;
          try {
            const xml = await feedText(source.feed, controller.signal);
            const stories = parseFeed(xml, source);
            snapshots[source.name] = { stories, updated: Date.now() };
          } catch (error) {
            snapshots[source.name] = {
              stories: snapshots[source.name]?.stories ?? [],
              updated: snapshots[source.name]?.updated ?? null,
              problem: feedProblem(error),
            };
          }
          if (!controller.signal.aborted) update(summarize({ ...snapshots }));
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      if (!controller.signal.aborted) {
        try {
          await AsyncStorage.setItem(key(desk), compactCache(snapshots));
          update({ storageError: false });
        } catch {
          update({ storageError: true });
        }
      }
    })().finally(() => {
      update({ pending: false });
      delete pending[desk];
      delete controllers[desk];
    });
    pending[desk] = job;
    return job;
  },
  async clear() {
    Object.values(controllers).forEach((controller) => controller.abort());
    await Promise.all(Object.values(pending));
    await AsyncStorage.multiRemove([key('space'), key('youtube')]);
    set({ space: { ...fresh(), hydrated: true }, youtube: { ...fresh(), hydrated: true } });
  },
}));

const savedKey = 'scout:saved';
type SavedState = {
  items: Story[];
  ready: boolean;
  error: boolean;
  load: () => Promise<void>;
  toggle: (story: Story) => Promise<void>;
  merge: (stories: Story[]) => Promise<void>;
  replace: (stories: Story[]) => Promise<void>;
};
let savedJob: Promise<void> | undefined;
let writes = Promise.resolve();
export const useSaved = create<SavedState>((set, get) => ({
  items: [],
  ready: false,
  error: false,
  load() {
    if (get().ready) return Promise.resolve();
    savedJob ??= (async () => {
      try {
        const json = await AsyncStorage.getItem(savedKey);
        set({ items: json ? savedSchema.parse(JSON.parse(json)) : [], ready: true, error: false });
      } catch {
        set({ error: true });
      }
    })().finally(() => {
      savedJob = undefined;
    });
    return savedJob;
  },
  toggle(story) {
    const operation = writes.then(async () => {
      await get().load();
      const { items, ready } = get();
      if (!ready) throw new Error('Could not open saved stories.');
      const next = items.some((s) => s.id === story.id)
        ? items.filter((s) => s.id !== story.id)
        : [story, ...items];
      await AsyncStorage.setItem(savedKey, JSON.stringify(next));
      set({ items: next });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
  merge(incoming) {
    const operation = writes.then(async () => {
      await get().load();
      const { items } = get();
      const existing = new Set(items.map((s) => s.id));
      const added = incoming.filter((s) => !existing.has(s.id));
      if (!added.length) return;
      const next = [...added, ...items];
      await AsyncStorage.setItem(savedKey, JSON.stringify(next));
      set({ items: next });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
  replace(incoming) {
    const operation = writes.then(async () => {
      await get().load();
      await AsyncStorage.setItem(savedKey, JSON.stringify(incoming));
      set({ items: incoming, ready: true, error: false });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
}));
