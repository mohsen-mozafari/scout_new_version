import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleCheck,
  Copy,
  Flame,
  FolderPlus,
  Languages,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { type ComponentType, memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextProps,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { PressableFeedback } from 'heroui-native';
import { Link } from 'expo-router';
import { type Story } from '@/lib/scout/feed';
import { ink } from '@/lib/scout/theme';
import { useSaved } from '@/lib/scout/news-store';
import {
  formatStoryBrief,
  matchingKeywords,
  useResearch,
} from '@/lib/scout/research-store';
import {
  cachedTranslation,
  translateStory,
  translationAvailable,
  type Translated,
} from '@/lib/scout/translation';
import { AnnotationEditor } from './AnnotationEditor';
import { ArticleReaderModal } from './ArticleReaderModal';
import { Action, ErrorText, openLink, prettyDate, ui } from './DeskUI';
import { NewsStoryImage } from './NewsStoryImage';
import { ProjectPickerModal } from './ProjectPickerModal';

// React Native Text omits the standard HTML lang prop from its shared type;
// preserve it for React Native Web without changing native rendering.
const TextWithLanguage = Text as ComponentType<TextProps & { lang?: string }>;

// Two modes only: English ('en') and Bilingual ('both')
type LangView = 'en' | 'both';

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

const EMPTY_STORIES: Story[] = [];

export const NewsCard = memo(function NewsCard({
  story,
  featured = false,
  library = false,
  trendingSources = 0,
  relatedStories = EMPTY_STORIES,
}: {
  story: Story;
  featured?: boolean;
  library?: boolean;
  trendingSources?: number;
  relatedStories?: Story[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [clusterOpen, setClusterOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [translated, setTranslated] = useState<Translated>();
  const [langView, setLangView] = useState<LangView>('en');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [error, setError] = useState('');

  const saved = useSaved((state) => state.items.some((item) => item.id === story.id));
  const store = useSaved((state) => state.toggle);
  const isRead = useResearch((state) => state.readIds.includes(story.id));
  const markRead = useResearch((state) => state.markRead);
  const toggleRead = useResearch((state) => state.toggleRead);
  const watchlist = useResearch((state) => state.watchlist);

  const matchedWords = useMemo(() => matchingKeywords(story, watchlist), [story, watchlist]);
  const hasImage = Boolean(story.image || story.imageAlternatives?.length);

  const storyKey = `${story.id}\n${story.title}\n${story.summary}\n${story.body}`;
  const activeKeyRef = useRef(storyKey);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (activeKeyRef.current !== storyKey) {
      activeKeyRef.current = storyKey;
      setTranslated(undefined);
      setLangView('en');
      setError('');
      setBusy(false);
    }
  }, [storyKey]);

  const openSource = (url: string) => {
    setError('');
    markRead(story.id);
    void openLink(url).catch((e: Error) => setError(e.message));
  };

  const openReader = () => {
    markRead(story.id);
    setReaderOpen(true);
  };

  const translate = async () => {
    setError('');
    if (translated) {
      setLangView((current) => (current === 'en' ? 'both' : 'en'));
      return;
    }
    if (busy) return;
    const requestedKey = storyKey;
    setBusy(true);
    try {
      const output = await translateStory(story);
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setTranslated(output);
      setLangView('both');
    } catch (e) {
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setError(e instanceof Error ? e.message : 'Could not translate this story.');
    } finally {
      if (mountedRef.current && activeKeyRef.current === requestedKey) {
        setBusy(false);
      }
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await store(story);
    } catch {
      setError('Could not change saved stories. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const copyBrief = async () => {
    setError('');
    try {
      const currentTranslation =
        translated ?? (await cachedTranslation(story).catch(() => undefined));
      const text = formatStoryBrief(story, currentTranslation);
      await Clipboard.setStringAsync(text);
      setCopiedBrief(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedBrief(false);
      }, 1800);
    } catch {
      setError('Could not copy the research brief.');
    }
  };

  const toggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) markRead(story.id);
  };

  const showFa = langView === 'both' && Boolean(translated);
  const translateLabel = showFa ? 'EN + FA' : 'Bilingual';

  return (
    <>
      <View style={[styles.card, isRead && !library && styles.cardRead]}>
        {hasImage && (
          <View style={styles.mediaWrap}>
            <NewsStoryImage
              uri={story.image}
              alternatives={story.imageAlternatives}
              featured={featured}
            />
            {trendingSources >= 2 && (
              <View pointerEvents="none" style={styles.trendingOverlay}>
                <Flame size={10.5} color={ink.amber} strokeWidth={2.2} />
                <Text numberOfLines={1} style={styles.trendingOverlayText}>
                  {trendingSources} sources
                </Text>
              </View>
            )}
          </View>
        )}

        <View style={styles.body}>
          {/* Tappable headline opens clean Reader directly, mirroring VideoCard */}
          <PressableFeedback
            onPress={openReader}
            accessibilityRole="button"
            accessibilityLabel={`Read ${story.title}`}
            style={styles.titleBlock}
          >
            <TextWithLanguage
              accessibilityRole="header"
              lang={Platform.OS === 'web' ? 'en' : undefined}
              numberOfLines={expanded ? undefined : 3}
              style={[styles.title, featured && styles.featureTitle, styles.en]}
            >
              {story.title}
            </TextWithLanguage>
            {showFa && translated && (
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                numberOfLines={expanded ? undefined : 3}
                style={[styles.bilingualTitle, styles.fa]}
              >
                {displayFa(translated.title)}
              </TextWithLanguage>
            )}
          </PressableFeedback>

          {/* Compact single-line metadata row, mirroring VideoCard */}
          <View style={styles.metaRow}>
            {!isRead && !library && <View style={styles.unreadDot} />}
            <Text
              onPress={() => openSource(story.publisher)}
              accessibilityRole="link"
              numberOfLines={1}
              style={styles.publisher}
            >
              {story.source}
            </Text>
            {story.official && <ShieldCheck size={12} color={ink.accent} strokeWidth={2} />}
            <Text style={ui.small}>· {prettyDate(story.date)}</Text>
            {!hasImage && trendingSources >= 2 && (
              <Text style={styles.trendingInline}>· {trendingSources} sources</Text>
            )}
          </View>

          {matchedWords.length > 0 && (
            <View style={styles.watchlistRow}>
              <Sparkles size={11} color={ink.amber} strokeWidth={2} />
              {matchedWords.slice(0, 4).map((word) => (
                <View key={word} style={styles.watchBadge}>
                  <Text numberOfLines={1} style={styles.watchBadgeText}>
                    {word}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {!!story.summary && (
            <TextWithLanguage
              lang={Platform.OS === 'web' ? 'en' : undefined}
              numberOfLines={expanded ? undefined : 2}
              style={[styles.summary, styles.en]}
            >
              {story.summary}
            </TextWithLanguage>
          )}

          {showFa && translated && !!translated.summary && (
            <Animated.View entering={FadeIn.duration(150)} style={styles.faPanel}>
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                numberOfLines={expanded ? undefined : 3}
                style={[styles.summary, styles.fa, styles.bilingualSummary]}
              >
                {displayFa(translated.summary)}
              </TextWithLanguage>
            </Animated.View>
          )}

          {expanded && (
            <Animated.View entering={FadeIn.duration(160)} style={styles.expandedBlock}>
              {!!story.body && story.body !== story.summary ? (
                <>
                  <Text style={styles.excerptLabel}>
                    {story.archive ? 'Available excerpt' : 'Available feed text'}
                  </Text>
                  <TextWithLanguage
                    lang={Platform.OS === 'web' ? 'en' : undefined}
                    style={[styles.summary, styles.en]}
                  >
                    {story.body}
                  </TextWithLanguage>
                  {showFa && translated && !!translated.body && (
                    <View style={styles.faPanel}>
                      <TextWithLanguage
                        lang={Platform.OS === 'web' ? 'fa' : undefined}
                        style={[styles.summary, styles.fa]}
                      >
                        {displayFa(translated.body)}
                      </TextWithLanguage>
                    </View>
                  )}
                </>
              ) : (
                !story.body && (
                  <Text style={ui.small}>The publisher supplied a summary only.</Text>
                )
              )}
              {!!story.credit && <Text style={ui.small}>Image: {story.credit}</Text>}
            </Animated.View>
          )}

          {/* Single clean horizontal action strip matching VideoCard */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.actions}
          >
            <Action
              title={translateLabel}
              active={showFa}
              onPress={() => void translate()}
              busy={busy}
              icon={<Languages size={13} color={ink.accent} strokeWidth={1.85} />}
            />
            <Action
              title={library ? 'Remove' : saved ? 'Saved' : 'Save'}
              primary={saved && !library}
              onPress={() => void save()}
              busy={saving}
              icon={
                saved ? (
                  <BookmarkCheck
                    size={13}
                    color={library ? ink.accent : ink.black}
                    strokeWidth={1.85}
                  />
                ) : (
                  <Bookmark size={13} color={ink.accent} strokeWidth={1.85} />
                )
              }
            />
            <Action
              title={expanded ? 'Hide' : 'Details'}
              active={expanded}
              onPress={toggleExpand}
              icon={
                expanded ? (
                  <ChevronUp size={13} color={ink.accent} strokeWidth={1.9} />
                ) : (
                  <ChevronDown size={13} color={ink.secondary} strokeWidth={1.9} />
                )
              }
            />
            <Action
              title="Project"
              onPress={() => setProjectOpen(true)}
              icon={<FolderPlus size={13} color={ink.nebula} strokeWidth={1.85} />}
            />
            <Action
              title={copiedBrief ? 'Copied' : 'Brief'}
              active={copiedBrief}
              onPress={() => void copyBrief()}
              icon={
                copiedBrief ? (
                  <Check size={13} color={ink.live} strokeWidth={2} />
                ) : (
                  <Copy size={13} color={ink.secondary} strokeWidth={1.85} />
                )
              }
            />
            {!library && (
              <Action
                title={isRead ? 'Read' : 'Unread'}
                onPress={() => {
                  toggleRead(story.id);
                }}
                icon={
                  isRead ? (
                    <CircleCheck size={13} color={ink.quiet} strokeWidth={1.85} />
                  ) : (
                    <Circle size={13} color={ink.accent} strokeWidth={1.85} />
                  )
                }
              />
            )}
            <Action
              title="Source"
              onPress={() => openSource(story.url)}
              icon={<ArrowUpRight size={13} color={ink.secondary} strokeWidth={1.85} />}
            />
          </ScrollView>

          {relatedStories.length > 0 && (
            <View style={styles.clusterBox}>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityState={{ expanded: clusterOpen }}
                onPress={() => {
                  setClusterOpen((v) => !v);
                }}
                style={styles.clusterHeader}
              >
                <Text style={styles.clusterLabel}>
                  Also covered by {relatedStories.length}{' '}
                  {relatedStories.length === 1 ? 'other source' : 'other sources'}
                </Text>
                {clusterOpen ? (
                  <ChevronUp size={13} color={ink.accent} strokeWidth={2} />
                ) : (
                  <ChevronDown size={13} color={ink.accent} strokeWidth={2} />
                )}
              </PressableFeedback>
              {clusterOpen && (
                <Animated.View entering={FadeIn.duration(150)} style={styles.clusterList}>
                  {relatedStories.map((rel) => (
                    <PressableFeedback
                      key={rel.id}
                      accessibilityRole="link"
                      onPress={() => openSource(rel.url)}
                      style={styles.clusterItem}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.clusterSource}>{rel.source}</Text>
                        <Text numberOfLines={2} style={styles.clusterTitle}>
                          {rel.title}
                        </Text>
                      </View>
                      <ArrowUpRight size={13} color={ink.accent} strokeWidth={1.9} />
                    </PressableFeedback>
                  ))}
                </Animated.View>
              )}
            </View>
          )}

          {library && <AnnotationEditor itemKey={`story:${story.id}`} />}

          {!!error && (
            <>
              <ErrorText>{error}</ErrorText>
              {translationAvailable && /pack/i.test(error) && (
                <Link href="/library" style={styles.publisher}>
                  Go to Library
                </Link>
              )}
            </>
          )}
        </View>
      </View>

      {readerOpen && (
        <ArticleReaderModal
          visible={readerOpen}
          story={story}
          onClose={() => setReaderOpen(false)}
        />
      )}

      {projectOpen && (
        <ProjectPickerModal
          visible={projectOpen}
          kind="story"
          itemId={story.id}
          itemTitle={story.title}
          onClose={() => setProjectOpen(false)}
        />
      )}
    </>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    borderTopColor: ink.specular,
    overflow: 'hidden',
  },
  cardRead: {
    opacity: 0.84,
  },
  mediaWrap: {
    position: 'relative',
  },
  trendingOverlay: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(10, 12, 20, 0.84)',
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  trendingOverlayText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: ink.amber,
  },
  body: {
    padding: 13,
    gap: 7,
  },
  titleBlock: {
    gap: 4,
  },
  title: {
    color: ink.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.25,
  },
  featureTitle: {
    fontSize: 17.5,
    lineHeight: 23.5,
  },
  bilingualTitle: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '700',
    color: ink.accent,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: ink.accent,
  },
  publisher: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  trendingInline: {
    color: ink.amber,
    fontSize: 11.5,
    fontWeight: '700',
  },
  watchlistRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  watchBadge: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  watchBadgeText: {
    color: ink.amber,
    fontSize: 10.5,
    fontWeight: '700',
  },
  summary: {
    color: ink.secondary,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  faPanel: {
    backgroundColor: ink.raised,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ink.line,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 5,
  },
  bilingualSummary: {
    color: ink.secondary,
  },
  expandedBlock: {
    gap: 7,
    paddingTop: 2,
  },
  excerptLabel: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    gap: 7,
    paddingTop: 4,
    paddingRight: 4,
  },
  clusterBox: {
    marginTop: 2,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  clusterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  clusterLabel: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
  },
  clusterList: {
    borderTopWidth: 1,
    borderTopColor: ink.line,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 8,
  },
  clusterItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clusterSource: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  clusterTitle: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  fa: {
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
    letterSpacing: 0,
  },
  en: {
    writingDirection: 'ltr',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'right' : 'left',
  },
});
