import * as Clipboard from 'expo-clipboard';
import { Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  Check,
  Copy,
  Database,
  Eye,
  FileText,
  Info,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Action, ErrorText, ui } from '@/components/scout/DeskUI';
import { getKey } from '@/lib/scout/connection';
import {
  analyzeChannelWithGemini,
  analyzeVideoWithGemini,
  chatWithGemini,
  getCachedAnalysis,
  STUDIO_TRANSPARENCY_NOTE,
  type CachedAnalysis,
  type GeminiChatMessage,
} from '@/lib/scout/gemini';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import { ink } from '@/lib/scout/theme';
import {
  fetchChannelIntel,
  fetchVideoIntel,
  fetchVideoTranscript,
} from '@/lib/scout/youtube-intel';

export type AnalyzerRequest =
  | {
      kind: 'video';
      videoId: string;
      title: string;
      channel?: string;
    }
  | {
      kind: 'channel';
      channelId?: string;
      handle?: string;
      title: string;
    }
  | {
      kind: 'cached';
      cached: CachedAnalysis;
    };

export function GeminiAnalyzerModal({
  request,
  onClose,
}: {
  request: AnalyzerRequest | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { key: geminiKey, model, dailyCount } = useGeminiConnection();

  const [analysis, setAnalysis] = useState<CachedAnalysis | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(false);
  const [stageLabel, setStageLabel] = useState('');
  const [error, setError] = useState('');
  const [includeThumbnails, setIncludeThumbnails] = useState(true);
  const [copied, setCopied] = useState(false);

  const [messages, setMessages] = useState<GeminiChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runAnalysis = useCallback(
    async (req: AnalyzerRequest, forceRefresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setError('');
      setChatError('');

      if (req.kind === 'cached' && !forceRefresh) {
        setAnalysis(req.cached);
        setFromCache(true);
        setLoading(false);
        return;
      }

      const targetKind = req.kind === 'cached' ? req.cached.kind : req.kind;
      const targetId =
        req.kind === 'cached'
          ? req.cached.targetId
          : req.kind === 'video'
            ? req.videoId
            : (req.channelId ?? req.handle ?? '');

      if (!forceRefresh && targetId) {
        const hit = await getCachedAnalysis(targetKind, targetId);
        if (hit && !controller.signal.aborted) {
          setAnalysis(hit);
          setFromCache(true);
          setLoading(false);
          return;
        }
      }

      const ytKey = (await getKey()).trim();
      if (!ytKey) {
        setError('برای جمع‌آوری آمار واقعی یوتیوب، ابتدا کلید YouTube Data API را در تنظیمات (Library → Settings) وارد کنید.');
        setLoading(false);
        return;
      }

      if (!geminiKey?.trim()) {
        setError('کلید Google Gemini API تنظیم نشده است. از بخش Library → Settings → Google Gemini AI کلید شخصی خود را ذخیره کنید.');
        setLoading(false);
        return;
      }

      setLoading(true);
      setFromCache(false);

      try {
        if (targetKind === 'video') {
          setStageLabel('در حال دریافت آمار واقعی ویدیو و میانگین کانال از YouTube API...');
          const [intel, transcript] = await Promise.all([
            fetchVideoIntel(targetId, ytKey, controller.signal),
            fetchVideoTranscript(targetId, controller.signal),
          ]);
          if (controller.signal.aborted) return;

          setStageLabel(
            includeThumbnails
              ? `در حال تحلیل هوشمند متن و مقایسه بصری تامنیل‌ها با ${model}...`
              : `در حال تحلیل هوشمند با ${model}...`,
          );

          const res = await analyzeVideoWithGemini({
            intel,
            transcript,
            apiKey: geminiKey,
            model,
            includeThumbnails,
            forceRefresh,
            signal: controller.signal,
          });
          if (!controller.signal.aborted) {
            setAnalysis(res.analysis);
            setFromCache(res.fromCache);
          }
        } else {
          setStageLabel('در حال دریافت ویدیوهای اخیر و پربازدید کانال از YouTube API...');
          const channelLookup =
            req.kind === 'channel'
              ? { channelId: req.channelId, handle: req.handle }
              : { channelId: targetId };
          const intel = await fetchChannelIntel(channelLookup, ytKey, controller.signal);
          if (controller.signal.aborted) return;

          setStageLabel(
            includeThumbnails
              ? `در حال تحلیل دسته‌ای ۵ تا ۸ تامنیل و الگوی Outlier کانال با ${model}...`
              : `در حال تحلیل استراتژی کانال با ${model}...`,
          );

          const res = await analyzeChannelWithGemini({
            intel,
            apiKey: geminiKey,
            model,
            includeThumbnails,
            forceRefresh,
            signal: controller.signal,
          });
          if (!controller.signal.aborted) {
            setAnalysis(res.analysis);
            setFromCache(res.fromCache);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'تحلیل هوشمند با خطا مواجه شد.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setStageLabel('');
        }
      }
    },
    [geminiKey, includeThumbnails, model],
  );

  useEffect(() => {
    if (!request) {
      abortRef.current?.abort();
      return () => {};
    }
    const timer = setTimeout(() => {
      setAnalysis(null);
      setMessages([]);
      setChatInput('');
      setError('');
      setChatError('');
      void runAnalysis(request, false);
    }, 0);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [request, runAnalysis]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async () => {
    if (!analysis) return;
    try {
      const payload = `${analysis.title}\n${analysis.statsSummary}\n\n${analysis.markdown}\n\n${analysis.transparencyNote}`;
      await Clipboard.setStringAsync(payload);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('کپی کردن متن ممکن نشد.');
    }
  }, [analysis]);

  const handleSendChat = useCallback(async () => {
    const clean = chatInput.trim();
    if (!clean || chatBusy || !analysis) return;
    if (!geminiKey?.trim()) {
      setChatError('کلید Gemini API در تنظیمات ثبت نشده است.');
      return;
    }

    const userMsg: GeminiChatMessage = { role: 'user', text: clean, createdAt: Date.now() };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setChatInput('');
    setChatError('');
    setChatBusy(true);

    try {
      const reply = await chatWithGemini({
        messages: nextHistory,
        contextSummary: analysis.contextForChat,
        apiKey: geminiKey,
        model,
      });
      setMessages((prev) => [...prev, { role: 'model', text: reply, createdAt: Date.now() }]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'پاسخ Gemini دریافت نشد.');
    } finally {
      setChatBusy(false);
    }
  }, [analysis, chatBusy, chatInput, geminiKey, messages, model]);

  if (!request) return null;

  const headerTitle =
    request.kind === 'cached'
      ? request.cached.title
      : request.title;
  const isChannel =
    request.kind === 'channel' || (request.kind === 'cached' && request.cached.kind === 'channel');

  return (
    <Modal
      visible={Boolean(request)}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.header,
            { paddingTop: Math.max(insets.top, 14) },
          ]}
        >
          <View style={styles.headerTitleWrap}>
            <View style={styles.badgeRow}>
              <Sparkles size={14} color={ink.accent} strokeWidth={2} />
              <Text style={styles.headerBadge}>
                {isChannel ? 'تحلیل هوشمند کانال' : 'تحلیل هوشمند ویدیو'}
              </Text>
              <Text style={styles.quotaPill}>امروز: {dailyCount}</Text>
            </View>
            <Text numberOfLines={2} style={styles.headerTitle}>
              {headerTitle}
            </Text>
          </View>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="بستن تحلیل‌گر"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <X size={18} color={ink.text} strokeWidth={2} />
          </PressableFeedback>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 16 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Controls bar */}
          <View style={styles.controlsRow}>
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => setIncludeThumbnails((prev) => !prev)}
              style={[
                styles.thumbToggle,
                includeThumbnails && styles.thumbToggleActive,
              ]}
            >
              <Eye
                size={13}
                color={includeThumbnails ? ink.accent : ink.quiet}
                strokeWidth={2}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.thumbToggleText,
                  includeThumbnails && { color: ink.accent },
                ]}
              >
                تحلیل بصری تامنیل‌ها {includeThumbnails ? '(فعال)' : '(خاموش)'}
              </Text>
            </PressableFeedback>

            <View style={styles.controlActions}>
              {analysis && (
                <Action
                  title={copied ? 'کپی شد' : 'کپی'}
                  onPress={() => void handleCopy()}
                  icon={
                    copied ? (
                      <Check size={13} color={ink.live} strokeWidth={2.2} />
                    ) : (
                      <Copy size={13} color={ink.secondary} strokeWidth={1.9} />
                    )
                  }
                />
              )}
              <Action
                title="تحلیل تازه"
                busy={loading}
                disabled={loading}
                onPress={() => void runAnalysis(request, true)}
                icon={<RefreshCw size={13} color={ink.accent} strokeWidth={1.9} />}
              />
            </View>
          </View>

          {loading && (
            <View style={styles.loadingCard}>
              <Spinner size="sm" />
              <Text style={styles.loadingText}>
                {stageLabel || 'در حال آماده‌سازی تحلیل هوشمند...'}
              </Text>
            </View>
          )}

          {!!error && (
            <View style={styles.errorBox}>
              <ErrorText>{error}</ErrorText>
              <Action
                title="تلاش مجدد"
                primary
                onPress={() => void runAnalysis(request, true)}
              />
            </View>
          )}

          {analysis && !loading && (
            <>
              {/* Real stats & cache status */}
              <View style={styles.metaCard}>
                <View style={styles.metaTopRow}>
                  <View
                    style={[
                      styles.cacheChip,
                      fromCache ? styles.cacheChipHit : styles.cacheChipLive,
                    ]}
                  >
                    <Database
                      size={11}
                      color={fromCache ? ink.live : ink.accent}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.cacheChipText,
                        { color: fromCache ? ink.live : ink.accent },
                      ]}
                    >
                      {fromCache ? 'کش محلی (۰ مصرف سهمیه)' : `تولید شده با ${analysis.model}`}
                    </Text>
                  </View>

                  {analysis.thumbnailsAnalyzed > 0 && (
                    <Text style={styles.metaSmall}>
                      {analysis.thumbnailsAnalyzed} تامنیل بررسی شد
                    </Text>
                  )}
                </View>

                <Text style={styles.statsLine}>{analysis.statsSummary}</Text>

                {!!analysis.transcriptNote && (
                  <View style={styles.noteRow}>
                    <FileText
                      size={13}
                      color={analysis.transcriptAvailable ? ink.live : ink.amber}
                      strokeWidth={2}
                    />
                    <Text style={styles.noteText}>{analysis.transcriptNote}</Text>
                  </View>
                )}

                <View style={styles.noteRow}>
                  <Info size={13} color={ink.quiet} strokeWidth={2} />
                  <Text style={styles.transparencyText}>
                    {analysis.transparencyNote || STUDIO_TRANSPARENCY_NOTE}
                  </Text>
                </View>
              </View>

              {/* Main Gemini output */}
              <View style={styles.outputCard}>
                <Text selectable style={styles.outputText}>
                  {analysis.markdown}
                </Text>
              </View>

              {/* Follow-up Chat */}
              <View style={styles.chatSection}>
                <Text style={styles.chatTitle}>گفت‌وگوی تکمیلی درباره این تحلیل</Text>
                {messages.map((msg, idx) => (
                  <View
                    key={`${msg.createdAt}-${idx}`}
                    style={[
                      styles.bubble,
                      msg.role === 'user' ? styles.userBubble : styles.modelBubble,
                    ]}
                  >
                    <Text selectable style={styles.bubbleText}>
                      {msg.text}
                    </Text>
                  </View>
                ))}
                {chatBusy && (
                  <View style={styles.modelBubble}>
                    <Spinner size="sm" />
                  </View>
                )}
                {!!chatError && <ErrorText>{chatError}</ErrorText>}
              </View>
            </>
          )}
        </ScrollView>

        {analysis && !loading && (
          <View
            style={[
              styles.composerBar,
              { paddingBottom: Math.max(insets.bottom, 10) },
            ]}
          >
            <Input
              value={chatInput}
              onChangeText={setChatInput}
              placeholder="سؤال تکمیلی بپرسید (مثلاً ۳ تیتر فارسی پیشنهاد بده)..."
              placeholderTextColor={ink.quiet}
              style={styles.chatInput}
              returnKeyType="send"
              onSubmitEditing={() => void handleSendChat()}
            />
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="ارسال سؤال"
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
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
    backgroundColor: ink.panel,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerBadge: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  quotaPill: {
    color: ink.quiet,
    fontSize: 11,
    backgroundColor: ink.surfaceSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  headerTitle: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: ink.surfaceSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  thumbToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  thumbToggleActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  thumbToggleText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  controlActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingCard: {
    padding: 20,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    color: ink.secondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorBox: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 10,
    alignItems: 'flex-start',
  },
  metaCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 10,
  },
  metaTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  cacheChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  cacheChipHit: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.live,
  },
  cacheChipLive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  cacheChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  metaSmall: {
    color: ink.secondary,
    fontSize: 11.5,
  },
  statsLine: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 20,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  noteText: {
    flex: 1,
    color: ink.secondary,
    fontSize: 12,
    lineHeight: 18,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  transparencyText: {
    flex: 1,
    color: ink.quiet,
    fontSize: 11.5,
    lineHeight: 17,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  outputCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  outputText: {
    color: ink.text,
    fontSize: 14,
    lineHeight: 23,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  chatSection: {
    gap: 10,
    paddingTop: 4,
  },
  chatTitle: {
    color: ink.secondary,
    fontSize: 13,
    fontWeight: '700',
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  bubble: {
    padding: 12,
    borderRadius: 14,
    maxWidth: '92%',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  modelBubble: {
    alignSelf: 'flex-start',
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  bubbleText: {
    color: ink.text,
    fontSize: 13.5,
    lineHeight: 21,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
  composerBar: {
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
});

export { ui };
