import * as Clipboard from 'expo-clipboard';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Highlighter,
  Languages,
  Minus,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { Action, ErrorText, openLink, prettyDate, ui } from '@/components/scout/DeskUI';
import { fetchFullArticle } from '@/lib/scout/article-reader';
import type { Story } from '@/lib/scout/feed';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import { translateArticleText } from '@/lib/scout/translation';

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

export function ArticleReaderModal({
  visible,
  story,
  onClose,
}: {
  visible: boolean;
  story: Story;
  onClose: () => void;
}) {
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [loadedStoryId, setLoadedStoryId] = useState<string | null>(null);
  const [faParagraphs, setFaParagraphs] = useState<string[] | null>(null);
  const [faTitle, setFaTitle] = useState('');
  const [bilingual, setBilingual] = useState(false);
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState('');
  const [fontSize, setFontSize] = useState(16);
  const [copied, setCopied] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<Record<number, boolean>>({});
  const toggleStoryQuote = useResearch((s) => s.toggleStoryQuote);
  const requestIdRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLoadingArticle = loading || (visible && loadedStoryId !== story.id);

  const paragraphItems = useMemo(() => {
    const counts = new Map<string, number>();
    return paragraphs.map((text, idx) => {
      const base = text.slice(0, 48);
      const seen = counts.get(base) ?? 0;
      counts.set(base, seen + 1);
      return {
        key: seen === 0 ? base : `${base}#${seen}`,
        text,
        idx,
      };
    });
  }, [paragraphs]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleSaveQuote = (idx: number, text: string) => {
    toggleStoryQuote(story.id, text);
    setHighlightedIdx((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const loadArticle = useCallback(
    async (force = false) => {
      const reqId = ++requestIdRef.current;
      setLoading(true);
      setError('');
      try {
        const result = await fetchFullArticle(story, force);
        if (requestIdRef.current !== reqId) return;
        setParagraphs(result.paragraphs);
        setLoadedStoryId(story.id);
      } catch (err) {
        if (requestIdRef.current !== reqId) return;
        const fallback = [story.body || story.summary].filter(Boolean);
        setParagraphs(fallback);
        setLoadedStoryId(story.id);
        setError(
          err instanceof Error
            ? `${err.message} Showing feed text instead.`
            : 'Could not extract full article. Showing feed text instead.',
        );
      } finally {
        if (requestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [story],
  );

  useEffect(() => {
    if (!visible) return undefined;
    const reqId = ++requestIdRef.current;
    let active = true;
    void (async () => {
      try {
        const result = await fetchFullArticle(story, false);
        if (!active || requestIdRef.current !== reqId) return;
        setError('');
        setParagraphs(result.paragraphs);
        setLoadedStoryId(story.id);
      } catch (err) {
        if (!active || requestIdRef.current !== reqId) return;
        const fallback = [story.body || story.summary].filter(Boolean);
        setParagraphs(fallback);
        setLoadedStoryId(story.id);
        setError(
          err instanceof Error
            ? `${err.message} Showing feed text instead.`
            : 'Could not extract full article. Showing feed text instead.',
        );
      } finally {
        if (active && requestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
      requestIdRef.current += 1;
    };
  }, [visible, story]);

  const handleToggleBilingual = async () => {
    if (bilingual) {
      setBilingual(false);
      return;
    }
    if (isLoadingArticle || paragraphs.length === 0) return;
    if (faParagraphs && faParagraphs.length > 0) {
      setBilingual(true);
      return;
    }
    setTranslating(true);
    setError('');
    try {
      const translated = await translateArticleText(
        story.id,
        story.title,
        paragraphs.slice(0, 20),
      );
      setFaTitle(translated.title);
      setFaParagraphs(translated.paragraphs);
      setBilingual(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not translate article.');
    } finally {
      setTranslating(false);
    }
  };

  const handleCopyAll = async () => {
    const content = [
      `# ${story.title}`,
      bilingual && faTitle ? faTitle : '',
      `${story.source} · ${prettyDate(story.date)}`,
      '',
      ...paragraphs.map((p, idx) =>
        bilingual && faParagraphs?.[idx] ? `${p}\n\n${faParagraphs[idx]}` : p,
      ),
      '',
      `Source: ${story.url}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      await Clipboard.setStringAsync(content);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Could not copy article to clipboard.');
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent={Platform.OS === 'android'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.topBar}>
          <View style={styles.topLeft}>
            <BookOpen size={16} color={ink.accent} strokeWidth={1.9} />
            <Text numberOfLines={1} style={styles.topTitle}>
              Reader · {story.source}
            </Text>
          </View>
          <Button
            isIconOnly
            variant="secondary"
            size="sm"
            onPress={onClose}
            accessibilityLabel="Close article reader"
            style={styles.closeBtn}
          >
            <X size={18} color={ink.text} strokeWidth={2} />
          </Button>
        </View>

        <View style={styles.toolbar}>
          <Action
            title={bilingual ? 'EN + FA' : 'Bilingual'}
            active={bilingual}
            busy={translating}
            onPress={() => void handleToggleBilingual()}
            icon={<Languages size={14} color={ink.accent} strokeWidth={1.85} />}
          />
          <Action
            title="A-"
            onPress={() => setFontSize((s) => Math.max(13, s - 1.5))}
            icon={<Minus size={13} color={ink.secondary} strokeWidth={2} />}
          />
          <Action
            title="A+"
            onPress={() => setFontSize((s) => Math.min(24, s + 1.5))}
            icon={<Plus size={13} color={ink.secondary} strokeWidth={2} />}
          />
          <Action
            title={copied ? 'Copied' : 'Copy'}
            active={copied}
            onPress={() => void handleCopyAll()}
            icon={
              copied ? (
                <Check size={14} color={ink.live} strokeWidth={2} />
              ) : (
                <Copy size={14} color={ink.secondary} strokeWidth={1.85} />
              )
            }
          />
          <Action
            title="Refetch"
            onPress={() => void loadArticle(true)}
            busy={loading}
            icon={<RefreshCw size={13} color={ink.secondary} strokeWidth={1.85} />}
          />
          <Action
            title="Web"
            onPress={() => void openLink(story.url)}
            icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.85} />}
          />
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.meta}>
            {story.source} · {prettyDate(story.date)}
          </Text>
          <Text style={[styles.articleTitle, { fontSize: fontSize + 6, lineHeight: fontSize + 13 }]}>
            {story.title}
          </Text>
          {bilingual && !!faTitle && (
            <Text style={[styles.faTitle, { fontSize: fontSize + 3, lineHeight: fontSize + 11 }]}>
              {displayFa(faTitle)}
            </Text>
          )}

          {!!error && <ErrorText>{error}</ErrorText>}

          {isLoadingArticle ? (
            <View style={styles.loadingBox}>
              <Spinner size="md" color={ink.accent} />
              <Text style={ui.small}>Extracting clean article text…</Text>
            </View>
          ) : (
            <View style={styles.paragraphs}>
              {paragraphItems.map(({ key, text: p, idx }) => {
                const isSavedQuote = highlightedIdx[idx] ?? false;
                return (
                  <View
                    key={key}
                    style={[styles.paraBlock, isSavedQuote && styles.paraBlockHighlighted]}
                  >
                    <Text
                      selectable
                      style={[
                        styles.paraText,
                        { fontSize, lineHeight: Math.round(fontSize * 1.62) },
                      ]}
                    >
                      {p}
                    </Text>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Save paragraph quote to notes"
                      onPress={() => handleSaveQuote(idx, p)}
                      style={styles.quoteSaveRow}
                    >
                      {isSavedQuote ? (
                        <Check size={12} color={ink.live} strokeWidth={2.2} />
                      ) : (
                        <Highlighter size={12} color={ink.quiet} strokeWidth={1.9} />
                      )}
                      <Text
                        style={[
                          styles.quoteSaveText,
                          isSavedQuote && { color: ink.live },
                        ]}
                      >
                        {isSavedQuote ? 'Saved to notes' : 'Save quote'}
                      </Text>
                    </PressableFeedback>
                    {bilingual && !!faParagraphs?.[idx] && (
                      <View style={styles.faBox}>
                        <Text
                          selectable
                          style={[
                            styles.faPara,
                            { fontSize: fontSize - 0.5, lineHeight: Math.round(fontSize * 1.72) },
                          ]}
                        >
                          {displayFa(faParagraphs[idx])}
                        </Text>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  topTitle: {
    color: ink.text,
    fontSize: 15,
    fontWeight: '700',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 48,
    gap: 14,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  meta: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  articleTitle: {
    color: ink.text,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  faTitle: {
    color: ink.accent,
    fontWeight: '700',
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
  },
  loadingBox: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 12,
  },
  paragraphs: {
    gap: 16,
    marginTop: 6,
  },
  paraBlock: {
    gap: 8,
    padding: 10,
    borderRadius: 12,
  },
  paraBlockHighlighted: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  quoteSaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  quoteSaveText: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  paraText: {
    color: ink.text,
    writingDirection: 'ltr',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'right' : 'left',
  },
  faBox: {
    padding: 13,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  faPara: {
    color: ink.secondary,
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
  },
});
