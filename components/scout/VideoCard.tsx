import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  Play,
  Radio,
  Sparkles,
  TrendingUp,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Action, ErrorText, openLink, ui } from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import {
  computeViewVelocity,
  formatVideoBrief,
  useResearch,
} from '@/lib/scout/research-store';
import type { OutlierSignal } from '@/lib/scout/signals';
import { ink } from '@/lib/scout/theme';
import {
  translateVideo,
  type TranslatedVideo,
} from '@/lib/scout/translation';
import type { Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails } from '@/lib/scout/youtube-links';

const EMPTY_NOTES: never[] = [];

export const VideoCard = memo(function VideoCard({
  video,
  saved,
  outlier,
  onPlay,
  onToggleSave,
  onAnalyzeVideo,
  onAnalyzeChannel,
}: {
  video: Video;
  saved: boolean;
  outlier?: OutlierSignal;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
  onAnalyzeVideo?: (video: Video) => void;
  onAnalyzeChannel?: (video: Video) => void;
}) {
  const [linkError, setLinkError] = useState('');
  const [bilingual, setBilingual] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslatedVideo | undefined>(undefined);
  const [translateError, setTranslateError] = useState('');
  const [thumbOpen, setThumbOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notes = useResearch((s) => s.timestampNotes[video.id]) ?? EMPTY_NOTES;
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const thumbGallery = useMemo(() => {
    const urls = youtubeThumbnails(video.id).map((t) => t.uri);
    if (video.image && !urls.includes(video.image)) urls.push(video.image);
    return urls;
  }, [video.id, video.image]);
  const hdThumbUri = thumbGallery[0] ?? '';

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const handleToggleBilingual = useCallback(async () => {
    if (bilingual) {
      setBilingual(false);
      return;
    }
    setTranslateError('');
    if (translation) {
      setBilingual(true);
      return;
    }
    setTranslating(true);
    try {
      const next = await translateVideo(video);
      setTranslation(next);
      setBilingual(true);
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Could not translate this video.');
    } finally {
      setTranslating(false);
    }
  }, [bilingual, translation, video]);

  const handleOpenExternal = useCallback(() => {
    setLinkError('');
    void launchYouTube(video.id, openLink, Platform.OS !== 'web').catch((err: unknown) => {
      setLinkError(err instanceof Error ? err.message : 'Could not open YouTube.');
    });
  }, [video.id]);

  const handleCopyBrief = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(formatVideoBrief(video, notes));
      setCopiedBrief(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopiedBrief(false), 1600);
    } catch {
      setLinkError('Could not copy brief.');
    }
  }, [notes, video]);

  return (
    <View style={styles.card}>
      {/* Tapping anywhere on the thumbnail plays the video directly (no redundant Play button) */}
      <View style={styles.thumbWrap}>
        <PressableFeedback
          onPress={() => onPlay(video)}
          accessibilityRole="button"
          accessibilityLabel={`Play ${video.title}`}
          style={styles.thumbPress}
        >
          {video.image ? (
            <Image
              source={{ uri: video.image }}
              recyclingKey={video.image}
              cachePolicy="memory-disk"
              contentFit="cover"
              transition={0}
              style={styles.thumbImage}
            />
          ) : (
            <View style={[styles.thumbImage, styles.thumbFallback]}>
              <Play size={22} color={ink.accent} strokeWidth={1.8} />
            </View>
          )}
        </PressableFeedback>

        {!!hdThumbUri && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Inspect HD thumbnail"
            onPress={() => setThumbOpen(true)}
            style={styles.hdThumbBtn}
          >
            <ImageIcon size={13} color={ink.text} strokeWidth={2} />
          </PressableFeedback>
        )}

        {outlier?.isOutlier ? (
          <View
            pointerEvents="none"
            style={[styles.velocityOverlay, styles.velocityTrending]}
          >
            <TrendingUp size={10.5} color={ink.amber} strokeWidth={2.2} />
            <Text numberOfLines={1} style={[styles.velocityText, { color: ink.amber }]}>
              Outlier · {outlier.badgeLabel}
            </Text>
          </View>
        ) : (
          velocity && (
            <View
              pointerEvents="none"
              style={[
                styles.velocityOverlay,
                velocity.trending ? styles.velocityTrending : styles.velocityNormal,
              ]}
            >
              <TrendingUp
                size={10.5}
                color={velocity.trending ? ink.amber : ink.accent}
                strokeWidth={2.2}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.velocityText,
                  { color: velocity.trending ? ink.amber : ink.accent },
                ]}
              >
                {velocity.label}
              </Text>
            </View>
          )
        )}

        {!!video.duration && (
          <View pointerEvents="none" style={styles.durationBadge}>
            <Text numberOfLines={1} style={styles.durationText}>
              {video.duration}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.body}>
        <PressableFeedback
          onPress={() => onPlay(video)}
          accessibilityRole="button"
          accessibilityLabel={`Play ${video.title}`}
          style={styles.titleBlock}
        >
          <Text numberOfLines={2} style={styles.title}>
            {video.title}
          </Text>
          {bilingual && !!translation?.title && (
            <Text numberOfLines={2} style={[styles.title, styles.faText]}>
              {translation.title}
            </Text>
          )}
        </PressableFeedback>

        <View style={styles.metaRow}>
          <Text numberOfLines={1} style={styles.channel}>
            {video.channel}
          </Text>
          {!!video.date && <Text style={ui.small}>· {video.date}</Text>}
          {video.stats.slice(0, 2).map((stat) => (
            <Text key={stat.label} style={ui.small}>
              · {stat.count} {stat.label}
            </Text>
          ))}
        </View>

        {bilingual && !!translation?.description && (
          <Text numberOfLines={2} style={[ui.small, styles.faText]}>
            {translation.description}
          </Text>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.actions}
        >
          <Action
            title={bilingual ? 'EN + FA' : 'Bilingual'}
            active={bilingual}
            busy={translating}
            onPress={() => void handleToggleBilingual()}
            icon={<Languages size={13} color={ink.accent} strokeWidth={1.85} />}
          />
          {onAnalyzeVideo && (
            <Action
              title="تحلیل ویدیو"
              onPress={() => onAnalyzeVideo(video)}
              icon={<Sparkles size={13} color={ink.accent} strokeWidth={1.85} />}
            />
          )}
          {onAnalyzeChannel && (
            <Action
              title="تحلیل کانال"
              onPress={() => onAnalyzeChannel(video)}
              icon={<Radio size={13} color={ink.nebula} strokeWidth={1.85} />}
            />
          )}
          <Action
            title={saved ? 'Saved' : 'Save'}
            primary={saved}
            onPress={() => onToggleSave(video)}
            icon={
              <Bookmark
                size={13}
                color={saved ? ink.black : ink.accent}
                fill={saved ? ink.black : 'transparent'}
                strokeWidth={1.85}
              />
            }
          />
          <Action
            title="Project"
            onPress={() => setProjectOpen(true)}
            icon={<FolderPlus size={13} color={ink.nebula} strokeWidth={1.85} />}
          />
          <Action
            title={copiedBrief ? 'Copied' : 'Brief'}
            onPress={() => void handleCopyBrief()}
            icon={
              copiedBrief ? (
                <Check size={13} color={ink.live} strokeWidth={2.2} />
              ) : (
                <FileText size={13} color={ink.secondary} strokeWidth={1.8} />
              )
            }
          />
          <Action
            title="YouTube"
            onPress={handleOpenExternal}
            icon={<ArrowUpRight size={13} color={ink.secondary} strokeWidth={1.8} />}
          />
        </ScrollView>

        {!!translateError && <ErrorText>{translateError}</ErrorText>}
        {!!linkError && <ErrorText>{linkError}</ErrorText>}
      </View>

      {thumbOpen && !!hdThumbUri && (
        <StoryPhotoViewer
          visible={thumbOpen}
          uri={hdThumbUri}
          fallbacks={thumbGallery.slice(1)}
          title={video.title}
          credit={video.channel}
          onClose={() => setThumbOpen(false)}
        />
      )}

      {projectOpen && (
        <ProjectPickerModal
          visible={projectOpen}
          kind="video"
          itemId={video.id}
          itemTitle={video.title}
          onClose={() => setProjectOpen(false)}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: ink.panel,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ink.line,
    borderTopColor: ink.specular,
    overflow: 'hidden',
  },
  thumbWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: ink.raised,
    position: 'relative',
  },
  thumbPress: {
    width: '100%',
    height: '100%',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.raised,
  },
  hdThumbBtn: {
    position: 'absolute',
    top: 9,
    left: 9,
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 9, 17, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  velocityOverlay: {
    position: 'absolute',
    top: 9,
    right: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  velocityTrending: {
    backgroundColor: 'rgba(28, 20, 8, 0.85)',
    borderColor: ink.amberBorder,
  },
  velocityNormal: {
    backgroundColor: 'rgba(7, 17, 29, 0.84)',
    borderColor: ink.accentBorder,
  },
  velocityText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  durationBadge: {
    position: 'absolute',
    right: 9,
    bottom: 9,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(6, 9, 17, 0.86)',
  },
  durationText: {
    color: ink.text,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  body: {
    padding: 13,
    gap: 8,
  },
  titleBlock: {
    gap: 4,
  },
  title: {
    color: ink.text,
    fontSize: 15.5,
    fontWeight: '700',
    lineHeight: 21.5,
  },
  faText: {
    textAlign: 'right',
    writingDirection: 'rtl',
    color: ink.secondary,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  channel: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
    paddingRight: 6,
  },
});
