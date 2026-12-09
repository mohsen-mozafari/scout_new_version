import * as Clipboard from 'expo-clipboard';
import { Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  Check,
  Clock,
  Copy,
  KeyRound,
  Pin,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { Action, Choices, ErrorText, ui } from '@/components/scout/DeskUI';
import {
  GeminiAnalyzerModal,
  type AnalyzerRequest,
} from '@/components/scout/GeminiAnalyzerModal';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey, useConnection } from '@/lib/scout/connection';
import { useNews } from '@/lib/scout/news-store';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  todayKey,
  useResearch,
} from '@/lib/scout/research-store';
import {
  buildDailySignalPrompt,
  detectContentGaps,
  detectOutliers,
} from '@/lib/scout/signals';
import { ink } from '@/lib/scout/theme';
import {
  apiProblem,
  defaultOptions,
  invalidKey,
  searchVideos,
  type Options,
  type Video,
} from '@/lib/scout/youtube';

const ORDER_CHOICES: { label: string; value: Options['order'] }[] = [
  { label: 'Relevance', value: 'relevance' },
  { label: 'Newest', value: 'date' },
  { label: 'Most viewed', value: 'viewCount' },
  { label: 'Top rated', value: 'rating' },
];

const DAY_CHOICES: { label: string; value: number }[] = [
  { label: 'Any time', value: 0 },
  { label: '24h', value: 1 },
  { label: '7 days', value: 7 },
  { label: '30 days', value: 30 },
  { label: '1 year', value: 365 },
];

const DURATION_CHOICES: { label: string; value: Options['duration'] }[] = [
  { label: 'Any', value: 'any' },
  { label: 'Short (<4m)', value: 'short' },
  { label: 'Medium', value: 'medium' },
  { label: 'Long (>20m)', value: 'long' },
];

const EVENT_CHOICES: { label: string; value: NonNullable<Options['eventType']> }[] = [
  { label: 'All', value: 'any' },
  { label: 'Live now', value: 'live' },
  { label: 'Upcoming', value: 'upcoming' },
];

const LANGUAGE_CHOICES: { label: string; value: NonNullable<Options['language']> }[] = [
  { label: 'Any', value: '' },
  { label: 'English', value: 'en' },
  { label: 'Persian', value: 'fa' },
];

const COUNT_CHOICES: { label: string; value: number }[] = [
  { label: '15', value: 15 },
  { label: '25', value: 25 },
  { label: '50', value: 50 },
];

const STARTER_QUERIES = [
  'SpaceX Starship',
  'James Webb discovery',
  'NASA Artemis',
  'Mars rover Perseverance',
  'Rocket Lab Neutron',
];

export default function YouTubeSearchScreen() {
  const insets = useSafeAreaInsets();
  const configured = useConnection((s) => s.configured);
  const status = useConnection((s) => s.status);
  const initializeConnection = useConnection((s) => s.initialize);
  const replaceKey = useConnection((s) => s.replace);
  const removeKey = useConnection((s) => s.remove);
  const markConnection = useConnection((s) => s.mark);

  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const savedSearches = useResearch((s) => s.savedSearches);
  const saveSearch = useResearch((s) => s.saveSearch);
  const removeSavedSearch = useResearch((s) => s.removeSavedSearch);
  const searchHistory = useResearch((s) => s.searchHistory);
  const pushSearchHistory = useResearch((s) => s.pushSearchHistory);
  const lastSearch = useResearch((s) => s.lastSearch);
  const setLastSearch = useResearch((s) => s.setLastSearch);
  const quota = useResearch((s) => s.quota);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);

  const [keyInput, setKeyInput] = useState('');
  const [showKeyEditor, setShowKeyEditor] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const [query, setQuery] = useState(() => lastSearch?.query ?? '');
  const [options, setOptions] = useState<Options>(() =>
    lastSearch ? { ...defaultOptions, ...lastSearch.options } : defaultOptions,
  );
  const [items, setItems] = useState<Video[]>(() => lastSearch?.items ?? []);
  const [nextPage, setNextPage] = useState<string | undefined>(() => lastSearch?.next);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [searchedOnce, setSearchedOnce] = useState(() => (lastSearch?.items.length ?? 0) > 0);
  const [playing, setPlaying] = useState<Video | null>(null);
  const [analyzerReq, setAnalyzerReq] = useState<AnalyzerRequest | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(() => lastSearch?.savedAt ?? null);
  const [userEdited, setUserEdited] = useState(false);

  const spaceStories = useNews((s) => s.space.items);
  const searchAbortRef = useRef<AbortController | null>(null);
  const promptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (!userEdited && hydratedFrom === null && lastSearch) {
    setHydratedFrom(lastSearch.savedAt);
    setQuery(lastSearch.query);
    setOptions({ ...defaultOptions, ...lastSearch.options });
    setItems(lastSearch.items);
    setNextPage(lastSearch.next);
    if (lastSearch.items.length > 0) setSearchedOnce(true);
  }

  useEffect(() => {
    void initializeConnection();
    return () => {
      searchAbortRef.current?.abort();
      if (promptTimerRef.current) clearTimeout(promptTimerRef.current);
    };
  }, [initializeConnection]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (options.order !== 'relevance') count++;
    if (options.days !== 0) count++;
    if (options.duration !== 'any') count++;
    if (options.definition === 'high') count++;
    if (options.caption === 'closedCaption') count++;
    if (options.eventType && options.eventType !== 'any') count++;
    if (options.language) count++;
    return count;
  }, [options]);

  const savedSet = useMemo(() => new Set(savedVideos.map((v) => v.id)), [savedVideos]);
  const outliers = useMemo(() => detectOutliers(items), [items]);
  const outlierCount = useMemo(
    () => Object.values(outliers).filter((sig) => sig.isOutlier).length,
    [outliers],
  );

  const matchedPinned = useMemo(
    () =>
      savedSearches.find(
        (p) =>
          p.query.toLowerCase() === query.trim().toLowerCase() &&
          p.options.order === options.order &&
          p.options.days === options.days &&
          p.options.duration === options.duration &&
          (p.options.definition ?? 'any') === (options.definition ?? 'any') &&
          (p.options.caption ?? 'any') === (options.caption ?? 'any') &&
          (p.options.eventType ?? 'any') === (options.eventType ?? 'any') &&
          (p.options.language ?? '') === (options.language ?? ''),
      ),
    [savedSearches, query, options],
  );

  const todayQuotaUsed = quota.date === todayKey() ? quota.used : 0;

  const runSearch = useCallback(
    async (
      nextQuery = query,
      nextOpts = options,
      pageToken?: string,
      keyOverride?: string,
    ) => {
      const cleanQuery = nextQuery.trim();
      if (!cleanQuery) return;
      const activeKey = (keyOverride ?? (await getKey())).trim();
      if (!activeKey) {
        setShowKeyEditor(true);
        setError('Add your YouTube Data API v3 key to search.');
        return;
      }

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setError('');
      if (pageToken) setLoadingMore(true);
      else setSearching(true);

      try {
        const res = await searchVideos(
          cleanQuery,
          nextOpts,
          activeKey,
          pageToken,
          controller.signal,
        );

        if (controller.signal.aborted) return;

        markConnection('Connected');
        recordQuotaUsage(res.quotaCost ?? 101);

        let merged: Video[] = [];
        setItems((prev) => {
          if (!pageToken) {
            merged = res.items;
            return res.items;
          }
          const seen = new Set(prev.map((v) => v.id));
          merged = [...prev, ...res.items.filter((v) => !seen.has(v.id))];
          return merged;
        });
        setNextPage(res.next);
        setSearchedOnce(true);

        if (!pageToken) {
          pushSearchHistory(cleanQuery);
          setLastSearch({
            query: cleanQuery,
            options: nextOpts,
            items: res.items.slice(0, 50),
            next: res.next,
            savedAt: Date.now(),
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (invalidKey(err)) markConnection('Invalid');
        setError(apiProblem(err));
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
          setLoadingMore(false);
        }
      }
    },
    [
      markConnection,
      options,
      pushSearchHistory,
      query,
      recordQuotaUsage,
      setLastSearch,
    ],
  );

  const handleSaveKey = useCallback(async () => {
    const clean = keyInput.trim();
    if (!clean) return;
    await replaceKey(clean);
    setKeyInput('');
    setShowKeyEditor(false);
    setError('');
    if (query.trim()) void runSearch(query, options, undefined, clean);
  }, [keyInput, options, query, replaceKey, runSearch]);

  const handleClearKey = useCallback(async () => {
    await removeKey();
    setKeyInput('');
    setShowKeyEditor(true);
  }, [removeKey]);

  const handleSelectFilter = useCallback(
    <K extends keyof Options>(field: K, value: Options[K]) => {
      setUserEdited(true);
      const next = { ...options, [field]: value };
      // Live/Upcoming eventType cannot be combined with videoDuration in YouTube API v3.
      if (field === 'eventType' && value !== 'any') {
        next.duration = 'any';
      } else if (field === 'duration' && value !== 'any') {
        next.eventType = 'any';
      }
      setOptions(next);
      if (query.trim() && configured) {
        void runSearch(query, next);
      }
    },
    [configured, options, query, runSearch],
  );

  const handleResetFilters = useCallback(() => {
    setUserEdited(true);
    setOptions(defaultOptions);
    if (query.trim() && configured) {
      void runSearch(query, defaultOptions);
    }
  }, [configured, query, runSearch]);

  const handleQuickQuery = useCallback(
    (q: string, opts: Options = options) => {
      setUserEdited(true);
      setQuery(q);
      setOptions(opts);
      setShowFilters(false);
      void runSearch(q, opts);
    },
    [options, runSearch],
  );

  const handleTogglePin = useCallback(() => {
    const clean = query.trim();
    if (!clean) return;
    if (matchedPinned) {
      removeSavedSearch(matchedPinned.id);
    } else {
      saveSearch(clean, options);
    }
  }, [matchedPinned, options, query, removeSavedSearch, saveSearch]);

  const handlePlay = useCallback((video: Video) => setPlaying(video), []);

  const handleAnalyzeVideo = useCallback((video: Video) => {
    setAnalyzerReq({
      kind: 'video',
      videoId: video.id,
      title: video.title,
      channel: video.channel,
    });
  }, []);

  const handleAnalyzeChannel = useCallback((video: Video) => {
    setAnalyzerReq({
      kind: 'channel',
      channelId: video.channelId,
      handle: video.channelId ? undefined : video.channel.replace(/\s+/g, ''),
      title: video.channel,
    });
  }, []);

  const handleCopySignalPrompt = useCallback(async () => {
    const gaps = detectContentGaps(spaceStories, items);
    const prompt = buildDailySignalPrompt({
      stories: spaceStories,
      videos: items,
      outliers,
      gaps,
    });
    await Clipboard.setStringAsync(prompt);
    setCopiedPrompt(true);
    if (promptTimerRef.current) clearTimeout(promptTimerRef.current);
    promptTimerRef.current = setTimeout(() => setCopiedPrompt(false), 1600);
  }, [items, outliers, spaceStories]);

  const renderVideo = useCallback(
    ({ item }: { item: Video }) => (
      <VideoCard
        video={item}
        saved={savedSet.has(item.id)}
        outlier={outliers[item.id]}
        onPlay={handlePlay}
        onToggleSave={toggleSavedVideo}
        onAnalyzeVideo={handleAnalyzeVideo}
        onAnalyzeChannel={handleAnalyzeChannel}
      />
    ),
    [
      handleAnalyzeChannel,
      handleAnalyzeVideo,
      handlePlay,
      outliers,
      savedSet,
      toggleSavedVideo,
    ],
  );

  const header = (
    <View style={styles.header}>
      {/* Top Bar: Title + API Key Pill */}
      <View style={styles.titleRow}>
        <Text style={styles.pageTitle}>YouTube</Text>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Configure YouTube API key"
          onPress={() => setShowKeyEditor((v) => !v)}
          style={[
            styles.keyPill,
            configured && status !== 'Invalid' ? styles.keyPillReady : styles.keyPillMissing,
          ]}
        >
          <KeyRound
            size={12.5}
            color={configured && status !== 'Invalid' ? ink.live : ink.amber}
            strokeWidth={2}
          />
          <Text
            style={[
              styles.keyPillText,
              { color: configured && status !== 'Invalid' ? ink.live : ink.amber },
            ]}
          >
            {configured
              ? status === 'Invalid'
                ? 'Key Invalid'
                : 'API Ready'
              : 'Set API Key'}
          </Text>
        </PressableFeedback>
      </View>

      {/* Collapsible API Key Editor */}
      {(showKeyEditor || !configured) && (
        <View style={styles.keyCard}>
          <Text style={styles.keyHint}>
            Paste your YouTube Data API v3 key (stored securely on this device).
          </Text>
          <View style={styles.keyRow}>
            <Input
              aria-label="YouTube API Key"
              value={keyInput}
              onChangeText={setKeyInput}
              placeholder={configured ? 'Enter new key to replace...' : 'AIza...'}
              placeholderTextColor={ink.quiet}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={styles.keyInput}
            />
            <Action title="Save" primary onPress={() => void handleSaveKey()} />
            {configured && <Action title="Clear" onPress={() => void handleClearKey()} />}
          </View>
        </View>
      )}

      {/* Unified Search Bar + Filter Toggle */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={16} color={ink.quiet} strokeWidth={1.9} />
          <Input
            aria-label="Search YouTube videos"
            value={query}
            onChangeText={(text) => {
              setUserEdited(true);
              setQuery(text);
            }}
            placeholder="Search videos or paste URL..."
            placeholderTextColor={ink.quiet}
            returnKeyType="search"
            onSubmitEditing={() => void runSearch()}
            style={styles.searchInput}
          />
          {!!query && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear search query"
              onPress={() => {
                setUserEdited(true);
                setQuery('');
              }}
              hitSlop={8}
            >
              <X size={15} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          )}
        </View>

        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Search filters"
          onPress={() => setShowFilters((v) => !v)}
          style={[
            styles.filterBtn,
            (showFilters || activeFilterCount > 0) && styles.filterBtnActive,
          ]}
        >
          <SlidersHorizontal
            size={16}
            color={showFilters || activeFilterCount > 0 ? ink.accent : ink.secondary}
            strokeWidth={1.9}
          />
          {activeFilterCount > 0 && (
            <View style={styles.filterBadge}>
              <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
            </View>
          )}
        </PressableFeedback>

        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Run search"
          onPress={() => void runSearch()}
          isDisabled={searching || !query.trim()}
          style={[styles.goBtn, (!query.trim() || searching) && { opacity: 0.5 }]}
        >
          {searching ? (
            <Spinner size="sm" color={ink.black} />
          ) : (
            <Search size={16} color={ink.black} strokeWidth={2.2} />
          )}
        </PressableFeedback>
      </View>

      {/* Expandable Filter Panel */}
      {showFilters && (
        <View style={styles.filterPanel}>
          <Choices
            label="Sort"
            choices={ORDER_CHOICES}
            value={options.order}
            onChange={(val) => handleSelectFilter('order', val)}
            scrollable
          />
          <Choices
            label="Published"
            choices={DAY_CHOICES}
            value={options.days}
            onChange={(val) => handleSelectFilter('days', val)}
            scrollable
          />
          <Choices
            label="Length"
            choices={DURATION_CHOICES}
            value={options.duration}
            onChange={(val) => handleSelectFilter('duration', val)}
            scrollable
          />
          <Choices
            label="Broadcast"
            choices={EVENT_CHOICES}
            value={options.eventType ?? 'any'}
            onChange={(val) => handleSelectFilter('eventType', val)}
            scrollable
          />
          <Choices
            label="Language"
            choices={LANGUAGE_CHOICES}
            value={options.language ?? ''}
            onChange={(val) => handleSelectFilter('language', val)}
            scrollable
          />
          <Choices
            label="Results"
            choices={COUNT_CHOICES}
            value={options.count}
            onChange={(val) => handleSelectFilter('count', val)}
            scrollable
          />
          <View style={styles.filterFooterRow}>
            <View style={styles.filterToggleRow}>
              <PressableFeedback
                accessibilityRole="button"
                onPress={() =>
                  handleSelectFilter('definition', options.definition === 'high' ? 'any' : 'high')
                }
                style={[
                  styles.filterTogglePill,
                  options.definition === 'high' && styles.filterTogglePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterToggleText,
                    options.definition === 'high' && styles.filterToggleTextActive,
                  ]}
                >
                  HD only
                </Text>
              </PressableFeedback>
              <PressableFeedback
                accessibilityRole="button"
                onPress={() =>
                  handleSelectFilter(
                    'caption',
                    options.caption === 'closedCaption' ? 'any' : 'closedCaption',
                  )
                }
                style={[
                  styles.filterTogglePill,
                  options.caption === 'closedCaption' && styles.filterTogglePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterToggleText,
                    options.caption === 'closedCaption' && styles.filterToggleTextActive,
                  ]}
                >
                  With captions (CC)
                </Text>
              </PressableFeedback>
            </View>
            {activeFilterCount > 0 && (
              <PressableFeedback
                accessibilityRole="button"
                onPress={handleResetFilters}
                style={styles.resetBtn}
              >
                <RotateCcw size={12} color={ink.accent} strokeWidth={2} />
                <Text style={styles.resetBtnText}>Reset</Text>
              </PressableFeedback>
            )}
          </View>
        </View>
      )}

      {/* Compact Horizontal Discovery Strip (Pinned + Recent or Starters) */}
      {(savedSearches.length > 0 || searchHistory.length > 0 || !searchedOnce) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickRail}
        >
          {savedSearches.map((p) => (
            <View key={p.id} style={styles.pinnedChip}>
              <PressableFeedback
                accessibilityRole="button"
                onPress={() => handleQuickQuery(p.query, p.options)}
                style={styles.pinnedChipMain}
              >
                <Pin size={11} color={ink.accent} strokeWidth={2} />
                <Text numberOfLines={1} style={styles.pinnedChipText}>
                  {p.query}
                </Text>
              </PressableFeedback>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Unpin ${p.query}`}
                onPress={() => removeSavedSearch(p.id)}
                hitSlop={6}
              >
                <X size={12} color={ink.quiet} strokeWidth={2} />
              </PressableFeedback>
            </View>
          ))}

          {searchHistory.slice(0, 6).map((q) => (
            <PressableFeedback
              key={`recent:${q}`}
              accessibilityRole="button"
              onPress={() => handleQuickQuery(q)}
              style={styles.recentChip}
            >
              <Clock size={11} color={ink.quiet} strokeWidth={1.9} />
              <Text numberOfLines={1} style={styles.recentChipText}>
                {q}
              </Text>
            </PressableFeedback>
          ))}

          {savedSearches.length === 0 &&
            searchHistory.length === 0 &&
            STARTER_QUERIES.map((q) => (
              <PressableFeedback
                key={`starter:${q}`}
                accessibilityRole="button"
                onPress={() => handleQuickQuery(q)}
                style={styles.recentChip}
              >
                <Text numberOfLines={1} style={styles.recentChipText}>
                  {q}
                </Text>
              </PressableFeedback>
            ))}
        </ScrollView>
      )}

      {!!error && <ErrorText>{error}</ErrorText>}

      {/* Results Summary Strip */}
      {items.length > 0 && (
        <View style={styles.resultsBar}>
          <Text style={ui.small}>
            {items.length} {items.length === 1 ? 'video' : 'videos'}
            {outlierCount > 0 ? ` · ${outlierCount} Outlier` : ''}
            {todayQuotaUsed > 0
              ? ` · ${todayQuotaUsed.toLocaleString()}/${DAILY_YOUTUBE_QUOTA_LIMIT.toLocaleString()} quota`
              : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => void handleCopySignalPrompt()}
              style={styles.pinAction}
            >
              {copiedPrompt ? (
                <Check size={12} color={ink.live} strokeWidth={2.2} />
              ) : (
                <Copy size={12} color={ink.accent} strokeWidth={2} />
              )}
              <Text style={[styles.pinActionText, { color: copiedPrompt ? ink.live : ink.accent }]}>
                {copiedPrompt ? 'کپی شد' : 'کپی پرامپت'}
              </Text>
            </PressableFeedback>
            {!!query.trim() && (
              <PressableFeedback
                accessibilityRole="button"
                onPress={handleTogglePin}
                style={[styles.pinAction, matchedPinned && styles.pinActionActive]}
              >
                <Pin
                  size={12}
                  color={matchedPinned ? ink.accent : ink.secondary}
                  strokeWidth={2}
                />
                <Text style={[styles.pinActionText, matchedPinned && { color: ink.accent }]}>
                  {matchedPinned ? 'Pinned' : 'Pin query'}
                </Text>
              </PressableFeedback>
            )}
          </View>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={items}
          keyExtractor={videoKeyExtractor}
          renderItem={renderVideo}
          ListHeaderComponent={header}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          updateCellsBatchingPeriod={50}
          windowSize={5}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: Math.max(insets.bottom, 16) + 92 },
          ]}
          ItemSeparatorComponent={ListGap}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            !searching ? (
              <View style={styles.emptyBox}>
                <Search size={24} color={ink.quiet} strokeWidth={1.6} />
                <Text style={styles.emptyText}>
                  {searchedOnce
                    ? 'No videos matched that search.'
                    : 'Search public YouTube videos and tap any thumbnail to watch in Cinema mode.'}
                </Text>
              </View>
            ) : undefined
          }
          ListFooterComponent={
            nextPage ? (
              <View style={styles.footerWrap}>
                <Action
                  title={loadingMore ? 'Loading...' : 'Load more videos'}
                  busy={loadingMore}
                  onPress={() => void runSearch(query, options, nextPage)}
                />
              </View>
            ) : undefined
          }
        />

        <VideoPlayerModal
          video={playing}
          queue={items}
          onSelect={setPlaying}
          onClose={() => setPlaying(null)}
          saved={playing ? savedSet.has(playing.id) : false}
          onToggleSave={toggleSavedVideo}
        />

        <GeminiAnalyzerModal
          request={analyzerReq}
          onClose={() => setAnalyzerReq(null)}
        />
      </SafeAreaView>
    </View>
  );
}

function videoKeyExtractor(item: Video) {
  return item.id;
}

function ListGap() {
  return <View style={{ height: 14 }} />;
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
  header: {
    gap: 11,
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pageTitle: {
    color: ink.text,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  keyPillReady: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  keyPillMissing: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  keyPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  keyCard: {
    backgroundColor: ink.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 9,
  },
  keyHint: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  keyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  keyInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: 11,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    color: ink.text,
    fontSize: 13,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  searchInput: {
    flex: 1,
    height: 42,
    color: ink.text,
    fontSize: 14,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: 0,
  },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    position: 'relative',
  },
  filterBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  filterBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    minWidth: 15,
    height: 15,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accent,
    paddingHorizontal: 3,
  },
  filterBadgeText: {
    color: ink.black,
    fontSize: 9.5,
    fontWeight: '800',
  },
  goBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accent,
  },
  filterPanel: {
    backgroundColor: ink.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 10,
  },
  filterFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  filterToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flex: 1,
  },
  filterTogglePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  filterTogglePillActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  filterToggleText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  filterToggleTextActive: {
    color: ink.accent,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  resetBtnText: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
  },
  quickRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 8,
  },
  pinnedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    paddingRight: 8,
    height: 31,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  pinnedChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pinnedChipText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 150,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 31,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  recentChipText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '500',
    maxWidth: 150,
  },
  resultsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  pinAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  pinActionActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  pinActionText: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 48,
    paddingHorizontal: 24,
  },
  emptyText: {
    color: ink.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  footerWrap: {
    alignItems: 'center',
    paddingTop: 16,
    paddingBottom: 6,
  },
});
