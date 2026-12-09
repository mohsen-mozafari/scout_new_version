import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import {
  Bell,
  Bookmark,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderKanban,
  FolderPlus,
  HardDriveDownload,
  KeyRound,
  Languages,
  Plus,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { setLocal } from '@biltme/notifications-expo';
import { Input, Label, PressableFeedback, Skeleton, Switch, TextField } from 'heroui-native';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import {
  Action,
  Choices,
  Empty,
  ErrorText,
  openLink,
  prettyDate,
  SearchBar,
  ui,
} from '@/components/scout/DeskUI';
import { NewsCard } from '@/components/scout/NewsCard';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import {
  formatProjectMarkdown,
  formatVideoBrief,
  PRODUCTION_TAGS,
  todayKey,
  useResearch,
  type ProductionTag,
} from '@/lib/scout/research-store';
import {
  downloadProjectOfflinePack,
  formatBytes,
  getStorageReport,
  runStorageMaintenance,
  type StorageReport,
} from '@/lib/scout/storage-manager';
import {
  clearTranslationCache,
  nativeOfflineAvailable,
  useModel,
  type TranslationMode,
} from '@/lib/scout/translation';
import {
  GEMINI_MODELS,
  useGeminiConnection,
  type GeminiModelId,
} from '@/lib/scout/gemini-connection';
import { apiProblem, clearVideoCache, invalidKey, testKey, type Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

type LibraryEntry =
  | { kind: 'story'; key: string; story: Story }
  | { kind: 'video'; key: string; video: Video };

type SectionView = 'saved' | 'projects' | 'settings';
type FilterTab = 'all' | 'stories' | 'videos';
type SettingsPanelKey = 'translation' | 'api' | 'gemini' | 'reminder' | 'backup' | 'storage';

const translationModes: { label: string; value: TranslationMode }[] = [
  { label: 'Auto (Offline + Online)', value: 'auto' },
  { label: 'Online', value: 'online' },
  ...(nativeOfflineAvailable ? [{ label: 'Offline only', value: 'offline' as const }] : []),
];

const libraryKeyExtractor = (entry: LibraryEntry) => entry.key;

function ListGap() {
  return <View style={{ height: 14 }} />;
}

function AccordionCard({
  heading,
  icon,
  badge,
  tone = 'accent',
  expanded,
  onToggle,
  children,
}: {
  heading: string;
  icon: ReactNode;
  badge?: string;
  tone?: 'accent' | 'live' | 'amber' | 'neutral';
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const pillStyle =
    tone === 'live'
      ? styles.statusPillLive
      : tone === 'amber'
        ? styles.statusPillAmber
        : tone === 'neutral'
          ? styles.statusPillNeutral
          : styles.statusPill;
  const textStyle =
    tone === 'live'
      ? styles.statusTextLive
      : tone === 'amber'
        ? styles.statusTextAmber
        : tone === 'neutral'
          ? styles.statusTextNeutral
          : styles.statusText;

  return (
    <View style={[styles.accordionCard, expanded && styles.accordionCardOpen]}>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          onToggle();
        }}
        style={styles.accordionHeader}
      >
        <View style={styles.heading}>
          {icon}
          <Text numberOfLines={1} style={styles.accordionTitle}>
            {heading}
          </Text>
        </View>
        <View style={styles.accordionRight}>
          {!!badge && (
            <View style={pillStyle}>
              <Text accessibilityLiveRegion="polite" numberOfLines={1} style={textStyle}>
                {badge}
              </Text>
            </View>
          )}
          {expanded ? (
            <ChevronUp size={16} color={ink.accent} strokeWidth={2} />
          ) : (
            <ChevronDown size={16} color={ink.quiet} strokeWidth={2} />
          )}
        </View>
      </PressableFeedback>
      {expanded && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.accordionBody}>
          {children}
        </Animated.View>
      )}
    </View>
  );
}

export default function Library() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<LibraryEntry>>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [section, setSection] = useState<SectionView>('saved');
  const [openSetting, setOpenSetting] = useState<SettingsPanelKey | null>('translation');

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, [navigation]);

  const { items, ready, error: savedError, load, merge, replace: replaceStories } = useSaved();
  const { status, mode, problem, check, download, setMode } = useModel();
  const { configured, status: connection, initialize, mark, remove, replace } = useConnection();
  const {
    hasKey: geminiConfigured,
    model: geminiModel,
    dailyCount: geminiDailyCount,
    saveKey: saveGeminiApiKey,
    clearKey: clearGeminiApiKey,
    setModel: setGeminiModelPref,
    testKey: testGeminiApiKey,
    resetDailyCount: resetGeminiDailyCount,
  } = useGeminiConnection();
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiBusy, setGeminiBusy] = useState<'save' | 'test' | 'remove' | null>(null);
  const [geminiFeedback, setGeminiFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const geminiAction = useCallback(
    async (kind: 'save' | 'test' | 'remove') => {
      setGeminiFeedback(null);
      setGeminiBusy(kind);
      try {
        if (kind === 'save') {
          const saved = await saveGeminiApiKey(geminiKeyInput);
          setGeminiKeyInput('');
          setGeminiFeedback(
            saved
              ? { ok: true, text: 'کلید Google Gemini به صورت محلی ذخیره شد.' }
              : { ok: false, text: 'کلیدی وارد نشد.' },
          );
        } else if (kind === 'remove') {
          await clearGeminiApiKey();
          setGeminiKeyInput('');
          setGeminiFeedback({ ok: true, text: 'کلید Google Gemini حذف شد.' });
        } else {
          const { readGeminiKey } = await import('@/lib/scout/gemini-connection');
          const active = geminiKeyInput.trim() || (await readGeminiKey()) || '';
          const res = await testGeminiApiKey(active, geminiModel);
          setGeminiFeedback({ ok: res.ok, text: res.message });
        }
      } catch (err) {
        setGeminiFeedback({
          ok: false,
          text: err instanceof Error ? err.message : 'عملیات Gemini با خطا مواجه شد.',
        });
      } finally {
        setGeminiBusy(null);
      }
    },
    [clearGeminiApiKey, geminiKeyInput, geminiModel, saveGeminiApiKey, testGeminiApiKey],
  );
  const spaceAt = useNews((s) => s.space.updated);
  const youtubeAt = useNews((s) => s.youtube.updated);
  const clearFeed = useNews((s) => s.clear);

  const loadResearch = useResearch((s) => s.load);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const projects = useResearch((s) => s.projects);
  const createProject = useResearch((s) => s.createProject);
  const deleteProject = useResearch((s) => s.deleteProject);
  const glossary = useResearch((s) => s.glossary);
  const addGlossaryEntry = useResearch((s) => s.addGlossaryEntry);
  const removeGlossaryEntry = useResearch((s) => s.removeGlossaryEntry);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const quota = useResearch((s) => s.quota);
  const dailyReminderEnabled = useResearch((s) => s.dailyReminderEnabled);
  const setDailyReminderEnabled = useResearch((s) => s.setDailyReminderEnabled);
  const reminderHour = useResearch((s) => s.dailyReminderHour);
  const setDailyReminderHour = useResearch((s) => s.setDailyReminderHour);
  const exportBackup = useResearch((s) => s.exportBackup);
  const importBackup = useResearch((s) => s.importBackup);

  const [libQuery, setLibQuery] = useState('');
  const [libTab, setLibTab] = useState<FilterTab>('all');
  const [tagFilter, setTagFilter] = useState<'' | ProductionTag>('');
  const [projectFilter, setProjectFilter] = useState('');
  const [showSavedFilters, setShowSavedFilters] = useState(false);
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [copiedVideoId, setCopiedVideoId] = useState('');
  const [projectPickerItem, setProjectPickerItem] = useState<{
    kind: 'story' | 'video';
    itemId: string;
    itemTitle: string;
  } | null>(null);

  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [copiedProjectId, setCopiedProjectId] = useState('');
  const [packingProjectId, setPackingProjectId] = useState('');
  const [packProgress, setPackProgress] = useState('');

  const [glossarySource, setGlossarySource] = useState('');
  const [glossaryTarget, setGlossaryTarget] = useState('');

  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [cacheState, setCacheState] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [storageReport, setStorageReport] = useState<StorageReport | null>(null);
  const [resourcesError, setResourcesError] = useState('');

  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');

  const refreshStorageReport = useCallback(() => {
    void getStorageReport()
      .then((report) => setStorageReport(report))
      .catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      void loadResearch();
      void check();
      refreshStorageReport();
      void initialize().catch(() => {
        setKeyError('Could not read the saved key.');
      });
    }, [load, loadResearch, check, initialize, refreshStorageReport]),
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === projectFilter) ?? null,
    [projects, projectFilter],
  );

  const entries = useMemo<LibraryEntry[]>(() => {
    const q = libQuery.trim().toLowerCase();
    const result: LibraryEntry[] = [];

    if (libTab === 'all' || libTab === 'stories') {
      for (const story of items) {
        const itemKey = `story:${story.id}`;
        if (activeProject && !activeProject.storyIds.includes(story.id)) continue;
        const ann = annotations[itemKey];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${story.title} ${story.summary} ${story.source} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'story', key: itemKey, story });
      }
    }

    if (libTab === 'all' || libTab === 'videos') {
      for (const video of savedVideos) {
        const itemKey = `video:${video.id}`;
        if (activeProject && !activeProject.videoIds.includes(video.id)) continue;
        const ann = annotations[itemKey];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${video.title} ${video.channel} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'video', key: itemKey, video });
      }
    }

    return result;
  }, [items, savedVideos, annotations, libTab, tagFilter, libQuery, activeProject]);

  const doDownload = (repair = false) => {
    void download(repair).catch(() => undefined);
  };

  const handleCreateProject = () => {
    const clean = newProjectTitle.trim();
    if (!clean) return;
    createProject(clean);
    setNewProjectTitle('');
  };

  const handleExportProject = async (projectId: string, share = false) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const projectStories = items.filter((s) => project.storyIds.includes(s.id));
    const projectVideos = savedVideos.filter((v) => project.videoIds.includes(v.id));
    const md = formatProjectMarkdown({
      project,
      stories: projectStories,
      videos: projectVideos,
      annotations,
      timestampNotes,
    });
    try {
      await Clipboard.setStringAsync(md);
      if (share && Platform.OS !== 'web') {
        await Share.share({ message: md, title: project.name }).catch(() => undefined);
      }
        setCopiedProjectId(projectId);
      setTimeout(() => setCopiedProjectId(''), 2200);
    } catch {
      setPackProgress('Could not copy project Markdown to clipboard.');
    }
  };

  const handleAddGlossary = () => {
    const src = glossarySource.trim();
    const tgt = glossaryTarget.trim();
    if (!src || !tgt) return;
    addGlossaryEntry(src, tgt);
    setGlossarySource('');
    setGlossaryTarget('');
  };

  const handleExportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    try {
      const json = exportBackup(items);
      await Clipboard.setStringAsync(json);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `mohsen-scout-backup-${todayKey()}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
        setBackupMessage('Backup file downloaded & copied to clipboard.');
      } else {
        await Share.share({ message: json, title: 'MOHSEN SCOUT Backup' }).catch(() => undefined);
        setBackupMessage('Backup JSON shared & copied to clipboard.');
      }
      } catch {
      setBackupError('Could not export backup.');
    }
  };

  const handlePackProject = async (projectId: string) => {
    if (packingProjectId) return;
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const projectStories = items.filter((s) => project.storyIds.includes(s.id));
    if (!projectStories.length) {
      setPackProgress('Link at least one story to download an offline pack.');
      return;
    }
    setPackingProjectId(projectId);
    setPackProgress(`Packing 0/${projectStories.length}...`);
    try {
      const result = await downloadProjectOfflinePack(projectStories, (progress) => {
        setPackProgress(`Packing ${progress.done}/${progress.total}...`);
      });
      const ok = result.total - result.failed;
      const transNote =
        result.failedTranslations > 0
          ? ` (${result.failedTranslations} ${
              result.failedTranslations === 1 ? 'translation' : 'translations'
            } skipped)`
          : '';
      setPackProgress(
        `Offline pack ready: ${ok}/${result.total} articles cached offline${transNote}.`,
      );
        refreshStorageReport();
    } catch {
      setPackProgress('Could not finish downloading the offline pack.');
    } finally {
      setPackingProjectId('');
    }
  };

  const handleImportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    if (!importDraft.trim()) {
      setBackupError('Paste a backup JSON first.');
      return;
    }
    try {
      const restoredStories = await importBackup(importDraft.trim(), importMode);
      if (importMode === 'replace') {
        await replaceStories(restoredStories);
      } else if (restoredStories.length) {
        await merge(restoredStories);
      }
      setImportDraft('');
      setShowImport(false);
      refreshStorageReport();
        setBackupMessage(
        importMode === 'replace'
          ? 'Backup restored (replaced previous data).'
          : 'Backup imported and merged safely.',
      );
    } catch {
      setBackupError('Invalid backup JSON. Check the pasted text and try again.');
    }
  };

  const handleOptimizeStorage = async () => {
    if (optimizing) return;
    setOptimizing(true);
    setCacheState('');
    try {
      const res = await runStorageMaintenance({ force: true });
      refreshStorageReport();
        setCacheState(
        res.removedKeys > 0
          ? `Optimized database: pruned ${res.removedKeys} stale cache ${
              res.removedKeys === 1 ? 'entry' : 'entries'
            } (${formatBytes(res.freedBytes)} freed).`
          : 'Database is already clean and optimized.',
      );
    } catch {
      setCacheState('Could not optimize storage.');
    } finally {
      setOptimizing(false);
    }
  };

  const syncDailyReminder = async (enabled: boolean, hour: number) => {
    setReminderMessage('');
    setDailyReminderHour(hour);
    setDailyReminderEnabled(enabled);
    if (Platform.OS === 'web') {
      setReminderMessage(enabled ? 'Reminder saved (fires on mobile devices).' : 'Reminder off.');
      return;
    }
    try {
      if (enabled) {
        await setLocal('Daily Briefing', [
          {
            id: 'daily-briefing',
            title: 'MOHSEN SCOUT — Daily Briefing',
            body: 'Check the latest Space News, YouTube updates, and Watchlist alerts.',
            url: '/',
            when: { daily: { hour, minute: 0 } },
          },
        ]);
        setReminderMessage(`Daily briefing scheduled for ${String(hour).padStart(2, '0')}:00.`);
      } else {
        await setLocal('Daily Briefing', []);
        setReminderMessage('Daily reminder turned off.');
      }
    } catch {
      setReminderMessage('Could not update notification schedule.');
    }
  };

  const keyAction = async (action: 'save' | 'test' | 'remove') => {
    if (keyBusy) return;
    setKeyBusy(action);
    setKeyError('');
    try {
      if (action === 'save') {
        if (!key.trim() || /\s/.test(key.trim())) {
          setKeyError('Enter a valid API key without spaces.');
          return;
        }
        await replace(key.trim());
        setKey('');
          } else if (action === 'remove') {
        await remove();
        setKey('');
          } else {
        const current = await getKey();
        if (!current) {
          setKeyError('Save a key first.');
          return;
        }
        try {
          await testKey(current);
          mark('Connected');
              } catch (e) {
          if (invalidKey(e)) mark('Invalid');
          setKeyError(apiProblem(e));
        }
      }
    } catch {
      setKeyError('Could not access the saved API key. Try again.');
    } finally {
      setKeyBusy('');
    }
  };

  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheState('');
    try {
      await load();
      if (!useSaved.getState().ready) throw new Error();
      await clearFeed();
      await clearTranslationCache(useSaved.getState().items);
      clearVideoCache();
      if (Platform.OS !== 'web') {
        await Image.clearDiskCache();
        await Image.clearMemoryCache();
      }
      refreshStorageReport();
        setCacheState('Cache cleared.');
    } catch {
      setCacheState('Could not clear all cached data. Try again.');
    } finally {
      setCacheBusy(false);
    }
  };

  const totalSaved = items.length + savedVideos.length;
  const hasSavedAnything = totalSaved > 0;
  const isFiltered = Boolean(libQuery.trim() || libTab !== 'all' || tagFilter || projectFilter);
  const hasSecondaryFilters = Boolean(tagFilter || projectFilter);
  const quotaToday = quota.date === todayKey() ? quota.used : 0;

  const translationBadge =
    mode === 'online'
      ? 'Online'
      : status === 'Ready'
        ? 'Offline Ready'
        : mode === 'auto'
          ? 'Auto'
          : status;

  const bottomPad = Math.max(insets.bottom, 16) + 92;

  const switchSection = (next: SectionView) => {
    if (next === section) return;
    setSection(next);
  };

  const toggleSetting = (panel: SettingsPanelKey) => {
    setOpenSetting((current) => (current === panel ? null : panel));
  };

  const topChrome = (
    <View style={styles.topChrome}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>
          Library
        </Text>
        <View style={styles.summaryPill}>
          <Text numberOfLines={1} style={styles.summaryPillText}>
            {totalSaved === 1 ? '1 saved' : `${totalSaved} saved`}
          </Text>
        </View>
      </View>

      {/* Clean 3-way Segmented Switcher */}
      <View style={styles.segmentBar}>
        {(
          [
            { key: 'saved', label: 'Saved', count: totalSaved, Icon: Bookmark },
            { key: 'projects', label: 'Projects', count: projects.length, Icon: FolderKanban },
            { key: 'settings', label: 'Settings', count: null, Icon: SlidersHorizontal },
          ] as const
        ).map(({ key: segKey, label, count, Icon }) => {
          const active = section === segKey;
          return (
            <PressableFeedback
              key={segKey}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => switchSection(segKey)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            >
              <Icon
                size={14}
                color={active ? ink.accent : ink.quiet}
                strokeWidth={active ? 2.1 : 1.8}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentLabel, active && styles.segmentLabelActive]}
              >
                {label}
              </Text>
              {count !== null && count > 0 && (
                <Text
                  numberOfLines={1}
                  style={[styles.segmentCount, active && styles.segmentCountActive]}
                >
                  {count}
                </Text>
              )}
            </PressableFeedback>
          );
        })}
      </View>
    </View>
  );

  const renderLibraryItem = useCallback(
    ({ item }: { item: LibraryEntry }) =>
      item.kind === 'story' ? (
        <NewsCard story={item.story} library />
      ) : (
        <View style={styles.videoWrap}>
          <VideoCard
            video={item.video}
            onPlay={setPlayingVideo}
            saved
            onToggleSave={toggleSavedVideo}
          />
          <View style={styles.videoMetaBox}>
            <View style={ui.wrap}>
              <Action
                title={copiedVideoId === item.video.id ? 'Copied brief' : 'Copy brief'}
                onPress={() => {
                  void Clipboard.setStringAsync(formatVideoBrief(item.video))
                    .then(() => {
                      setCopiedVideoId(item.video.id);
                      setTimeout(() => setCopiedVideoId(''), 2000);
                    })
                    .catch(() => undefined);
                }}
                icon={
                  copiedVideoId === item.video.id ? (
                    <Check size={13} color={ink.live} strokeWidth={2} />
                  ) : (
                    <Copy size={13} color={ink.secondary} strokeWidth={1.85} />
                  )
                }
              />
              <Action
                title="Project"
                onPress={() =>
                  setProjectPickerItem({
                    kind: 'video',
                    itemId: item.video.id,
                    itemTitle: item.video.title,
                  })
                }
                icon={<FolderPlus size={13} color={ink.nebula} strokeWidth={1.85} />}
              />
            </View>
            <AnnotationEditor itemKey={item.key} />
          </View>
        </View>
      ),
    [copiedVideoId, toggleSavedVideo],
  );

  return (
    <View style={styles.screen}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.safeArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {section === 'saved' && (
            <FlatList
              ref={listRef}
              data={entries}
              keyExtractor={libraryKeyExtractor}
              renderItem={renderLibraryItem}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad }]}
              ItemSeparatorComponent={ListGap}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              updateCellsBatchingPeriod={50}
              windowSize={5}
              ListHeaderComponent={
                <View style={styles.savedHeader}>
                  {topChrome}
                  {hasSavedAnything && (
                    <View style={styles.savedControls}>
                      <SearchBar
                        value={libQuery}
                        onChange={setLibQuery}
                        placeholder="Search saved stories, videos & notes"
                        filters={() => {
                                          setShowSavedFilters((v) => !v);
                        }}
                        expanded={showSavedFilters}
                        hasActiveFilters={hasSecondaryFilters}
                      />
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.chipRow}
                      >
                        {(
                          [
                            { label: `All (${totalSaved})`, value: 'all' },
                            { label: `Stories (${items.length})`, value: 'stories' },
                            { label: `Videos (${savedVideos.length})`, value: 'videos' },
                          ] as const
                        ).map((opt) => {
                          const active = libTab === opt.value;
                          return (
                            <PressableFeedback
                              key={opt.value}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                if (!active) {
                                                          setLibTab(opt.value);
                                }
                              }}
                              style={[ui.chip, active && ui.chipActive]}
                            >
                              <Text
                                numberOfLines={1}
                                style={[ui.chipText, active && ui.chipTextActive]}
                              >
                                {opt.label}
                              </Text>
                            </PressableFeedback>
                          );
                        })}
                        {activeProject && (
                          <PressableFeedback
                            accessibilityRole="button"
                            onPress={() => {
                                                  setProjectFilter('');
                            }}
                            style={[ui.chip, ui.chipActive]}
                          >
                            <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                              {activeProject.name} ×
                            </Text>
                          </PressableFeedback>
                        )}
                        {!!tagFilter && (
                          <PressableFeedback
                            accessibilityRole="button"
                            onPress={() => {
                                                  setTagFilter('');
                            }}
                            style={[ui.chip, ui.chipActive]}
                          >
                            <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                              {tagFilter} ×
                            </Text>
                          </PressableFeedback>
                        )}
                      </ScrollView>

                      {showSavedFilters && (
                        <Animated.View entering={FadeIn.duration(160)} style={styles.filterDrawer}>
                          <Choices<'' | ProductionTag>
                            label="Production tag"
                            choices={[
                              { label: 'All tags', value: '' },
                              ...PRODUCTION_TAGS.map((tag) => ({ label: tag, value: tag })),
                            ]}
                            value={tagFilter}
                            onChange={(v) => {
                                                  setTagFilter(v);
                            }}
                          />
                          {projects.length > 0 && (
                            <Choices
                              label="Project"
                              choices={[
                                { label: 'All projects', value: '' },
                                ...projects.map((p) => ({
                                  label: `${p.name} (${p.storyIds.length + p.videoIds.length})`,
                                  value: p.id,
                                })),
                              ]}
                              value={projectFilter}
                              onChange={(v) => {
                                                      setProjectFilter(v);
                              }}
                            />
                          )}
                          <View style={styles.drawerFooter}>
                            <Action
                              title="Reset"
                              onPress={() => {
                                setTagFilter('');
                                setProjectFilter('');
                              }}
                            />
                            <Action
                              title="Done"
                              primary
                              onPress={() => setShowSavedFilters(false)}
                            />
                          </View>
                        </Animated.View>
                      )}
                    </View>
                  )}
                </View>
              }
              ListEmptyComponent={
                savedError ? (
                  <Empty
                    text="Could not open saved stories."
                    action="Retry"
                    onPress={() => void load()}
                    error
                  />
                ) : !ready ? (
                  <Skeleton className="h-28 w-full rounded-3xl" />
                ) : isFiltered ? (
                  <Empty
                    text="No saved items match your filter."
                    action="Reset filters"
                    onPress={() => {
                      setLibQuery('');
                      setLibTab('all');
                      setTagFilter('');
                      setProjectFilter('');
                    }}
                  />
                ) : (
                  <Empty
                    text="Stories and YouTube videos you save will appear here."
                    action="Browse Space News"
                    onPress={() => router.navigate('/')}
                  />
                )
              }
            />
          )}

          {section === 'projects' && (
            <ScrollView
              ref={scrollRef}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad }]}
            >
              {topChrome}

              <Animated.View entering={FadeIn.duration(160)} style={styles.sectionStack}>
                {/* Research Projects */}
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.heading}>
                      <FolderPlus color={ink.accent} size={17} strokeWidth={1.85} />
                      <Text accessibilityRole="header" style={styles.cardTitle}>
                        Research Projects
                      </Text>
                    </View>
                    <View style={styles.statusPillNeutral}>
                      <Text style={styles.statusTextNeutral}>{projects.length}</Text>
                    </View>
                  </View>

                  <View style={styles.inlineRow}>
                    <TextInput
                      value={newProjectTitle}
                      onChangeText={setNewProjectTitle}
                      placeholder="New project (e.g. JWST Deep Dive)"
                      placeholderTextColor={ink.quiet}
                      style={styles.textInput}
                      returnKeyType="done"
                      onSubmitEditing={handleCreateProject}
                    />
                    <Action
                      title="Create"
                      primary
                      onPress={handleCreateProject}
                      icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
                    />
                  </View>

                  {projects.length > 0 ? (
                    <View style={styles.listStack}>
                      {projects.map((project) => {
                        const count = project.storyIds.length + project.videoIds.length;
                        return (
                          <View key={project.id} style={styles.projectRow}>
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`View ${project.name} saved items`}
                              onPress={() => {
                                                      setProjectFilter(project.id);
                                setSection('saved');
                              }}
                              style={{ flex: 1, gap: 2 }}
                            >
                              <Text style={styles.projectTitle}>{project.name}</Text>
                              <Text style={ui.small}>
                                {count === 1 ? '1 linked item' : `${count} linked items`} · Tap to
                                filter
                              </Text>
                            </PressableFeedback>
                            <View style={styles.rowActions}>
                              <Action
                                title={copiedProjectId === project.id ? 'Copied' : 'MD'}
                                onPress={() => void handleExportProject(project.id, false)}
                                icon={
                                  copiedProjectId === project.id ? (
                                    <Check size={13} color={ink.live} strokeWidth={2} />
                                  ) : (
                                    <Copy size={13} color={ink.secondary} strokeWidth={1.8} />
                                  )
                                }
                              />
                              {project.storyIds.length > 0 && (
                                <PressableFeedback
                                  accessibilityRole="button"
                                  accessibilityLabel={`Download offline pack for ${project.name}`}
                                  isDisabled={Boolean(packingProjectId)}
                                  onPress={() => void handlePackProject(project.id)}
                                  style={styles.iconBtn}
                                >
                                  <HardDriveDownload
                                    size={14}
                                    color={
                                      packingProjectId === project.id ? ink.live : ink.accent
                                    }
                                    strokeWidth={1.85}
                                  />
                                </PressableFeedback>
                              )}
                              {Platform.OS !== 'web' && (
                                <PressableFeedback
                                  accessibilityRole="button"
                                  accessibilityLabel={`Share ${project.name}`}
                                  onPress={() => void handleExportProject(project.id, true)}
                                  style={styles.iconBtn}
                                >
                                  <Share2 size={14} color={ink.accent} strokeWidth={1.85} />
                                </PressableFeedback>
                              )}
                              <PressableFeedback
                                accessibilityRole="button"
                                accessibilityLabel={`Delete ${project.name}`}
                                onPress={() => {
                                  if (projectFilter === project.id) setProjectFilter('');
                                  deleteProject(project.id);
                                }}
                                style={styles.iconBtn}
                              >
                                <Trash2 size={14} color={ink.danger} strokeWidth={1.85} />
                              </PressableFeedback>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={ui.small}>
                      Group saved stories and YouTube videos into one project to export a Markdown
                      script brief or download an offline pack.
                    </Text>
                  )}
                  {!!packProgress && <Text style={styles.successText}>{packProgress}</Text>}
                </View>

                {/* Translation Glossary */}
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.heading}>
                      <BookOpenText color={ink.accent} size={17} strokeWidth={1.85} />
                      <Text accessibilityRole="header" style={styles.cardTitle}>
                        Translation Glossary
                      </Text>
                    </View>
                    <View style={styles.statusPillNeutral}>
                      <Text style={styles.statusTextNeutral}>
                        {glossary.length === 1 ? '1 term' : `${glossary.length} terms`}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.glossaryForm}>
                    <TextInput
                      value={glossarySource}
                      onChangeText={setGlossarySource}
                      placeholder="English term (e.g. Exoplanet)"
                      placeholderTextColor={ink.quiet}
                      style={styles.textInput}
                    />
                    <TextInput
                      value={glossaryTarget}
                      onChangeText={setGlossaryTarget}
                      placeholder="Persian or keep English (e.g. سیاره فراخورشیدی)"
                      placeholderTextColor={ink.quiet}
                      style={styles.textInput}
                      returnKeyType="done"
                      onSubmitEditing={handleAddGlossary}
                    />
                    <View style={ui.wrap}>
                      <Action
                        title="Add term"
                        primary
                        onPress={handleAddGlossary}
                        icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
                      />
                    </View>
                  </View>
                  {glossary.length > 0 && (
                    <View style={styles.listStack}>
                      {glossary.map((entry) => (
                        <View key={entry.id} style={styles.glossaryRow}>
                          <Text style={styles.glossarySource}>{entry.source}</Text>
                          <Text style={styles.glossaryArrow}>→</Text>
                          <Text style={styles.glossaryTarget}>{entry.target}</Text>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${entry.source}`}
                            onPress={() => removeGlossaryEntry(entry.id)}
                            hitSlop={8}
                          >
                            <Trash2 size={14} color={ink.quiet} strokeWidth={1.8} />
                          </PressableFeedback>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </Animated.View>
            </ScrollView>
          )}

          {section === 'settings' && (
            <ScrollView
              ref={scrollRef}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad }]}
            >
              {topChrome}

              <Animated.View entering={FadeIn.duration(160)} style={styles.sectionStack}>
                <AccordionCard
                  heading="Persian Translation"
                  badge={translationBadge}
                  tone={status === 'Ready' ? 'live' : status === 'Error' ? 'amber' : 'accent'}
                  icon={<Languages color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'translation'}
                  onToggle={() => toggleSetting('translation')}
                >
                  <Choices
                    label="Translation Engine"
                    choices={translationModes}
                    value={mode}
                    onChange={(nextMode) => void setMode(nextMode)}
                  />
                  <Text style={ui.small}>
                    {mode === 'auto'
                      ? 'Uses the on-device offline pack when installed, and automatically falls back to online neural translation with local offline caching.'
                      : mode === 'online'
                        ? 'Translates via online neural translation and saves results locally for offline reading.'
                        : 'Uses only the on-device Android ML Kit Persian language pack.'}
                  </Text>

                  {nativeOfflineAvailable && (
                    <>
                      {status === 'Error' ? (
                        <ErrorText>{problem}</ErrorText>
                      ) : status !== 'Ready' ? (
                        <Text style={ui.small}>
                          Offline pack status: {status}. Optional (~35 MB download via Google ML
                          Kit).
                        </Text>
                      ) : (
                        <Text style={ui.small}>On-device offline Persian pack is installed.</Text>
                      )}
                      <View style={ui.wrap}>
                        {status !== 'Ready' && (
                          <Action
                            title={
                              status === 'Error' ? 'Retry offline pack' : 'Download Offline Pack'
                            }
                            busy={status === 'Downloading'}
                            disabled={status === 'Checking'}
                            onPress={() => doDownload()}
                            primary={mode === 'offline'}
                          />
                        )}
                        <Action
                          title="Check pack"
                          onPress={() => void check()}
                          disabled={status === 'Downloading' || status === 'Checking'}
                        />
                        {(status === 'Ready' || status === 'Error') && (
                          <Action title="Reinstall pack" onPress={() => doDownload(true)} />
                        )}
                      </View>
                    </>
                  )}
                </AccordionCard>

                <AccordionCard
                  heading="API Connections"
                  badge={connection}
                  tone={
                    connection === 'Connected'
                      ? 'live'
                      : connection === 'Invalid'
                        ? 'amber'
                        : 'neutral'
                  }
                  icon={<KeyRound color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'api'}
                  onToggle={() => toggleSetting('api')}
                >
                  <Text style={ui.small}>
                    Daily YouTube API quota estimate: {quotaToday.toLocaleString()} / 10,000 units
                  </Text>
                  <TextField>
                    <Label>
                      <Text style={ui.label}>YouTube Data API Key</Text>
                    </Label>
                    <Input
                      style={styles.keyInput}
                      value={key}
                      placeholder={configured ? 'Enter a replacement key' : 'Enter your API key'}
                      placeholderTextColor={ink.quiet}
                      onChangeText={setKey}
                      secureTextEntry
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                  </TextField>
                  {webSession && (
                    <Text style={ui.small}>
                      The browser keeps your key only until you close or reload the app.
                    </Text>
                  )}
                  {!!keyError && <ErrorText>{keyError}</ErrorText>}
                  <View style={ui.wrap}>
                    <Action
                      title={configured ? 'Replace key' : 'Save key'}
                      primary
                      onPress={() => void keyAction('save')}
                      busy={keyBusy === 'save'}
                      disabled={!key.trim() || !!keyBusy}
                    />
                    <Action
                      title="Test connection"
                      onPress={() => void keyAction('test')}
                      busy={keyBusy === 'test'}
                      disabled={!configured || !!keyBusy}
                    />
                    {configured && (
                      <Action
                        title="Remove key"
                        onPress={() => void keyAction('remove')}
                        busy={keyBusy === 'remove'}
                        disabled={!!keyBusy}
                      />
                    )}
                  </View>
                </AccordionCard>

                <AccordionCard
                  heading="Google Gemini AI"
                  badge={
                    geminiConfigured ? `امروز: ${geminiDailyCount}` : 'ثبت نشده'
                  }
                  tone={geminiConfigured ? 'live' : 'neutral'}
                  icon={<Sparkles color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'gemini'}
                  onToggle={() => toggleSetting('gemini')}
                >
                  <Text style={ui.small}>
                    شمارنده درخواست‌های امروز: {geminiDailyCount} درخواست (مدل فعال: {geminiModel})
                  </Text>
                  <Choices
                    value={geminiModel}
                    choices={GEMINI_MODELS.map((m) => ({
                      label: m.label.replace('Gemini ', ''),
                      value: m.id,
                    }))}
                    onChange={(next) => {
                      void setGeminiModelPref(next as GeminiModelId);
                    }}
                  />
                  <TextField>
                    <Label>
                      <Text style={ui.label}>Google Gemini API Key</Text>
                    </Label>
                    <Input
                      style={styles.keyInput}
                      value={geminiKeyInput}
                      placeholder={
                        geminiConfigured ? 'کلید جدید برای جایگزینی وارد کنید' : 'کلید شخصی Gemini API (AIza...)'
                      }
                      placeholderTextColor={ink.quiet}
                      onChangeText={setGeminiKeyInput}
                      secureTextEntry
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                  </TextField>
                  {webSession && (
                    <Text style={ui.small}>
                      در مرورگر وب کلید فقط در همین نشست نگهداری می‌شود؛ روی موبایل به صورت رمزنگاری‌شده در دستگاه ذخیره می‌شود.
                    </Text>
                  )}
                  {geminiFeedback && (
                    <Text
                      style={[
                        ui.small,
                        { color: geminiFeedback.ok ? ink.live : ink.danger },
                      ]}
                    >
                      {geminiFeedback.text}
                    </Text>
                  )}
                  <View style={ui.wrap}>
                    <Action
                      title={geminiConfigured ? 'جایگزینی کلید' : 'ذخیره کلید'}
                      primary
                      onPress={() => void geminiAction('save')}
                      busy={geminiBusy === 'save'}
                      disabled={!geminiKeyInput.trim() || !!geminiBusy}
                    />
                    <Action
                      title="تست اتصال"
                      onPress={() => void geminiAction('test')}
                      busy={geminiBusy === 'test'}
                      disabled={(!geminiConfigured && !geminiKeyInput.trim()) || !!geminiBusy}
                    />
                    {geminiConfigured && (
                      <Action
                        title="حذف کلید"
                        onPress={() => void geminiAction('remove')}
                        busy={geminiBusy === 'remove'}
                        disabled={!!geminiBusy}
                      />
                    )}
                    {geminiDailyCount > 0 && (
                      <Action
                        title="صفر کردن شمارنده"
                        onPress={() => void resetGeminiDailyCount()}
                      />
                    )}
                  </View>
                </AccordionCard>

                <AccordionCard
                  heading="Daily Reminder"
                  badge={
                    dailyReminderEnabled ? `${String(reminderHour).padStart(2, '0')}:00` : 'Off'
                  }
                  tone={dailyReminderEnabled ? 'live' : 'neutral'}
                  icon={<Bell color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'reminder'}
                  onToggle={() => toggleSetting('reminder')}
                >
                  <View style={styles.switchRow}>
                    <Text style={[ui.text, { flex: 1 }]}>Local daily space news reminder</Text>
                    <Switch
                      isSelected={dailyReminderEnabled}
                      onSelectedChange={(next) => void syncDailyReminder(next, reminderHour)}
                    />
                  </View>
                  {dailyReminderEnabled && (
                    <Choices<number>
                      label="Reminder time"
                      choices={[
                        { label: '08:00', value: 8 },
                        { label: '09:00', value: 9 },
                        { label: '18:00', value: 18 },
                        { label: '21:00', value: 21 },
                      ]}
                      value={reminderHour}
                      onChange={(hour) => void syncDailyReminder(true, hour)}
                    />
                  )}
                  {!!reminderMessage && <Text style={styles.successText}>{reminderMessage}</Text>}
                </AccordionCard>

                <AccordionCard
                  heading="Backup & Transfer"
                  icon={<Download color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'backup'}
                  onToggle={() => toggleSetting('backup')}
                >
                  <Text style={ui.small}>
                    Export or import your saved stories, saved videos, projects, glossary, timestamp
                    notes, tags, watchlist, and custom sources as JSON.
                  </Text>
                  {!!backupMessage && <Text style={styles.successText}>{backupMessage}</Text>}
                  {!!backupError && <ErrorText>{backupError}</ErrorText>}
                  <View style={ui.wrap}>
                    <Action
                      title="Export JSON"
                      primary
                      onPress={() => void handleExportBackup()}
                      icon={<Upload size={14} color={ink.black} strokeWidth={1.9} />}
                    />
                    <Action
                      title={showImport ? 'Hide import' : 'Import JSON'}
                      onPress={() => setShowImport((v) => !v)}
                      icon={<Download size={14} color={ink.secondary} strokeWidth={1.8} />}
                    />
                  </View>
                  {showImport && (
                    <View style={styles.importBox}>
                      <Choices<'merge' | 'replace'>
                        label="Import mode"
                        choices={[
                          { label: 'Merge safely', value: 'merge' },
                          { label: 'Replace all', value: 'replace' },
                        ]}
                        value={importMode}
                        onChange={setImportMode}
                      />
                      <TextInput
                        value={importDraft}
                        onChangeText={setImportDraft}
                        placeholder="Paste exported backup JSON here..."
                        placeholderTextColor={ink.quiet}
                        multiline
                        style={styles.importInput}
                      />
                      <View style={ui.wrap}>
                        <Action
                          title={importMode === 'replace' ? 'Replace with Backup' : 'Merge Backup'}
                          primary
                          onPress={() => void handleImportBackup()}
                        />
                      </View>
                    </View>
                  )}
                </AccordionCard>

                <AccordionCard
                  heading="Database & App"
                  badge={
                    storageReport
                      ? `${formatBytes(storageReport.totalBytes)} · ${
                          storageReport.health === 'healthy' ? 'Healthy' : 'Optimize'
                        }`
                      : undefined
                  }
                  tone={storageReport?.health === 'heavy' ? 'amber' : 'live'}
                  icon={<Database color={ink.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'storage'}
                  onToggle={() => toggleSetting('storage')}
                >
                  <Text style={ui.text}>Version {Constants.expoConfig?.version ?? '1.0.1'}</Text>
                  <Text style={ui.small}>
                    Space News: {spaceAt ? prettyDate(spaceAt) : 'Not synced'}
                    {'\n'}YouTube News: {youtubeAt ? prettyDate(youtubeAt) : 'Not synced'}
                  </Text>
                  {storageReport && (
                    <View style={styles.storageGrid}>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>Saved & Research</Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.libraryBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>Feed Cache</Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.feedBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>
                          Articles ({storageReport.articleCount})
                        </Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.articleBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>
                          Translations ({storageReport.translationCount})
                        </Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.translationBytes)}
                        </Text>
                      </View>
                    </View>
                  )}
                  <Text style={ui.small}>
                    Automatic daily maintenance prunes stale caches while protecting saved stories,
                    notes, and project offline packs.
                  </Text>
                  {!!cacheState && (
                    <Text
                      style={
                        cacheState.startsWith('Could not') ? ui.error : styles.successText
                      }
                    >
                      {cacheState}
                    </Text>
                  )}
                  {!!resourcesError && <ErrorText>{resourcesError}</ErrorText>}
                  <View style={ui.wrap}>
                    <Action
                      title="Optimize DB"
                      primary
                      onPress={() => void handleOptimizeStorage()}
                      busy={optimizing}
                      icon={<Sparkles size={14} color={ink.black} strokeWidth={1.9} />}
                    />
                    <Action title="Clear cache" onPress={() => void clearCache()} busy={cacheBusy} />
                    <Action
                      title="Creator resources"
                      icon={<ExternalLink size={14} color={ink.secondary} strokeWidth={1.8} />}
                      onPress={() => {
                        setResourcesError('');
                        void openLink('https://support.google.com/youtube/').catch(() => {
                          setResourcesError('Could not open creator resources.');
                        });
                      }}
                    />
                  </View>
                </AccordionCard>
              </Animated.View>
            </ScrollView>
          )}
        </KeyboardAvoidingView>

        <VideoPlayerModal
          video={playingVideo}
          queue={savedVideos}
          onSelect={setPlayingVideo}
          onClose={() => setPlayingVideo(null)}
          saved={playingVideo ? savedVideos.some((v) => v.id === playingVideo.id) : false}
          onToggleSave={toggleSavedVideo}
        />

        {projectPickerItem && (
          <ProjectPickerModal
            visible
            kind={projectPickerItem.kind}
            itemId={projectPickerItem.itemId}
            itemTitle={projectPickerItem.itemTitle}
            onClose={() => setProjectPickerItem(null)}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  safeArea: {
    flex: 1,
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  topChrome: {
    gap: 12,
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    color: ink.text,
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  summaryPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  summaryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ink.secondary,
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: ink.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 11,
  },
  segmentBtnActive: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  segmentLabel: {
    color: ink.quiet,
    fontSize: 12.5,
    fontWeight: '600',
  },
  segmentLabelActive: {
    color: ink.accent,
    fontWeight: '700',
  },
  segmentCount: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  segmentCountActive: {
    color: ink.accent,
  },
  savedHeader: {
    marginBottom: 12,
  },
  savedControls: {
    gap: 10,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 8,
  },
  filterDrawer: {
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 13,
    gap: 10,
  },
  drawerFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  videoWrap: {
    gap: 8,
  },
  videoMetaBox: {
    backgroundColor: ink.panel,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 6,
  },
  sectionStack: {
    gap: 12,
  },
  card: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 15,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    color: ink.text,
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  accordionCard: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  accordionCardOpen: {
    borderColor: ink.lineStrong,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 8,
  },
  accordionTitle: {
    color: ink.text,
    fontSize: 14.5,
    fontWeight: '700',
    flex: 1,
  },
  accordionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accordionBody: {
    paddingHorizontal: 15,
    paddingBottom: 15,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    gap: 10,
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  glossaryForm: {
    gap: 8,
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: ink.text,
    fontSize: 13,
  },
  listStack: {
    gap: 8,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 13,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  projectTitle: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  glossaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  glossarySource: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  glossaryArrow: {
    color: ink.quiet,
    fontSize: 12,
  },
  glossaryTarget: {
    flex: 1,
    color: ink.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  statusPill: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillLive: {
    backgroundColor: ink.liveSoft,
    borderWidth: 1,
    borderColor: ink.liveBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillAmber: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillNeutral: {
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusText: { color: ink.accent, fontSize: 11, fontWeight: '700' },
  statusTextLive: { color: ink.live, fontSize: 11, fontWeight: '700' },
  statusTextAmber: { color: ink.amber, fontSize: 11, fontWeight: '700' },
  statusTextNeutral: { color: ink.secondary, fontSize: 11, fontWeight: '700' },
  keyInput: {
    minHeight: 44,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    color: ink.text,
  },
  successText: {
    color: ink.live,
    fontSize: 12,
    fontWeight: '600',
  },
  importBox: {
    gap: 8,
    marginTop: 4,
  },
  importInput: {
    minHeight: 90,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    color: ink.text,
    fontSize: 12,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  storageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  storageCell: {
    flexGrow: 1,
    flexBasis: '45%',
    padding: 10,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 3,
  },
  storageCellLabel: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '600',
  },
  storageCellVal: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
});
