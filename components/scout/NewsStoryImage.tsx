import { memo, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ImageOff } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { httpUrl } from '@/lib/scout/feed';
import {
  dedupeGalleryUris,
  expandHighResCandidates,
  type LoadedPhoto,
} from '@/lib/scout/photo-quality';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

export const NewsStoryImage = memo(function NewsStoryImage({
  uri,
  alternatives,
  featured,
}: {
  uri?: string;
  alternatives?: string[];
  featured: boolean;
}) {
  const candidates = useMemo(() => {
    const raw = [
      ...new Set(
        [uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])),
      ),
    ];
    return expandHighResCandidates(raw);
  }, [uri, alternatives]);

  if (!candidates.length) return null;
  return <Photo key={candidates[0]} candidates={candidates} featured={featured} />;
});

function Photo({ candidates, featured }: { candidates: string[]; featured: boolean }) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadedPhoto>();
  const [viewerOpen, setViewerOpen] = useState(false);

  const uri = candidates[index];
  const height = featured ? 264 : 214;
  const contentPosition = featured ? ({ top: '47%', left: '50%' } as const) : 'center';
  const exhausted = !uri;

  if (exhausted && !loaded) {
    return (
      <View style={[styles.placeholder, { height }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        <Action
          title="Retry image"
          onPress={() => {
            setAttempt((a) => a + 1);
            setLoaded(undefined);
            setIndex(0);
          }}
        />
      </View>
    );
  }

  return (
    <>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open news photo"
        isDisabled={!loaded}
        onPress={() => setViewerOpen(true)}
        style={[styles.preview, { height }]}
      >
        {uri && (
          <Image
            key={`${attempt}:${index}`}
            source={{ uri }}
            recyclingKey={uri}
            cachePolicy="memory-disk"
            contentFit="cover"
            contentPosition={contentPosition}
            transition={0}
            style={styles.image}
            onLoad={({ source }) => {
              setLoaded({
                uri,
                width: source.width,
                height: source.height,
                mimeType: source.mediaType ?? undefined,
              });
            }}
            onError={() => {
              setLoaded(undefined);
              setIndex((prev) => prev + 1);
            }}
          />
        )}
        {!loaded && !exhausted && (
          <View pointerEvents="none" accessibilityLabel="Loading image" style={styles.loading}>
            <LinearGradient
              colors={[ink.raised, ink.panel]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <Spinner size="sm" color={ink.accent} />
          </View>
        )}
      </PressableFeedback>
      {viewerOpen && loaded && (
        <StoryPhotoViewer
          photo={loaded}
          uris={dedupeGalleryUris(loaded.uri, candidates)}
          onClose={() => setViewerOpen(false)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: ink.raised },
  image: { width: '100%', height: '100%' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  placeholder: {
    backgroundColor: ink.raised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
