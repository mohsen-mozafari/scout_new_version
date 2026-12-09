import { useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ChevronLeft, ChevronRight, Download, ZoomIn, ZoomOut } from 'lucide-react-native';
import { Modal, PixelRatio, Platform, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import {
  photoIdentityKey,
  shouldDismissPhoto,
  type LoadedPhoto,
  type PhotoSize as Size,
} from '@/lib/scout/photo-quality';
import { isPhotoSaved, savePhoto } from '@/lib/scout/save-photo';
import { ink } from '@/lib/scout/theme';
import { Action } from './DeskUI';

const maxZoom = 4;
const controlsHeight = 56;
const { Pan: createPan, Pinch: createPinch, Tap: createTap } = Gesture;
const together = Gesture.Simultaneous.bind(Gesture);

function clamp(value: number, image: number, area: number, zoom: number) {
  'worklet';
  const limit = Math.max(0, (image * zoom - area) / 2);
  return Math.max(-limit, Math.min(limit, value));
}

export type StoryPhotoViewerProps = {
  photo?: LoadedPhoto;
  uri?: string;
  uris?: string[];
  fallbacks?: string[];
  visible?: boolean;
  title?: string;
  credit?: string;
  onClose: () => void;
};

export function StoryPhotoViewer({
  photo,
  uri: rawUri,
  uris,
  fallbacks,
  visible = true,
  title,
  credit,
  onClose,
}: StoryPhotoViewerProps) {
  const gallery = useMemo<LoadedPhoto[]>(() => {
    const primary = photo ?? (rawUri ? { uri: rawUri, width: 1280, height: 720 } : undefined);
    const list: LoadedPhoto[] = [];
    const seenKeys = new Set<string>();
    if (primary) {
      list.push(primary);
      seenKeys.add(photoIdentityKey(primary.uri));
    }
    if (uris) {
      for (const u of uris) {
        if (!u) continue;
        const key = photoIdentityKey(u);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          list.push({ uri: u, width: 1280, height: 720 });
        }
      }
    }
    return list;
  }, [photo, rawUri, uris]);

  if (!visible || gallery.length === 0) return null;

  return (
    <StoryPhotoViewerInner
      gallery={gallery}
      fallbacks={fallbacks}
      title={title}
      credit={credit}
      onClose={onClose}
    />
  );
}

function StoryPhotoViewerInner({
  gallery,
  fallbacks,
  title,
  credit,
  onClose,
}: {
  gallery: LoadedPhoto[];
  fallbacks?: string[];
  title?: string;
  credit?: string;
  onClose: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const photo = gallery[activeIndex] ?? gallery[0];
  const { uri } = photo;
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [savedUris, setSavedUris] = useState<Record<string, boolean>>({});
  const [savingUri, setSavingUri] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [saveError, setSaveError] = useState('');
  const [displayed, setDisplayed] = useState<LoadedPhoto>();

  const isSaved = savedUris[uri] || isPhotoSaved(uri);
  const isSaving = savingUri === uri;

  const handleSave = async () => {
    if (!displayed || isSaving || isSaved) return;
    setSavingUri(uri);
    setProgress(null);
    setSaveError('');
    try {
      await savePhoto(displayed, setProgress);
      setSavedUris((prev) => ({ ...prev, [uri]: true }));
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message.startsWith('Allow photo saving')
          ? error.message
          : 'Could not save the photo. Try again.',
      );
    } finally {
      setSavingUri(null);
    }
  };

  const goPrev = () => {
    if (activeIndex > 0) {
      setSaveError('');
      setDisplayed(undefined);
      setActiveIndex((i) => i - 1);
    }
  };

  const goNext = () => {
    if (activeIndex < gallery.length - 1) {
      setSaveError('');
      setDisplayed(undefined);
      setActiveIndex((i) => i + 1);
    }
  };

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaView className="px-safe" style={styles.root}>
          <View style={styles.header}>
            {gallery.length > 1 && (
              <View style={styles.counterPill}>
                <Text style={styles.counterText}>
                  {activeIndex + 1} / {gallery.length}
                </Text>
              </View>
            )}
            <View style={{ flex: 1 }} />
            {Platform.OS === 'android' && (
              <Action
                title={
                  isSaving
                    ? progress === null
                      ? 'Saving'
                      : `Saving ${progress}%`
                    : isSaved
                      ? 'Saved'
                      : 'Save photo'
                }
                busy={isSaving}
                disabled={!displayed || isSaved}
                onPress={() => void handleSave()}
                icon={<Download size={15} color={ink.accent} strokeWidth={1.8} />}
              />
            )}
            <Action title="Close" onPress={onClose} />
          </View>
          {(!!title || !!credit) && (
            <View style={styles.captionBar}>
              {!!title && (
                <Text numberOfLines={1} style={styles.captionTitle}>
                  {title}
                </Text>
              )}
              {!!credit && (
                <Text numberOfLines={1} style={styles.captionCredit}>
                  {credit}
                </Text>
              )}
            </View>
          )}
          <View
            style={styles.root}
            onLayout={({
              nativeEvent: {
                layout: { width, height },
              },
            }) => setViewport({ width, height })}
          >
            {viewport.width > 0 && viewport.height > 0 && (
              <ZoomablePhoto
                key={`${uri}:${viewport.width}:${viewport.height}`}
                uri={uri}
                fallbacks={activeIndex === 0 ? fallbacks : undefined}
                dimensions={photo}
                viewport={viewport}
                canPrev={activeIndex > 0}
                canNext={activeIndex < gallery.length - 1}
                onPrev={goPrev}
                onNext={goNext}
                onClose={onClose}
                onLoad={setDisplayed}
              />
            )}
            {saveError !== '' && (
              <Text accessibilityRole="alert" style={styles.saveError}>
                {saveError}
              </Text>
            )}
          </View>
        </SafeAreaView>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ZoomablePhoto({
  uri,
  fallbacks,
  dimensions,
  viewport,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onClose,
  onLoad,
}: {
  uri: string;
  fallbacks?: string[];
  dimensions: Size;
  viewport: Size;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onLoad: (photo: LoadedPhoto | undefined) => void;
}) {
  const candidateUris = useMemo(() => {
    const out = [uri];
    if (fallbacks) {
      for (const f of fallbacks) {
        if (f && !out.includes(f)) out.push(f);
      }
    }
    return out;
  }, [fallbacks, uri]);
  const [fallbackIndex, setFallbackIndex] = useState(0);
  const activeUri = candidateUris[fallbackIndex] ?? uri;
  const [intrinsic, setIntrinsic] = useState(dimensions);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const initialZoom = useSharedValue(1);
  const pinchX = useSharedValue(0);
  const pinchY = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const pinching = useSharedValue(false);
  const drag = useSharedValue(0);
  const canDismiss = useSharedValue(false);
  const closing = useSharedValue(false);
  const drawingArea = {
    width: viewport.width,
    height: Math.max(1, viewport.height - controlsHeight),
  };
  const ratio =
    intrinsic.width > 0 && intrinsic.height > 0 ? intrinsic.width / intrinsic.height : 1;
  const width = Math.min(
    drawingArea.width,
    drawingArea.height * ratio,
    intrinsic.width / PixelRatio.get(),
  );
  const height = width / ratio;
  const halfWidth = drawingArea.width / 2;
  const halfHeight = drawingArea.height / 2;

  const pan = createPan()
    .enabled(state === 'ready')
    .maxPointers(1)
    .onStart(() => {
      'worklet';
      panX.value = x.value;
      panY.value = y.value;
      canDismiss.value = scale.value === 1 && !pinching.value && !closing.value;
    })
    .onUpdate((event) => {
      'worklet';
      if (pinching.value || event.numberOfPointers !== 1 || closing.value) return;
      if (scale.value > 1) {
        x.value = clamp(panX.value + event.translationX, width, drawingArea.width, scale.value);
        y.value = clamp(panY.value + event.translationY, height, drawingArea.height, scale.value);
      } else if (canDismiss.value) {
        drag.value = Math.max(0, event.translationY - Math.abs(event.translationX));
      }
    })
    .onEnd((event, success) => {
      'worklet';
      if (!success || pinching.value || scale.value !== 1 || closing.value) return;
      // Horizontal swipe navigates between gallery photos when not zoomed
      if (
        Math.abs(event.translationX) > 64 &&
        Math.abs(event.translationX) > Math.abs(event.translationY) * 1.4
      ) {
        if (event.translationX < 0 && canNext) {
          scheduleOnRN(onNext);
          return;
        }
        if (event.translationX > 0 && canPrev) {
          scheduleOnRN(onPrev);
          return;
        }
      }
      if (
        !canDismiss.value ||
        !shouldDismissPhoto(event.translationY, event.translationX, event.velocityY)
      )
        return;
      closing.value = true;
      drag.value = withTiming(drawingArea.height + height, { duration: 170 }, (finished) => {
        if (finished) scheduleOnRN(onClose);
      });
    })
    .onFinalize(() => {
      'worklet';
      canDismiss.value = false;
      if (!closing.value) drag.value = withTiming(0, { duration: 160 });
    });

  const pinch = createPinch()
    .enabled(state === 'ready')
    .onStart((event) => {
      'worklet';
      if (closing.value) return;
      pinching.value = true;
      canDismiss.value = false;
      drag.value = 0;
      initialZoom.value = scale.value;
      pinchX.value = x.value;
      pinchY.value = y.value;
      focalX.value = event.focalX - halfWidth;
      focalY.value = event.focalY - halfHeight;
    })
    .onUpdate((event) => {
      'worklet';
      if (!pinching.value || closing.value) return;
      const zoom = Math.max(1, Math.min(maxZoom, initialZoom.value * event.scale));
      const multiplier = zoom / initialZoom.value;
      scale.value = zoom;
      x.value = clamp(
        event.focalX - halfWidth - (focalX.value - pinchX.value) * multiplier,
        width,
        drawingArea.width,
        zoom,
      );
      y.value = clamp(
        event.focalY - halfHeight - (focalY.value - pinchY.value) * multiplier,
        height,
        drawingArea.height,
        zoom,
      );
    })
    .onFinalize(() => {
      'worklet';
      pinching.value = false;
    });

  const zoomTo = (next: number, centerX: number, centerY: number) => {
    'worklet';
    const multiplier = next / scale.value;
    x.value = withTiming(
      clamp(centerX - (centerX - x.value) * multiplier, width, drawingArea.width, next),
    );
    y.value = withTiming(
      clamp(centerY - (centerY - y.value) * multiplier, height, drawingArea.height, next),
    );
    scale.value = withTiming(next);
  };
  const doubleTap = createTap()
    .enabled(state === 'ready')
    .numberOfTaps(2)
    .onEnd((event, success) => {
      'worklet';
      if (success) zoomTo(scale.value > 1 ? 1 : 2.5, event.x - halfWidth, event.y - halfHeight);
    });
  const animated = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value + drag.value },
      { scale: scale.value },
    ],
  }));

  return (
    <>
      <GestureDetector gesture={together(pan, pinch, doubleTap)} touchAction="none">
        <View collapsable={false} style={styles.stage}>
          <Animated.View style={[{ width, height }, animated]} pointerEvents="none">
            <Image
              key={`${attempt}:${fallbackIndex}`}
              source={{ uri: activeUri }}
              cachePolicy="memory-disk"
              contentFit="contain"
              allowDownscaling={false}
              style={[styles.image, state !== 'ready' && styles.hidden]}
              onLoad={({ source }) => {
                // YouTube returns a 120x90 gray placeholder for missing maxresdefault.jpg; fall back silently.
                if (
                  source.width <= 120 &&
                  source.height <= 90 &&
                  activeUri.includes('ytimg.com') &&
                  fallbackIndex + 1 < candidateUris.length
                ) {
                  setFallbackIndex((i) => i + 1);
                  return;
                }
                const loaded = { uri: activeUri, width: source.width, height: source.height };
                setIntrinsic(loaded);
                setState('ready');
                onLoad({ ...loaded, mimeType: source.mediaType ?? undefined });
              }}
              onError={() => {
                if (fallbackIndex + 1 < candidateUris.length) {
                  setFallbackIndex((i) => i + 1);
                  return;
                }
                onLoad(undefined);
                setState('error');
              }}
            />
          </Animated.View>
          {state === 'loading' && (
            <View accessibilityLabel="Loading photo" style={styles.center}>
              <Spinner color={ink.accent} />
            </View>
          )}
          {state === 'error' && (
            <View style={styles.center}>
              <Text accessibilityRole="alert" style={styles.error}>
                Could not load this photo.
              </Text>
              {attempt === 0 && (
                <Action
                  title="Retry photo"
                  onPress={() => {
                    setState('loading');
                    setAttempt(1);
                  }}
                />
              )}
            </View>
          )}
        </View>
      </GestureDetector>
      <View style={styles.controls}>
        {(canPrev || canNext) && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Previous photo"
            isDisabled={!canPrev}
            onPress={onPrev}
            style={[styles.navBtn, !canPrev && { opacity: 0.35 }]}
          >
            <ChevronLeft size={18} color={ink.text} strokeWidth={2} />
          </PressableFeedback>
        )}
        {state === 'ready' && (
          <>
            <Action
              title="Zoom out"
              onPress={() => zoomTo(Math.max(1, Math.round(scale.value) - 1), 0, 0)}
              icon={<ZoomOut size={15} color={ink.accent} strokeWidth={1.8} />}
            />
            <Action
              title="Zoom in"
              onPress={() => zoomTo(Math.min(maxZoom, Math.round(scale.value) + 1), 0, 0)}
              icon={<ZoomIn size={15} color={ink.accent} strokeWidth={1.8} />}
            />
          </>
        )}
        {(canPrev || canNext) && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Next photo"
            isDisabled={!canNext}
            onPress={onNext}
            style={[styles.navBtn, !canNext && { opacity: 0.35 }]}
          >
            <ChevronRight size={18} color={ink.text} strokeWidth={2} />
          </PressableFeedback>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ink.black },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  counterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  counterText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  captionBar: {
    paddingHorizontal: 18,
    paddingBottom: 6,
    gap: 2,
  },
  captionTitle: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  captionCredit: {
    color: ink.quiet,
    fontSize: 12,
  },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  hidden: { opacity: 0 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 12 },
  controls: {
    height: controlsHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  navBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  error: { color: ink.danger, fontSize: 14, textAlign: 'center', paddingHorizontal: 24 },
  saveError: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: controlsHeight + 10,
    color: ink.danger,
    fontSize: 13,
    textAlign: 'center',
  },
});
