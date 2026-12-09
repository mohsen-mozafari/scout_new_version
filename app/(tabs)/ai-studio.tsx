import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  Check,
  Copy,
  Database,
  Eye,
  Flame,
  Info,
  MessageSquare,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { Action, ErrorText, ui } from '@/components/scout/DeskUI';
import {
  GeminiAnalyzerModal,
  type AnalyzerRequest,
} from '@/components/scout/GeminiAnalyzerModal';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey } from '@/lib/scout/connection';
import {
  analyzeChannelWithGemini,
  analyzeVideoWithGemini,
  chatWithGemini,
  clearAllCachedAnalyses,
  deleteCachedAnalysis,
  listCachedAnalyses,
  STUDIO_TRANSPARENCY_NOTE,
  type CachedAnalysis,
  type GeminiChatMessage,
} from '@/lib/scout/gemini';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { useResearch } from '@/lib/scout/research-store';
import {
  buildDailySignalPrompt,
  detectContentGaps,
  detectOutliers,
  formatCompactNumber,
} from '@/lib/scout/signals';
import { ink } from '@/lib/scout/theme';
import {
  fetchChannelIntel,
  fetchVideoIntel,
  fetchVideoTranscript,
  parseYouTubeTarget,
} from '@/lib/scout/youtube-intel';

type StudioTab = 'signals' | 'chat' | 'cache';

const QUICK_PROMPTS = [
  '۳ تیتر فارسی کنجکاوی‌برانگیز پیشنهاد بده',
  'قلاب ۱۵ ثانیه اول رو بومی‌سازی کن',
  'الگوی موفق تامنیل‌ها چیست؟',
  'شکاف محتوایی این کانال کجاست؟',
];

export default function AiStudioScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { key: geminiKey, hasKey, model, dailyCount } = useGeminiConnection();

  const spaceStories = useNews((s) => s.space.items);
  const ytNewsStories = useNews((s) => s.youtube.items);
  const savedStories = useSaved((s) => s.items);
  const lastSearch = useResearch((s) => s.lastSearch);
  const savedVideos = useResearch((s) => s.savedVideos);

  const [tab, setTab] = useState<StudioTab>('signals');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [modalReq, setModalReq] = useState<AnalyzerRequest | null>(null);

  // Route B: Dedicated Chat & Link/Handle Analyzer state
  const [targetInput, setTargetInput] = useState('');
  const [includeThumbnails, setIncludeThumbnails] = useState(true);
  const [activeAnalysis, setActiveAnalysis] = useState<CachedAnalysis | null>(null);
  const [activeFromCache, setActiveFromCache] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [analyzeError, setAnalyzeError] = useState('');

  const [messages, setMessages] = useState<GeminiChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');

  // Cache tab
  const [cachedItems, setCachedItems] = useState<CachedAnalysis[]>([]);
  const [loadingCache, setLoadingCache] = useState(false);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const refreshCacheList = useCallback(async () => {
    setLoadingCache(true);
    try {
      const items = await listCachedAnalyses();
      setCachedItems(items);
    } finally {
      setLoadingCache(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'cache') return () => {};
    let active = true;
    void listCachedAnalyses().then((items) => {
      if (active) setCachedItems(items);
    });
    return () => {
      active = false;
    };
  }, [tab]);

  // Combine real stories & videos without spending any API quota
  const allStories = useMemo(() => {
    const map = new Map<string, (typeof spaceStories)[number]>();
    for (const s of [...spaceStories, ...ytNewsStories, ...savedStories]) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    return [...map.values()].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
  }, [savedStories, spaceStories, ytNewsStories]);

  const allVideos = useMemo(() => {
    const map = new Map<string, (typeof savedVideos)[number]>();
    for (const v of [...(lastSearch?.items ?? []), ...savedVideos]) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return [...map.values()];
  }, [lastSearch, savedVideos]);

  const outliers = useMemo(() => detectOutliers(allVideos), [allVideos]);

  const outlierEntries = useMemo(
    () =>
      allVideos
        .map((video) => ({ video, signal: outliers[video.id] }))
        .filter((item) => item.signal?.isOutlier === true)
        .sort((a, b) => (b.signal?.ratio ?? 0) - (a.signal?.ratio ?? 0)),
    [allVideos, outliers],
  );

  const contentGaps = useMemo(
    () => detectContentGaps(allStories, allVideos),
    [allStories, allVideos],
  );

  const handleCopyDailyPrompt = useCallback(async () => {
    const prompt = buildDailySignalPrompt({
      stories: allStories,
      videos: allVideos,
      outliers,
      gaps: contentGaps,
    });
    await Clipboard.setStringAsync(prompt);
    setCopiedPrompt(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedPrompt(false), 1800);
  }, [allStories, allVideos, contentGaps, outliers]);

  const handleAnalyzeTarget = useCallback(
    async (forceRefresh = false) => {
      const parsed = parseYouTubeTarget(targetInput);
      if (!parsed) {
        setAnalyzeError('لینک معتبر یوتیوب (ویدیو یا کانال) یا @handle کانال را وارد کنید. مثال: @Veritasium');
        return;
      }

      const ytKey = (await getKey()).trim();
      if (!ytKey) {
        setAnalyzeError('برای دریافت آمار واقعی یوتیوب، کلید YouTube Data API را در Library → Settings وارد کنید.');
        return;
      }

      if (!geminiKey?.trim()) {
        setAnalyzeError('کلید Google Gemini API در Library → Settings → Google Gemini AI ثبت نشده است.');
        return;
      }

      setAnalyzeError('');
      setChatError('');
      setAnalyzing(true);
      setActiveFromCache(false);

      try {
        if (parsed.kind === 'video') {
          setAnalyzeStage('در حال دریافت آمار واقعی ویدیو، میانگین کانال و زیرنویس...');
          const [intel, transcript] = await Promise.all([
            fetchVideoIntel(parsed.videoId, ytKey),
            fetchVideoTranscript(parsed.videoId),
          ]);
          setAnalyzeStage(
            includeThumbnails
              ? `در حال تحلیل هوشمند و مقایسه تامنیل‌ها با ${model}...`
              : `در حال تحلیل هوشمند با ${model}...`,
          );
          const res = await analyzeVideoWithGemini({
            intel,
            transcript,
            apiKey: geminiKey,
            model,
            includeThumbnails,
            forceRefresh,
          });
          setActiveAnalysis(res.analysis);
          setActiveFromCache(res.fromCache);
          setMessages([
            {
              role: 'model',
              text: res.analysis.markdown,
              createdAt: Date.now(),
            },
          ]);
        } else {
          setAnalyzeStage('در حال دریافت ویدیوهای پربازدید و اخیر کانال از YouTube API...');
          const intel = await fetchChannelIntel(
            { channelId: parsed.channelId, handle: parsed.handle },
            ytKey,
          );
          setAnalyzeStage(
            includeThumbnails
              ? `در حال تحلیل دسته‌ای تامنیل‌ها و ویدیوهای Outlier کانال با ${model}...`
              : `در حال تحلیل کانال با ${model}...`,
          );
          const res = await analyzeChannelWithGemini({
            intel,
            apiKey: geminiKey,
            model,
            includeThumbnails,
            forceRefresh,
          });
          setActiveAnalysis(res.analysis);
          setActiveFromCache(res.fromCache);
          setMessages([
            {
              role: 'model',
              text: res.analysis.markdown,
              createdAt: Date.now(),
            },
          ]);
        }
      } catch (err) {
        setAnalyzeError(err instanceof Error ? err.message : 'تحلیل انجام نشد.');
      } finally {
        setAnalyzing(false);
        setAnalyzeStage('');
      }
    },
    [geminiKey, includeThumbnails, model, targetInput],
  );

  const handleSendChat = useCallback(
    async (overrideText?: string) => {
      const clean = (overrideText ?? chatInput).trim();
      if (!clean || chatBusy) return;
      if (!geminiKey?.trim()) {
        setChatError('ابتدا کلید Google Gemini API را در تنظیمات (Library → Settings) وارد کنید.');
        return;
      }

      const nextMessages: GeminiChatMessage[] = [
        ...messages,
        { role: 'user', text: clean, createdAt: Date.now() },
      ];
      setMessages(nextMessages);
      if (!overrideText) setChatInput('');
      setChatError('');
      setChatBusy(true);

      try {
        const reply = await chatWithGemini({
          messages: nextMessages,
          contextSummary: activeAnalysis?.contextForChat,
          apiKey: geminiKey,
          model,
        });
        setMessages((prev) => [...prev, { role: 'model', text: reply, createdAt: Date.now() }]);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'پاسخ Gemini دریافت نشد.');
      } finally {
        setChatBusy(false);
      }
    },
    [activeAnalysis, chatBusy, chatInput, geminiKey, messages, model],
  );

  const handleDeleteCacheItem = useCallback(async (cacheKey: string) => {
    await deleteCachedAnalysis(cacheKey);
    setCachedItems((prev) => prev.filter((item) => item.cacheKey !== cacheKey));
  }, []);

  const handleClearCache = useCallback(async () => {
    await clearAllCachedAnalyses();
    setCachedItems([]);
  }, []);

  return (
    <View style={styles.screen}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.flex1}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Compact Top Header */}
          <View style={styles.topHeader}>
            <View style={styles.titleCluster}>
              <Sparkles size={18} color={ink.accent} strokeWidth={2} />
              <Text style={styles.screenTitle}>AI Studio</Text>
              <View style={styles.quotaBadge}>
                <Text style={styles.quotaBadgeText}>
                  {hasKey ? `${model.replace('gemini-', '')} · ${dailyCount}` : 'کلید ثبت نشده'}
                </Text>
              </View>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="تنظیمات کلید Gemini"
              onPress={() => router.navigate('/library')}
              style={styles.settingsBtn}
            >
              <Settings size={16} color={ink.secondary} strokeWidth={1.9} />
            </PressableFeedback>
          </View>

          {/* Segmented Mode Switcher */}
          <View style={styles.segmentRow}>
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => setTab('signals')}
              style={[styles.segmentBtn, tab === 'signals' && styles.segmentBtnActive]}
            >
              <Flame
                size={14}
                color={tab === 'signals' ? ink.accent : ink.quiet}
                strokeWidth={2}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentText, tab === 'signals' && styles.segmentTextActive]}
              >
                سیگنال روز
              </Text>
            </PressableFeedback>

            <PressableFeedback
              accessibilityRole="button"
              onPress={() => setTab('chat')}
              style={[styles.segmentBtn, tab === 'chat' && styles.segmentBtnActive]}
            >
              <MessageSquare
                size={14}
                color={tab === 'chat' ? ink.accent : ink.quiet}
                strokeWidth={2}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentText, tab === 'chat' && styles.segmentTextActive]}
              >
                تحلیل و چت
              </Text>
            </PressableFeedback>

            <PressableFeedback
              accessibilityRole="button"
              onPress={() => setTab('cache')}
              style={[styles.segmentBtn, tab === 'cache' && styles.segmentBtnActive]}
            >
              <Database
                size={14}
                color={tab === 'cache' ? ink.accent : ink.quiet}
                strokeWidth={2}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentText, tab === 'cache' && styles.segmentTextActive]}
              >
                کش محلی
              </Text>
            </PressableFeedback>
          </View>

          {/* TAB 1: SIGNALS (ZERO AI QUOTA) */}
          {tab === 'signals' && (
            <ScrollView
              style={styles.flex1}
              contentContainerStyle={[
                styles.scrollBody,
                { paddingBottom: Math.max(insets.bottom, 16) + 96 },
              ]}
              showsVerticalScrollIndicator={false}
            >
              {/* Copy Ready Prompt Hero Card */}
              <View style={styles.promptCard}>
                <View style={styles.promptHeader}>
                  <Text style={styles.sectionTitle}>بسته سیگنال امروز (بدون مصرف سهمیه AI)</Text>
                  <Text style={styles.promptStats}>
                    {allStories.length} خبر · {outlierEntries.length} Outlier · {contentGaps.length} شکاف
                  </Text>
                </View>
                <Text style={styles.promptDesc}>
                  خبرهای فیلترشده فضایی + ویدیوهای Outlier + آمار واقعی در یک پرامپت مهندسی‌شده آماده کپی برای ChatGPT، Gemini یا Claude.
                </Text>
                <Action
                  title={copiedPrompt ? 'پرامپت آماده کپی شد' : 'کپی پرامپت آماده'}
                  primary
                  onPress={() => void handleCopyDailyPrompt()}
                  icon={
                    copiedPrompt ? (
                      <Check size={14} color={ink.black} strokeWidth={2.3} />
                    ) : (
                      <Copy size={14} color={ink.black} strokeWidth={2.1} />
                    )
                  }
                />
              </View>

              {/* Content Gaps Section */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeadRow}>
                  <Text style={styles.sectionTitle}>شکاف‌های محتوایی (Content Gaps)</Text>
                  <Text style={ui.small}>خبر داغ در برابر پوشش یوتیوب</Text>
                </View>

                {contentGaps.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      ابتدا در تب Space خبرهای امروز را بارگذاری کنید تا شکاف‌های محتوایی محاسبه شوند.
                    </Text>
                  </View>
                ) : (
                  contentGaps.slice(0, 6).map((gap) => (
                    <View key={gap.id} style={styles.gapCard}>
                      <View style={styles.gapTopRow}>
                        <View
                          style={[
                            styles.statusPill,
                            gap.status === 'untapped'
                              ? styles.statusUntapped
                              : gap.status === 'low-coverage'
                                ? styles.statusLow
                                : styles.statusSat,
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.statusPillText,
                              {
                                color:
                                  gap.status === 'untapped'
                                    ? ink.live
                                    : gap.status === 'low-coverage'
                                      ? ink.amber
                                      : ink.quiet,
                              },
                            ]}
                          >
                            {gap.status === 'untapped'
                              ? 'بدون ویدیو'
                              : gap.status === 'low-coverage'
                                ? 'پوشش کم'
                                : 'پوشش بالا'}
                          </Text>
                        </View>
                        <Text style={styles.scoreText}>امتیاز شکاف {gap.gapScore}/100</Text>
                      </View>
                      <Text numberOfLines={2} style={styles.cardHeadline}>
                        {gap.headline}
                      </Text>
                      <Text style={ui.small}>
                        {gap.source} · {gap.newsCount} منبع خبری · {gap.youtubeMatches} ویدیو در نتایج فعلی
                      </Text>
                    </View>
                  ))
                )}
              </View>

              {/* Outliers Section */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeadRow}>
                  <Text style={styles.sectionTitle}>ویدیوهای Outlier</Text>
                  <Text style={ui.small}>رشد غیرعادی نسبت به میانگین</Text>
                </View>

                {outlierEntries.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      هنوز ویدیوی Outlier در نتایج فعلی شناسایی نشده است. در تب Youtube یک جستجو انجام دهید.
                    </Text>
                  </View>
                ) : (
                  outlierEntries.slice(0, 8).map(({ video, signal }) => (
                    <View key={video.id} style={styles.outlierCard}>
                      <View style={styles.gapTopRow}>
                        <View style={styles.outlierBadge}>
                          <TrendingUp size={12} color={ink.amber} strokeWidth={2.2} />
                          <Text numberOfLines={1} style={styles.outlierBadgeText}>
                            {signal?.badgeLabel}
                          </Text>
                        </View>
                        <Text style={ui.small}>
                          {formatCompactNumber(signal?.views ?? 0)} ویو
                        </Text>
                      </View>
                      <Text numberOfLines={2} style={styles.cardHeadline}>
                        {video.title}
                      </Text>
                      <Text style={ui.small}>
                        {video.channel} · میانگین پایه {formatCompactNumber(signal?.baselineViews ?? 0)}
                      </Text>
                      <View style={styles.inlineActions}>
                        <Action
                          title="تحلیل ویدیو"
                          onPress={() =>
                            setModalReq({
                              kind: 'video',
                              videoId: video.id,
                              title: video.title,
                              channel: video.channel,
                            })
                          }
                          icon={<Sparkles size={12.5} color={ink.accent} strokeWidth={2} />}
                        />
                        {!!video.channelId && (
                          <Action
                            title="تحلیل کانال"
                            onPress={() =>
                              setModalReq({
                                kind: 'channel',
                                channelId: video.channelId,
                                title: video.channel,
                              })
                            }
                            icon={<Radio size={12.5} color={ink.nebula} strokeWidth={2} />}
                          />
                        )}
                      </View>
                    </View>
                  ))
                )}
              </View>
            </ScrollView>
          )}

          {/* TAB 2: CHAT & LINK / HANDLE ANALYZER (ROUTE B) */}
          {tab === 'chat' && (
            <View style={styles.flex1}>
              <ScrollView
                style={styles.flex1}
                contentContainerStyle={[
                  styles.scrollBody,
                  { paddingBottom: 18 },
                ]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.analyzerBox}>
                  <Text style={styles.sectionTitle}>تحلیل لینک ویدیو، کانال یا @handle</Text>
                  <Input
                    value={targetInput}
                    onChangeText={setTargetInput}
                    placeholder="مثال: @Veritasium یا لینک ویدیو / کانال یوتیوب"
                    placeholderTextColor={ink.quiet}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.targetInput}
                    returnKeyType="go"
                    onSubmitEditing={() => void handleAnalyzeTarget(false)}
                  />
                  <View style={styles.analyzerControls}>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => setIncludeThumbnails((prev) => !prev)}
                      style={[
                        styles.thumbPill,
                        includeThumbnails && styles.thumbPillActive,
                      ]}
                    >
                      <Eye
                        size={12.5}
                        color={includeThumbnails ? ink.accent : ink.quiet}
                        strokeWidth={2}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.thumbPillText,
                          includeThumbnails && { color: ink.accent },
                        ]}
                      >
                        مقایسه ۵ تا ۸ تامنیل
                      </Text>
                    </PressableFeedback>

                    <Action
                      title={analyzing ? 'در حال تحلیل...' : 'تحلیل هوشمند'}
                      primary
                      busy={analyzing}
                      disabled={analyzing || !targetInput.trim()}
                      onPress={() => void handleAnalyzeTarget(false)}
                      icon={<Sparkles size={13} color={ink.black} strokeWidth={2.1} />}
                    />
                  </View>

                  {analyzing && !!analyzeStage && (
                    <View style={styles.stageRow}>
                      <Spinner size="sm" />
                      <Text style={styles.stageText}>{analyzeStage}</Text>
                    </View>
                  )}

                  {!!analyzeError && <ErrorText>{analyzeError}</ErrorText>}
                </View>

                {activeAnalysis && (
                  <View style={styles.activeMetaCard}>
                    <View style={styles.gapTopRow}>
                      <Text style={styles.activeMetaTitle} numberOfLines={1}>
                        {activeAnalysis.title}
                      </Text>
                      <Action
                        title="تازه‌سازی"
                        onPress={() => void handleAnalyzeTarget(true)}
                        icon={<RefreshCw size={12} color={ink.accent} strokeWidth={2} />}
                      />
                    </View>
                    <Text style={styles.activeMetaStats}>{activeAnalysis.statsSummary}</Text>
                    <Text style={styles.activeMetaNote}>
                      {activeFromCache ? 'از کش محلی (۰ مصرف سهمیه)' : `مدل: ${activeAnalysis.model}`}
                      {activeAnalysis.thumbnailsAnalyzed > 0
                        ? ` · ${activeAnalysis.thumbnailsAnalyzed} تامنیل تحلیل شد`
                        : ''}
                    </Text>
                    {!!activeAnalysis.transcriptNote && (
                      <Text style={styles.activeMetaNote}>{activeAnalysis.transcriptNote}</Text>
                    )}
                    <View style={styles.transparencyRow}>
                      <Info size={12.5} color={ink.quiet} strokeWidth={2} />
                      <Text style={styles.transparencyText}>{STUDIO_TRANSPARENCY_NOTE}</Text>
                    </View>
                  </View>
                )}

                {/* Quick prompts */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickRow}
                >
                  {QUICK_PROMPTS.map((prompt) => (
                    <PressableFeedback
                      key={prompt}
                      accessibilityRole="button"
                      onPress={() => void handleSendChat(prompt)}
                      style={styles.quickChip}
                    >
                      <Text numberOfLines={1} style={styles.quickChipText}>
                        {prompt}
                      </Text>
                    </PressableFeedback>
                  ))}
                </ScrollView>

                {/* Chat thread */}
                {messages.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      لینک یک ویدیو یا @handle کانال را بالا وارد کنید، یا مستقیم سؤال استراتژیک خود را پایین بپرسید.
                    </Text>
                  </View>
                ) : (
                  <View style={styles.chatList}>
                    {messages.map((msg, index) => (
                      <View
                        key={`${msg.createdAt}-${index}`}
                        style={[
                          styles.chatBubble,
                          msg.role === 'user' ? styles.chatBubbleUser : styles.chatBubbleModel,
                        ]}
                      >
                        <Text selectable style={styles.chatBubbleText}>
                          {msg.text}
                        </Text>
                      </View>
                    ))}
                    {chatBusy && (
                      <View style={styles.chatBubbleModel}>
                        <Spinner size="sm" />
                      </View>
                    )}
                  </View>
                )}

                {!!chatError && <ErrorText>{chatError}</ErrorText>}
              </ScrollView>

              {/* Chat Composer */}
              <View
                style={[
                  styles.composerWrap,
                  { paddingBottom: Math.max(insets.bottom, 12) + 74 },
                ]}
              >
                <Input
                  value={chatInput}
                  onChangeText={setChatInput}
                  placeholder="درباره ویدیو، کانال یا ایده محتوا سؤال بپرسید..."
                  placeholderTextColor={ink.quiet}
                  style={styles.chatInput}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSendChat()}
                />
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="ارسال پیام به Gemini"
                  onPress={() => void handleSendChat()}
                  isDisabled={chatBusy || !chatInput.trim()}
                  style={[
                    styles.sendBtn,
                    (!chatInput.trim() || chatBusy) && styles.sendBtnDisabled,
                  ]}
                >
                  <Send size={16} color={ink.black} strokeWidth={2.2} />
                </PressableFeedback>
              </View>
            </View>
          )}

          {/* TAB 3: LOCAL CACHE (ZERO QUOTA REPLAY) */}
          {tab === 'cache' && (
            <ScrollView
              style={styles.flex1}
              contentContainerStyle={[
                styles.scrollBody,
                { paddingBottom: Math.max(insets.bottom, 16) + 96 },
              ]}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.sectionHeadRow}>
                <Text style={styles.sectionTitle}>
                  تحلیل‌های ذخیره‌شده ({cachedItems.length})
                </Text>
                {cachedItems.length > 0 && (
                  <Action
                    title="پاک‌سازی همه"
                    onPress={() => void handleClearCache()}
                    icon={<Trash2 size={12.5} color={ink.danger} strokeWidth={2} />}
                  />
                )}
              </View>

              <Text style={styles.cacheHint}>
                مرور دوباره هر تحلیل از کش محلی هیچ سهمیه‌ای از Gemini API مصرف نمی‌کند.
              </Text>

              {loadingCache ? (
                <View style={styles.emptyCard}>
                  <Spinner size="sm" />
                </View>
              ) : cachedItems.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Database size={22} color={ink.quiet} strokeWidth={1.7} />
                  <Text style={styles.emptyText}>
                    هنوز تحلیلی در کش محلی ذخیره نشده است.
                  </Text>
                </View>
              ) : (
                cachedItems.map((item) => (
                  <View key={item.cacheKey} style={styles.cacheCard}>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => setModalReq({ kind: 'cached', cached: item })}
                      style={styles.cacheCardMain}
                    >
                      <View style={styles.gapTopRow}>
                        <Text style={styles.cacheKind}>
                          {item.kind === 'channel' ? 'تحلیل کانال' : 'تحلیل ویدیو'} · {item.model}
                        </Text>
                        <Text style={ui.small}>
                          {new Date(item.createdAt).toLocaleDateString()}
                        </Text>
                      </View>
                      <Text numberOfLines={2} style={styles.cardHeadline}>
                        {item.title}
                      </Text>
                      <Text numberOfLines={1} style={ui.small}>
                        {item.statsSummary}
                      </Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="حذف از کش"
                      onPress={() => void handleDeleteCacheItem(item.cacheKey)}
                      style={styles.deleteBtn}
                    >
                      <Trash2 size={14} color={ink.quiet} strokeWidth={1.9} />
                    </PressableFeedback>
                  </View>
                ))
              )}
            </ScrollView>
          )}
        </KeyboardAvoidingView>

        <GeminiAnalyzerModal
          request={modalReq}
          onClose={() => {
            setModalReq(null);
            if (tab === 'cache') void refreshCacheList();
          }}
        />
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
  flex1: {
    flex: 1,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
  },
  titleCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  screenTitle: {
    color: ink.text,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  quotaBadge: {
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  quotaBadgeText: {
    color: ink.secondary,
    fontSize: 11,
    fontWeight: '600',
  },
  settingsBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  segmentBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  segmentText: {
    color: ink.secondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  segmentTextActive: {
    color: ink.accent,
  },
  scrollBody: {
    paddingHorizontal: 16,
    gap: 14,
  },
  promptCard: {
    padding: 16,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    gap: 10,
    alignItems: 'flex-end',
  },
  promptHeader: {
    width: '100%',
    gap: 4,
    alignItems: 'flex-end',
  },
  promptStats: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  promptDesc: {
    color: ink.secondary,
    fontSize: 13,
    lineHeight: 20,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    color: ink.text,
    fontSize: 15,
    fontWeight: '700',
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  gapCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 7,
  },
  outlierCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 8,
  },
  gapTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusUntapped: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.live,
  },
  statusLow: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amber,
  },
  statusSat: {
    backgroundColor: ink.surfaceSoft,
    borderColor: ink.line,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  scoreText: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  cardHeadline: {
    color: ink.text,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  outlierBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amber,
  },
  outlierBadgeText: {
    color: ink.amber,
    fontSize: 11.5,
    fontWeight: '700',
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 2,
  },
  emptyCard: {
    padding: 20,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    color: ink.secondary,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    writingDirection: 'rtl',
  },
  analyzerBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 10,
  },
  targetInput: {
    color: ink.text,
    backgroundColor: ink.bg,
    borderColor: ink.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  analyzerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  thumbPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ink.bg,
    borderWidth: 1,
    borderColor: ink.line,
  },
  thumbPillActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  thumbPillText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stageText: {
    flex: 1,
    color: ink.secondary,
    fontSize: 12,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  activeMetaCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    gap: 6,
  },
  activeMetaTitle: {
    flex: 1,
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  activeMetaStats: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '600',
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  activeMetaNote: {
    color: ink.secondary,
    fontSize: 11.5,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  transparencyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingTop: 2,
  },
  transparencyText: {
    flex: 1,
    color: ink.quiet,
    fontSize: 11,
    lineHeight: 16,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  quickRow: {
    gap: 8,
    paddingVertical: 2,
  },
  quickChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  quickChipText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chatList: {
    gap: 10,
  },
  chatBubble: {
    padding: 13,
    borderRadius: 15,
    maxWidth: '94%',
  },
  chatBubbleUser: {
    alignSelf: 'flex-end',
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  chatBubbleModel: {
    alignSelf: 'flex-start',
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  chatBubbleText: {
    color: ink.text,
    fontSize: 13.5,
    lineHeight: 22,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  composerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    backgroundColor: ink.panel,
  },
  chatInput: {
    flex: 1,
    color: ink.text,
    backgroundColor: ink.bg,
    borderColor: ink.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: ink.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
  cacheHint: {
    color: ink.secondary,
    fontSize: 12,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  cacheCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 13,
    borderRadius: 15,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  cacheCardMain: {
    flex: 1,
    gap: 5,
  },
  cacheKind: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
  },
  deleteBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: ink.surfaceSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
