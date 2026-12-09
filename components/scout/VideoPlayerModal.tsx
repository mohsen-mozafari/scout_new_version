import { requireOptionalNativeModule } from 'expo';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import * as ScreenOrientation from 'expo-screen-orientation';
import { setStatusBarHidden } from 'expo-status-bar';
import { Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  Captions,
  CaptionsOff,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Expand,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  LogIn,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipBack,
  SkipForward,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { Action, ErrorText, openLink, ui } from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import { YouTubeAuthModal } from '@/components/scout/YouTubeAuthModal';
import {
  YouTubeEmbed,
  type PlayerCommand,
  type VideoFitMode,
} from '@/components/scout/YouTubeEmbed';
import {
  computeViewVelocity,
  formatTimestamp,
  formatVideoBrief,
  parseTimestampInput,
  useResearch,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import {
  cachedVideoTranslation,
  translateVideo,
  type TranslatedVideo,
} from '@/lib/scout/translation';
import type { Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails, youtubeWatchUrl } from '@/lib/scout/youtube-links';

type VideoPlayerModalProps = {
  video: Video | null;
  queue?: Video[];
  onSelect: (video: Video) => void;
  onClose: () => void;
  saved?: boolean;
  onToggleSave?: (video: Video) => void;
};

type PlayerTab = 'overview' | 'notes' | 'upnext';

const EMPTY_NOTES: never[] = [];
const SPEED_STEPS = [1, 1.25, 1.5, 2, 0.75] as const;
const DEFAULT_QUALITY_LEVELS = ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'] as const;
const QUALITY_LABELS: Record<string, string> = {
  auto: 'Auto',
  default: 'Auto',
  highres: '4K+',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
};

function formatQualityLabel(q: string): string {
  return QUALITY_LABELS[q] ?? q.toUpperCase();
}

type ScoutImmersiveModule = {
  setImmersiveMode?: (enabled: boolean) => Promise<boolean>;
};

function setAndroidImmersiveMode(enabled: boolean) {
  if (Platform.OS !== 'android') return;
  try {
    const mod = requireOptionalNativeModule<ScoutImmersiveModule>('ScoutTranslation');
    if (mod && typeof mod.setImmersiveMode === 'function') {
      void mod.setImmersiveMode(enabled).catch(() => undefined);
    }
  } catch {
    // Module unavailable in Expo Go; StatusBar fallback still runs.
  }
}

type PortalEntry = {
  id: number;
  video: Video;
  queue: Video[];
  onSelect: (video: Video) => void;
  onClose: () => void;
  saved: boolean;
  onToggleSave?: (video: Video) => void;
};

type VideoPlayerPortalState = {
  entry: PortalEntry | null;
  setEntry: (entry: PortalEntry) => void;
  clearEntry: (id: number) => void;
};

let nextPortalId = 1;
let lastWebViewTeardownAt = 0;

const useVideoPlayerPortal = create<VideoPlayerPortalState>((set) => ({
  entry: null,
  setEntry: (entry) => set({ entry }),
  clearEntry: (id) =>
    set((state) => (state.entry && state.entry.id === id ? { entry: null } : state)),
}));

/**
 * Root-level host mounted in app/_layout.tsx so Android renders the video player
 * directly inside the Activity window rather than a separate Dialog <Modal>.
 * Uses a reactive Zustand store (React Compiler-safe) so switching videos always
 * mounts the newly selected video cleanly, and Android WindowInsetsControllerCompat
 * can genuinely hide both status bar and navigation bar in fullscreen immersive mode.
 */
export function VideoPlayerPortalHost() {
  const entry = useVideoPlayerPortal((s) => s.entry);
  const fullscreenRef = useRef(false);
  const exitFullscreenRef = useRef<(() => void) | null>(null);

  if (Platform.OS !== 'android' || !entry) return null;

  return (
    <View style={styles.androidOverlay} pointerEvents="auto">
      <VideoPlayerSheet
        key={entry.video.id}
        video={entry.video}
        queue={entry.queue}
        onSelect={entry.onSelect}
        onClose={entry.onClose}
        saved={entry.saved}
        onToggleSave={entry.onToggleSave}
        fullscreenRef={fullscreenRef}
        exitFullscreenRef={exitFullscreenRef}
      />
    </View>
  );
}

export function VideoPlayerModal({
  video,
  queue = [],
  onSelect,
  onClose,
  saved = false,
  onToggleSave,
}: VideoPlayerModalProps) {
  const fullscreenRef = useRef(false);
  const exitFullscreenRef = useRef<(() => void) | null>(null);
  const [portalId] = useState(() => nextPortalId++);

  const setEntry = useVideoPlayerPortal((s) => s.setEntry);
  const clearEntry = useVideoPlayerPortal((s) => s.clearEntry);

  // Sync active video & callbacks into the root portal without tearing down on prop updates.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (video) {
      setEntry({
        id: portalId,
        video,
        queue,
        onSelect,
        onClose,
        saved,
        onToggleSave,
      });
    } else {
      clearEntry(portalId);
    }
  }, [clearEntry, onClose, onSelect, onToggleSave, portalId, queue, saved, setEntry, video]);

  // Clear portal entry only when this VideoPlayerModal actually unmounts.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    return () => {
      clearEntry(portalId);
    };
  }, [clearEntry, portalId]);

  const handleRequestClose = useCallback(() => {
    if (fullscreenRef.current && exitFullscreenRef.current) {
      exitFullscreenRef.current();
      return;
    }
    onClose();
  }, [onClose]);

  if (Platform.OS === 'android') {
    return null;
  }

  return (
    <Modal
      visible={!!video}
      animationType="slide"
      presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={handleRequestClose}
    >
      {video && (
        <VideoPlayerSheet
          key={video.id}
          video={video}
          queue={queue}
          onSelect={onSelect}
          onClose={onClose}
          saved={saved}
          onToggleSave={onToggleSave}
          fullscreenRef={fullscreenRef}
          exitFullscreenRef={exitFullscreenRef}
        />
      )}
    </Modal>
  );
}

function VideoPlayerSheet({
  video,
  queue,
  onSelect,
  onClose,
  saved,
  onToggleSave,
  fullscreenRef,
  exitFullscreenRef,
}: {
  video: Video;
  queue: Video[];
  onSelect: (video: Video) => void;
  onClose: () => void;
  saved: boolean;
  onToggleSave?: (video: Video) => void;
  fullscreenRef: React.MutableRefObject<boolean>;
  exitFullscreenRef: React.MutableRefObject<(() => void) | null>;
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [playerKey, setPlayerKey] = useState(0);
  const [stageMounted, setStageMounted] = useState(() => {
    if (Platform.OS !== 'android') return true;
    return Date.now() - lastWebViewTeardownAt > 200;
  });
  const [resumeConfig, setResumeConfig] = useState<{ time: number; autoplay: boolean }>({
    time: 0,
    autoplay: true,
  });
  const [loading, setLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [availableQualities, setAvailableQualities] = useState<string[]>([]);
  const [currentQuality, setCurrentQuality] = useState<string>('auto');
  const [selectedQuality, setSelectedQuality] = useState<string>('auto');
  const [showQualityPicker, setShowQualityPicker] = useState(false);
  const [fitMode, setFitMode] = useState<VideoFitMode>('contain');
  const [fullscreen, setFullscreen] = useState(false);
  const [fsHudVisible, setFsHudVisible] = useState(false);
  const [isVertical, setIsVertical] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [activeTab, setActiveTab] = useState<PlayerTab>('overview');
  const [playerCommand, setPlayerCommand] = useState<PlayerCommand | null>(null);
  const [playerError, setPlayerError] = useState(false);
  const [captionsNotice, setCaptionsNotice] = useState(false);
  const [signInPrompt, setSignInPrompt] = useState(false);
  const [authVisible, setAuthVisible] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [copied, setCopied] = useState<'link' | 'brief' | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; key: number } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [manualTime, setManualTime] = useState('');
  const [bilingual, setBilingual] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslatedVideo | undefined>(undefined);
  const [translateError, setTranslateError] = useState('');
  const [thumbOpen, setThumbOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);

  const notes = useResearch((s) => s.timestampNotes[video.id]) ?? EMPTY_NOTES;
  const addTimestampNote = useResearch((s) => s.addTimestampNote);
  const removeTimestampNote = useResearch((s) => s.removeTimestampNote);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fsHudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captionsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRemountAfterExitRef = useRef(false);
  const pendingRestorePrefsRef = useRef(false);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(true);
  const speedRef = useRef(1);
  const selectedQualityRef = useRef('auto');
  const captionsOnRef = useRef(false);
  const resumeTargetRef = useRef<{ time: number; autoplay: boolean }>({ time: 0, autoplay: true });

  useEffect(() => {
    currentTimeRef.current = currentTime;
    isPlayingRef.current = isPlaying;
    speedRef.current = speed;
    selectedQualityRef.current = selectedQuality;
    captionsOnRef.current = captionsOn;
  }, [captionsOn, currentTime, isPlaying, selectedQuality, speed]);

  // If this sheet mounted immediately after another video tore down on Android, wait 160ms
  // so Android finishes releasing the previous WebView's hardware MediaCodec decoder first.
  useEffect(() => {
    if (stageMounted || pendingRemountAfterExitRef.current) return undefined;
    const timer = setTimeout(() => {
      setStageMounted(true);
    }, 160);
    return () => clearTimeout(timer);
  }, [stageMounted]);

  const backStateRef = useRef({
    authVisible: false,
    thumbOpen: false,
    projectOpen: false,
    showQualityPicker: false,
    showMoreMenu: false,
    fullscreen: false,
    onClose,
  });

  useEffect(() => {
    backStateRef.current = {
      authVisible,
      thumbOpen,
      projectOpen,
      showQualityPicker,
      showMoreMenu,
      fullscreen,
      onClose,
    };
  }, [authVisible, fullscreen, onClose, projectOpen, showMoreMenu, showQualityPicker, thumbOpen]);

  const clearFsHudTimer = useCallback(() => {
    if (fsHudTimer.current) {
      clearTimeout(fsHudTimer.current);
      fsHudTimer.current = null;
    }
  }, []);

  const revealFsHud = useCallback(() => {
    setFsHudVisible(true);
    clearFsHudTimer();
    fsHudTimer.current = setTimeout(() => {
      setFsHudVisible(false);
      setShowQualityPicker(false);
    }, 3600);
  }, [clearFsHudTimer]);

  const exitFullscreen = useCallback(() => {
    clearFsHudTimer();
    setFsHudVisible(false);
    setShowQualityPicker(false);
    if (Platform.OS !== 'web') {
      // Tear down the landscape WebView BEFORE rotating/shrinking so Android's MediaCodec
      // never gets stuck on a stale SurfaceTexture. A fresh WebView remounts at the exact
      // timestamp once portrait dimensions have settled.
      resumeTargetRef.current = {
        time: Math.max(0, Math.floor(currentTimeRef.current)),
        autoplay: isPlayingRef.current,
      };
      pendingRemountAfterExitRef.current = true;
      pendingRestorePrefsRef.current = true;
      lastWebViewTeardownAt = Date.now();
      setStageMounted(false);
      setLoading(true);
    }
    setFullscreen(false);
  }, [clearFsHudTimer]);

  // Guaranteed Android hardware Back interception while VideoPlayerSheet is mounted:
  // dismisses nested overlays -> exits fullscreen -> closes player, never leaking Back to tabs behind.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const state = backStateRef.current;
      if (state.authVisible) {
        setAuthVisible(false);
        return true;
      }
      if (state.thumbOpen) {
        setThumbOpen(false);
        return true;
      }
      if (state.projectOpen) {
        setProjectOpen(false);
        return true;
      }
      if (state.showQualityPicker) {
        setShowQualityPicker(false);
        return true;
      }
      if (state.showMoreMenu) {
        setShowMoreMenu(false);
        return true;
      }
      if (state.fullscreen) {
        exitFullscreen();
        return true;
      }
      state.onClose();
      return true;
    });
    return () => sub.remove();
  }, [exitFullscreen]);

  useEffect(() => {
    fullscreenRef.current = fullscreen;
    exitFullscreenRef.current = exitFullscreen;
    if (!fullscreen) {
      clearFsHudTimer();
    }
  }, [fullscreen, fullscreenRef, exitFullscreenRef, clearFsHudTimer, exitFullscreen]);

  // Auto-Landscape Fullscreen for horizontal videos; keep Portrait for vertical Shorts.
  // Enforce Android Immersive Sticky mode (hides BOTH status bar & navigation bar) via
  // ScoutTranslationModule WindowInsetsControllerCompat + expo-status-bar.
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;

    const applySystemBars = (hidden: boolean) => {
      setAndroidImmersiveMode(hidden);
      setStatusBarHidden(hidden, 'fade');
      StatusBar.setHidden(hidden, 'fade');
    };

    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    if (fullscreen) {
      applySystemBars(true);
      const lock = isVertical
        ? ScreenOrientation.OrientationLock.PORTRAIT_UP
        : ScreenOrientation.OrientationLock.LANDSCAPE;
      void ScreenOrientation.lockAsync(lock)
        .catch(() => undefined)
        .finally(() => {
          applySystemBars(true);
        });
      settleTimer = setTimeout(() => applySystemBars(true), 280);
    } else {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
        .catch(() => undefined)
        .finally(() => {
          applySystemBars(false);
        });
    }

    return () => {
      if (settleTimer) clearTimeout(settleTimer);
    };
  }, [fullscreen, isVertical]);

  // After exiting fullscreen, wait for portrait window dimensions to completely settle,
  // then mount a brand-new WebView at the exact saved timestamp so Android MediaCodec
  // starts on a fresh SurfaceTexture with zero choppiness or playback stalls.
  useEffect(() => {
    if (Platform.OS === 'web' || fullscreen || !pendingRemountAfterExitRef.current) return undefined;
    const settledPortrait = winHeight >= winWidth;
    const delay = settledPortrait ? 220 : 750;
    const timer = setTimeout(() => {
      if (!pendingRemountAfterExitRef.current) return;
      pendingRemountAfterExitRef.current = false;
      setResumeConfig({ ...resumeTargetRef.current });
      setPlayerKey((k) => k + 1);
      setStageMounted(true);
    }, delay);
    return () => clearTimeout(timer);
  }, [fullscreen, winWidth, winHeight]);

  useEffect(() => {
    return () => {
      lastWebViewTeardownAt = Date.now();
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      if (captionsTimer.current) clearTimeout(captionsTimer.current);
      clearFsHudTimer();
      if (Platform.OS !== 'web') {
        setAndroidImmersiveMode(false);
        setStatusBarHidden(false, 'fade');
        StatusBar.setHidden(false, 'fade');
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
          () => undefined,
        );
      }
    };
  }, [clearFsHudTimer]);

  useEffect(() => {
    let active = true;
    void cachedVideoTranslation(video).then((cached) => {
      if (active) setTranslation(cached);
    });
    return () => {
      active = false;
    };
  }, [video]);

  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => {
      setLoading(false);
    }, 3500);
    return () => clearTimeout(timer);
  }, [loading]);

  const sendCommand = useCallback(
    (
      cmd:
        | { type: 'togglePlay' }
        | { type: 'seekBy'; seconds: number }
        | { type: 'toggleCaptions' }
        | { type: 'setSpeed'; rate: number }
        | { type: 'setQuality'; quality: string }
        | { type: 'setFitMode'; fit: VideoFitMode }
        | { type: 'openSettings' },
    ) => {
      setPlayerCommand({ ...cmd, key: Date.now() });
    },
    [],
  );

  const watchUrl = youtubeWatchUrl(video.id);
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const thumbGallery = useMemo(() => {
    const urls = youtubeThumbnails(video.id).map((t) => t.uri);
    if (video.image && !urls.includes(video.image)) urls.push(video.image);
    return urls;
  }, [video.id, video.image]);
  const hdThumbUri = thumbGallery[0] ?? '';

  const currentIndex = queue.findIndex((item) => item.id === video.id);
  const prevVideo = currentIndex > 0 ? queue[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : undefined;
  const upNext = useMemo(
    () => queue.filter((item) => item.id !== video.id).slice(0, 12),
    [queue, video.id],
  );

  const reloadPlayer = useCallback(() => {
    setPlayerError(false);
    setSignInPrompt(false);
    setLoading(true);
    setSpeed(1);
    setFitMode('contain');
    setResumeConfig({ time: Math.max(0, Math.floor(currentTimeRef.current)), autoplay: true });
    if (Platform.OS === 'android') {
      lastWebViewTeardownAt = Date.now();
      setStageMounted(false);
    }
    setPlayerKey((k) => k + 1);
  }, []);

  const handleOpenExternal = useCallback(() => {
    setLinkError('');
    void launchYouTube(video.id, openLink, Platform.OS !== 'web').catch((err: unknown) => {
      setLinkError(err instanceof Error ? err.message : 'Could not open YouTube.');
    });
  }, [video.id]);

  const copyText = useCallback(async (text: string, which: 'link' | 'brief') => {
    try {
      await Clipboard.setStringAsync(text);
      setCopied(which);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 1600);
    } catch {
      setLinkError('Could not copy to clipboard.');
    }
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

  const handleAddTimestampNote = useCallback(() => {
    const clean = noteText.trim();
    if (!clean) return;
    const parsed = manualTime.trim() ? parseTimestampInput(manualTime) : null;
    const sec = parsed !== null ? parsed : currentTime;
    addTimestampNote(video.id, sec, clean);
    setNoteText('');
    setManualTime('');
  }, [addTimestampNote, currentTime, manualTime, noteText, video.id]);

  const handleVideoDimensions = useCallback((w: number, h: number) => {
    if (w > 0 && h > 0) {
      setIsVertical(h > w * 1.05);
    }
  }, []);

  const handleCycleSpeed = useCallback(() => {
    const idx = SPEED_STEPS.findIndex((s) => s === speed);
    const nextRate = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length] ?? 1;
    setSpeed(nextRate);
    sendCommand({ type: 'setSpeed', rate: nextRate });
  }, [speed, sendCommand]);

  const handleQualitiesChange = useCallback((available: string[], current: string) => {
    if (available.length > 0) {
      setAvailableQualities(available);
    }
    if (current) {
      setCurrentQuality(current);
    }
  }, []);

  const handleSelectQuality = useCallback(
    (quality: string) => {
      setSelectedQuality(quality);
      if (quality !== 'auto') {
        setCurrentQuality(quality);
      }
      sendCommand({ type: 'setQuality', quality });
      setShowQualityPicker(false);
      if (fullscreenRef.current) {
        revealFsHud();
      }
    },
    [fullscreenRef, revealFsHud, sendCommand],
  );

  const qualityOptions = useMemo(() => {
    const base = availableQualities.length > 0 ? availableQualities : [...DEFAULT_QUALITY_LEVELS];
    return ['auto', ...base.filter((q) => q !== 'auto' && q !== 'default')];
  }, [availableQualities]);

  const qualityButtonLabel =
    selectedQuality === 'auto'
      ? currentQuality !== 'auto' && currentQuality !== 'default'
        ? `Auto (${formatQualityLabel(currentQuality)})`
        : 'Auto'
      : formatQualityLabel(selectedQuality);

  const qualityShortLabel =
    selectedQuality === 'auto'
      ? currentQuality !== 'auto' && currentQuality !== 'default'
        ? formatQualityLabel(currentQuality)
        : 'Auto'
      : formatQualityLabel(selectedQuality);

  const handleToggleFit = useCallback(() => {
    const nextFit: VideoFitMode = fitMode === 'contain' ? 'cover' : 'contain';
    setFitMode(nextFit);
    sendCommand({ type: 'setFitMode', fit: nextFit });
    revealFsHud();
  }, [fitMode, sendCommand, revealFsHud]);

  const handleLoadStart = useCallback(() => setLoading(true), []);
  const handleLoadEnd = useCallback(() => setLoading(false), []);
  const handleReady = useCallback(() => {
    setLoading(false);
    if (!pendingRestorePrefsRef.current) return;
    pendingRestorePrefsRef.current = false;
    if (speedRef.current !== 1) {
      setTimeout(() => {
        setPlayerCommand({ type: 'setSpeed', rate: speedRef.current, key: Date.now() });
      }, 220);
    }
    if (selectedQualityRef.current !== 'auto') {
      setTimeout(() => {
        setPlayerCommand({
          type: 'setQuality',
          quality: selectedQualityRef.current,
          key: Date.now() + 1,
        });
      }, 360);
    }
    if (captionsOnRef.current) {
      setTimeout(() => {
        setPlayerCommand({ type: 'toggleCaptions', key: Date.now() + 2 });
      }, 500);
    }
  }, []);
  const handleError = useCallback(() => {
    setLoading(false);
    setPlayerError(true);
  }, []);
  const handleSignInRequired = useCallback(() => {
    setLoading(false);
    setSignInPrompt(true);
  }, []);
  const handleTimeUpdate = useCallback((sec: number) => {
    setLoading(false);
    setCurrentTime(sec);
  }, []);
  const handleDurationChange = useCallback((sec: number) => {
    setDurationSec(sec);
  }, []);
  const handlePlaybackChange = useCallback((playingNow: boolean) => {
    setLoading(false);
    setIsPlaying(playingNow);
  }, []);
  const handleVideoEnded = useCallback(() => {
    setIsPlaying(false);
    if (!nextVideo) return;
    lastWebViewTeardownAt = Date.now();
    if (fullscreenRef.current && Platform.OS !== 'web') {
      setAndroidImmersiveMode(false);
      setStatusBarHidden(false, 'fade');
      StatusBar.setHidden(false, 'fade');
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
        () => undefined,
      );
    }
    onSelect(nextVideo);
  }, [fullscreenRef, nextVideo, onSelect]);
  const handleCaptionsUnavailable = useCallback(() => {
    setCaptionsNotice(true);
    if (captionsTimer.current) clearTimeout(captionsTimer.current);
    captionsTimer.current = setTimeout(() => setCaptionsNotice(false), 2200);
  }, []);
  const handleToggleFullscreen = useCallback(() => {
    if (fullscreenRef.current) {
      exitFullscreen();
    } else {
      setShowQualityPicker(false);
      revealFsHud();
      setFullscreen(true);
    }
  }, [exitFullscreen, fullscreenRef, revealFsHud]);
  const handleUserActivity = useCallback(() => {
    if (fullscreenRef.current) {
      revealFsHud();
    }
  }, [fullscreenRef, revealFsHud]);

  // Always compute explicit numeric stage dimensions so Android WebView never glitches on aspectRatio toggle
  const stageWidth = winWidth;
  const stageHeight = fullscreen
    ? winHeight
    : isVertical
      ? Math.min(Math.round(winHeight * 0.56), Math.round(winWidth * 1.25))
      : Math.min(Math.round((winWidth * 9) / 16), Math.round(winHeight * 0.42));

  return (
    <View style={[styles.root, fullscreen && styles.rootFullscreen]}>
      <StatusBar hidden={fullscreen} animated barStyle="light-content" />

      {/* Keep topBar mounted (collapsed in fullscreen) so stageWrap never changes child index on Android */}
      <View
        pointerEvents={fullscreen ? 'none' : 'auto'}
        style={[
          styles.topBar,
          fullscreen
            ? styles.topBarHidden
            : { paddingTop: Math.max(8, insets.top + 4) },
        ]}
      >
        <View style={styles.topLeft}>
          <Text numberOfLines={1} style={styles.channelTop}>
            {video.channel}
          </Text>
          <View style={styles.timeBadge}>
            <Clock size={11} color={ink.accent} strokeWidth={2} />
            <Text style={styles.timeBadgeText}>
              {formatTimestamp(currentTime)}
              {durationSec > 0 ? ` / ${formatTimestamp(durationSec)}` : ''}
            </Text>
          </View>
        </View>

        <View style={styles.topRight}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Player options"
            onPress={() => setShowMoreMenu((v) => !v)}
            style={[styles.topIconBtn, showMoreMenu && styles.topIconBtnActive]}
          >
            <MoreHorizontal
              size={16}
              color={showMoreMenu ? ink.accent : ink.secondary}
              strokeWidth={1.9}
            />
          </PressableFeedback>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Close video player"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <X size={17} color={ink.text} strokeWidth={2} />
          </PressableFeedback>
        </View>
      </View>

      {/* Full-bleed Video Stage — always relative with explicit numeric dimensions */}
      <View
        style={[
          styles.stageWrap,
          { width: stageWidth, height: stageHeight },
        ]}
      >
        {!stageMounted && !!hdThumbUri && (
          <Image
            source={{ uri: hdThumbUri }}
            contentFit="cover"
            style={StyleSheet.absoluteFill}
          />
        )}

        {stageMounted && (
          <YouTubeEmbed
            key={`${video.id}:${playerKey}`}
            videoId={video.id}
            initialTime={resumeConfig.time}
            initialAutoplay={resumeConfig.autoplay}
            seekRequest={seekRequest}
            command={playerCommand}
            onLoadStart={handleLoadStart}
            onLoadEnd={handleLoadEnd}
            onReady={handleReady}
            onError={handleError}
            onSignInRequired={handleSignInRequired}
            onTimeUpdate={handleTimeUpdate}
            onDurationChange={handleDurationChange}
            onPlaybackChange={handlePlaybackChange}
            onEnded={handleVideoEnded}
            onCaptionsChange={setCaptionsOn}
            onCaptionsUnavailable={handleCaptionsUnavailable}
            onSpeedChange={setSpeed}
            onQualitiesChange={handleQualitiesChange}
            onVideoDimensions={handleVideoDimensions}
            onRequestFullscreenToggle={handleToggleFullscreen}
            onUserActivity={handleUserActivity}
          />
        )}

        {(loading || !stageMounted) && (
          <View pointerEvents="none" style={styles.loadingOverlay}>
            <Spinner size="md" color={ink.accent} />
          </View>
        )}

        {captionsNotice && (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(180)}
            pointerEvents="none"
            style={styles.captionsToast}
          >
            <CaptionsOff size={13} color={ink.text} strokeWidth={2} />
            <Text style={styles.captionsToastText}>No captions available</Text>
          </Animated.View>
        )}

        {/* Auto-hiding Fullscreen HUD: unmounts completely after 3s of inactivity */}
        {fullscreen && fsHudVisible && (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(180)}
            pointerEvents="box-none"
            style={[
              styles.fsHudTop,
              {
                top: Math.max(12, insets.top + 6),
                right: Math.max(14, insets.right + 10),
              },
            ]}
          >
            {Platform.OS !== 'web' && (
              <>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel={captionsOn ? 'Disable subtitles' : 'Enable subtitles'}
                  onPress={() => {
                    sendCommand({ type: 'toggleCaptions' });
                    revealFsHud();
                  }}
                  style={[styles.fsPillBtn, captionsOn && styles.fsPillBtnActive]}
                >
                  {captionsOn ? (
                    <Captions size={14} color={ink.accent} strokeWidth={2} />
                  ) : (
                    <CaptionsOff size={14} color={ink.text} strokeWidth={2} />
                  )}
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel={`Playback speed ${speed}x`}
                  onPress={() => {
                    handleCycleSpeed();
                    revealFsHud();
                  }}
                  style={[styles.fsPillBtn, speed !== 1 && styles.fsPillBtnActive]}
                >
                  <Text style={[styles.fsPillText, speed !== 1 && { color: ink.accent }]}>
                    {speed}x
                  </Text>
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel={`Video quality ${qualityButtonLabel}`}
                  onPress={() => {
                    setShowQualityPicker((v) => !v);
                    revealFsHud();
                  }}
                  style={[
                    styles.fsPillBtn,
                    (showQualityPicker || selectedQuality !== 'auto') && styles.fsPillBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.fsPillText,
                      (showQualityPicker || selectedQuality !== 'auto') && { color: ink.accent },
                    ]}
                  >
                    {qualityShortLabel}
                  </Text>
                </PressableFeedback>
              </>
            )}
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={fitMode === 'contain' ? 'Fill screen' : 'Fit video'}
              onPress={handleToggleFit}
              style={styles.fsPillBtn}
            >
              <Expand size={14} color={ink.text} strokeWidth={2} />
              <Text style={styles.fsPillText}>{fitMode === 'contain' ? 'Fill' : 'Fit'}</Text>
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Exit fullscreen"
              onPress={exitFullscreen}
              style={styles.fsPillBtn}
            >
              <Minimize2 size={14} color={ink.text} strokeWidth={2} />
              <Text style={styles.fsPillText}>Exit</Text>
            </PressableFeedback>
          </Animated.View>
        )}

        {fullscreen && fsHudVisible && showQualityPicker && Platform.OS !== 'web' && (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(160)}
            style={[
              styles.fsQualityStrip,
              {
                top: Math.max(54, insets.top + 48),
                right: Math.max(14, insets.right + 10),
              },
            ]}
          >
            {qualityOptions.map((q) => {
              const active = selectedQuality === q;
              return (
                <PressableFeedback
                  key={q}
                  accessibilityRole="button"
                  accessibilityLabel={`Set quality ${formatQualityLabel(q)}`}
                  onPress={() => handleSelectQuality(q)}
                  style={[styles.qualityChip, active && styles.qualityChipActive]}
                >
                  <Text
                    style={[styles.qualityChipText, active && { color: ink.accent }]}
                    numberOfLines={1}
                  >
                    {formatQualityLabel(q)}
                  </Text>
                </PressableFeedback>
              );
            })}
          </Animated.View>
        )}
      </View>

      {!fullscreen && (
        <>
          {/* Compact Single-Row Transport Bar */}
          <View style={styles.transportBar}>
            <View style={styles.transportGroup}>
              {Platform.OS !== 'web' && (
                <>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="Rewind 10 seconds"
                    onPress={() => sendCommand({ type: 'seekBy', seconds: -10 })}
                    style={styles.ctrlBtn}
                  >
                    <RotateCcw size={14} color={ink.text} strokeWidth={1.9} />
                    <Text style={styles.ctrlLabel}>10</Text>
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={isPlaying ? 'Pause video' : 'Play video'}
                    onPress={() => {
                      setIsPlaying((p) => !p);
                      sendCommand({ type: 'togglePlay' });
                    }}
                    style={[styles.ctrlBtn, styles.ctrlBtnPrimary]}
                  >
                    {isPlaying ? (
                      <Pause size={15} color={ink.black} fill={ink.black} strokeWidth={2} />
                    ) : (
                      <Play size={15} color={ink.black} fill={ink.black} strokeWidth={2} />
                    )}
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="Forward 10 seconds"
                    onPress={() => sendCommand({ type: 'seekBy', seconds: 10 })}
                    style={styles.ctrlBtn}
                  >
                    <RotateCw size={14} color={ink.text} strokeWidth={1.9} />
                    <Text style={styles.ctrlLabel}>10</Text>
                  </PressableFeedback>
                </>
              )}
            </View>

            <View style={styles.transportGroup}>
              {Platform.OS !== 'web' && (
                <>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={captionsOn ? 'Disable subtitles' : 'Enable subtitles'}
                    onPress={() => {
                      sendCommand({ type: 'toggleCaptions' });
                    }}
                    style={[styles.ctrlBtn, captionsOn && styles.ctrlBtnActive]}
                  >
                    {captionsOn ? (
                      <Captions size={15} color={ink.accent} strokeWidth={1.9} />
                    ) : (
                      <CaptionsOff size={15} color={ink.secondary} strokeWidth={1.9} />
                    )}
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={`Playback speed ${speed}x`}
                    onPress={handleCycleSpeed}
                    style={[styles.ctrlBtn, speed !== 1 && styles.ctrlBtnActive]}
                  >
                    <Text
                      style={[
                        styles.ctrlLabel,
                        speed !== 1 ? { color: ink.accent } : { color: ink.secondary },
                      ]}
                    >
                      {speed}x
                    </Text>
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={`Video quality ${qualityButtonLabel}`}
                    onPress={() => {
                      setShowMoreMenu(false);
                      setShowQualityPicker((v) => !v);
                    }}
                    style={[
                      styles.ctrlBtn,
                      (showQualityPicker || selectedQuality !== 'auto') && styles.ctrlBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.ctrlLabel,
                        showQualityPicker || selectedQuality !== 'auto'
                          ? { color: ink.accent }
                          : { color: ink.secondary },
                      ]}
                      numberOfLines={1}
                    >
                      {qualityShortLabel}
                    </Text>
                  </PressableFeedback>
                </>
              )}
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Fullscreen video"
                onPress={() => {
                  setShowQualityPicker(false);
                  revealFsHud();
                  setFullscreen(true);
                }}
                style={styles.ctrlBtn}
              >
                <Maximize2 size={14} color={ink.text} strokeWidth={1.9} />
              </PressableFeedback>
            </View>
          </View>

          {showQualityPicker && Platform.OS !== 'web' && (
            <View style={styles.qualityDrawer}>
              <Text style={styles.qualityDrawerLabel}>Quality: {qualityButtonLabel}</Text>
              <View style={styles.qualityChipsRow}>
                {qualityOptions.map((q) => {
                  const active = selectedQuality === q;
                  return (
                    <PressableFeedback
                      key={q}
                      accessibilityRole="button"
                      accessibilityLabel={`Set video quality to ${formatQualityLabel(q)}`}
                      onPress={() => handleSelectQuality(q)}
                      style={[styles.qualityChip, active && styles.qualityChipActive]}
                    >
                      <Text
                        style={[styles.qualityChipText, active && { color: ink.accent }]}
                        numberOfLines={1}
                      >
                        {formatQualityLabel(q)}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>
          )}

          {showMoreMenu && (
            <View style={styles.moreDrawer}>
              {Platform.OS !== 'web' && (
                <>
                  <Action
                    title="YouTube Settings"
                    onPress={() => {
                      setShowMoreMenu(false);
                      sendCommand({ type: 'openSettings' });
                    }}
                    icon={<Settings2 size={13} color={ink.secondary} strokeWidth={1.85} />}
                  />
                  <Action
                    title="Sign in"
                    onPress={() => {
                      setShowMoreMenu(false);
                      setAuthVisible(true);
                    }}
                    icon={<LogIn size={13} color={ink.accent} strokeWidth={1.85} />}
                  />
                </>
              )}
              <Action
                title="Reload"
                onPress={() => {
                  setShowMoreMenu(false);
                  reloadPlayer();
                }}
                icon={<RefreshCw size={13} color={ink.secondary} strokeWidth={1.85} />}
              />
              <Action
                title="YouTube"
                onPress={handleOpenExternal}
                icon={<ArrowUpRight size={13} color={ink.secondary} strokeWidth={1.85} />}
              />
            </View>
          )}

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1 }}
          >
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {signInPrompt && Platform.OS !== 'web' && (
                <View style={styles.noticeBox}>
                  <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
                    YouTube requested sign-in for in-app playback.
                  </Text>
                  <Action
                    title="Sign in"
                    primary
                    onPress={() => setAuthVisible(true)}
                    icon={<LogIn size={13} color={ink.black} strokeWidth={2} />}
                  />
                </View>
              )}

              {playerError && (
                <View style={styles.noticeBox}>
                  <Text style={[ui.small, { color: ink.danger, flex: 1 }]}>
                    Player failed to load.
                  </Text>
                  <Action title="Retry" onPress={reloadPlayer} />
                  <Action title="YouTube" onPress={handleOpenExternal} />
                </View>
              )}

              {/* Clean Title & Metadata Header */}
              <View style={styles.headerBlock}>
                <Text style={styles.title}>{video.title}</Text>
                {bilingual && translation?.title && (
                  <Text style={[styles.title, styles.faText]}>{translation.title}</Text>
                )}

                <View style={styles.metaRow}>
                  <Text style={styles.channel}>{video.channel}</Text>
                  {!!video.date && <Text style={ui.small}>· {video.date}</Text>}
                  {video.stats.map((stat) => (
                    <Text key={stat.label} style={ui.small}>
                      · {stat.count} {stat.label}
                    </Text>
                  ))}
                  {velocity && (
                    <View
                      style={[
                        styles.velocityPill,
                        velocity.trending ? styles.velocityTrending : styles.velocityNormal,
                      ]}
                    >
                      <TrendingUp
                        size={11}
                        color={velocity.trending ? ink.amber : ink.accent}
                        strokeWidth={2}
                      />
                      <Text
                        style={[
                          styles.velocityText,
                          { color: velocity.trending ? ink.amber : ink.accent },
                        ]}
                      >
                        {velocity.label}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              {/* Single-Row Horizontal Action Rail (never wraps into a wall of buttons) */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.actionRail}
              >
                <Action
                  title={bilingual ? 'EN + FA' : 'Bilingual'}
                  active={bilingual}
                  busy={translating}
                  onPress={() => void handleToggleBilingual()}
                  icon={<Languages size={14} color={ink.accent} strokeWidth={1.85} />}
                />
                {onToggleSave && (
                  <Action
                    title={saved ? 'Saved' : 'Save'}
                    primary={saved}
                    onPress={() => onToggleSave(video)}
                    icon={
                      <Bookmark
                        size={14}
                        color={saved ? ink.black : ink.accent}
                        fill={saved ? ink.black : 'transparent'}
                        strokeWidth={1.85}
                      />
                    }
                  />
                )}
                <Action
                  title="Project"
                  onPress={() => setProjectOpen(true)}
                  icon={<FolderPlus size={14} color={ink.nebula} strokeWidth={1.85} />}
                />
                {!!hdThumbUri && (
                  <Action
                    title="HD Thumb"
                    onPress={() => setThumbOpen(true)}
                    icon={<ImageIcon size={14} color={ink.secondary} strokeWidth={1.85} />}
                  />
                )}
                <Action
                  title={copied === 'brief' ? 'Copied' : 'Brief'}
                  onPress={() => void copyText(formatVideoBrief(video, notes), 'brief')}
                  icon={
                    copied === 'brief' ? (
                      <Check size={14} color={ink.live} strokeWidth={2.2} />
                    ) : (
                      <FileText size={14} color={ink.accent} strokeWidth={1.8} />
                    )
                  }
                />
                {watchUrl && (
                  <Action
                    title={copied === 'link' ? 'Copied' : 'Link'}
                    onPress={() => void copyText(watchUrl, 'link')}
                    icon={
                      copied === 'link' ? (
                        <Check size={14} color={ink.live} strokeWidth={2.2} />
                      ) : (
                        <Copy size={14} color={ink.secondary} strokeWidth={1.8} />
                      )
                    }
                  />
                )}
                <Action
                  title="YouTube"
                  onPress={handleOpenExternal}
                  icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.8} />}
                />
              </ScrollView>

              {!!translateError && <ErrorText>{translateError}</ErrorText>}
              {!!linkError && <ErrorText>{linkError}</ErrorText>}

              {/* Clean Segmented Tabs: Overview | Notes | Up Next */}
              <View style={styles.segmentBar}>
                <PressableFeedback
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 'overview' }}
                  onPress={() => {
                    setActiveTab('overview');
                  }}
                  style={[styles.segmentBtn, activeTab === 'overview' && styles.segmentBtnActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segmentText,
                      activeTab === 'overview' && styles.segmentTextActive,
                    ]}
                  >
                    Overview
                  </Text>
                </PressableFeedback>

                <PressableFeedback
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 'notes' }}
                  onPress={() => {
                    setActiveTab('notes');
                  }}
                  style={[styles.segmentBtn, activeTab === 'notes' && styles.segmentBtnActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.segmentText, activeTab === 'notes' && styles.segmentTextActive]}
                  >
                    {notes.length > 0 ? `Notes (${notes.length})` : 'Notes'}
                  </Text>
                </PressableFeedback>

                {upNext.length > 0 && (
                  <PressableFeedback
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeTab === 'upnext' }}
                    onPress={() => {
                      setActiveTab('upnext');
                    }}
                    style={[styles.segmentBtn, activeTab === 'upnext' && styles.segmentBtnActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.segmentText,
                        activeTab === 'upnext' && styles.segmentTextActive,
                      ]}
                    >
                      Up Next ({upNext.length})
                    </Text>
                  </PressableFeedback>
                )}
              </View>

              {/* Tab 1: Overview */}
              {activeTab === 'overview' && (
                <View style={styles.tabPanel}>
                  {video.description ? (
                    <View style={styles.descCard}>
                      <Text numberOfLines={expandedDesc ? undefined : 5} style={styles.descText}>
                        {video.description}
                      </Text>
                      {bilingual && !!translation?.description && (
                        <Text
                          numberOfLines={expandedDesc ? undefined : 5}
                          style={[styles.descText, styles.faText]}
                        >
                          {translation.description}
                        </Text>
                      )}
                      {video.description.length > 160 && (
                        <PressableFeedback
                          onPress={() => setExpandedDesc((v) => !v)}
                          accessibilityRole="button"
                          style={styles.descToggle}
                        >
                          {expandedDesc ? (
                            <ChevronUp size={15} color={ink.accent} strokeWidth={1.85} />
                          ) : (
                            <ChevronDown size={15} color={ink.accent} strokeWidth={1.85} />
                          )}
                          <Text style={styles.descToggleText}>
                            {expandedDesc ? 'Show less' : 'Show full description'}
                          </Text>
                        </PressableFeedback>
                      )}
                    </View>
                  ) : (
                    <Text style={ui.small}>No description provided for this video.</Text>
                  )}

                  {(prevVideo || nextVideo) && (
                    <View style={styles.queueNavRow}>
                      {prevVideo ? (
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() => onSelect(prevVideo)}
                          style={[styles.queueNavBtn, { flex: 1 }]}
                        >
                          <SkipBack size={14} color={ink.secondary} strokeWidth={1.9} />
                          <Text numberOfLines={1} style={styles.queueNavText}>
                            {prevVideo.title}
                          </Text>
                        </PressableFeedback>
                      ) : (
                        <View style={{ flex: 1 }} />
                      )}
                      {nextVideo && (
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() => onSelect(nextVideo)}
                          style={[styles.queueNavBtn, styles.queueNavNext, { flex: 1 }]}
                        >
                          <Text numberOfLines={1} style={[styles.queueNavText, { color: ink.text }]}>
                            {nextVideo.title}
                          </Text>
                          <SkipForward size={14} color={ink.accent} strokeWidth={1.9} />
                        </PressableFeedback>
                      )}
                    </View>
                  )}
                </View>
              )}

              {/* Tab 2: Timestamp Notes */}
              {activeTab === 'notes' && (
                <View style={styles.tabPanel}>
                  <View style={styles.noteInputRow}>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Capture current video time"
                      onPress={() => setManualTime(formatTimestamp(currentTime))}
                      style={styles.nowChip}
                    >
                      <Text style={styles.nowChipText}>
                        {manualTime.trim() ? manualTime.trim() : formatTimestamp(currentTime)}
                      </Text>
                    </PressableFeedback>
                    <Input
                      aria-label="Note at current timestamp"
                      value={noteText}
                      onChangeText={setNoteText}
                      placeholder="Add cue note at this moment..."
                      placeholderTextColor={ink.quiet}
                      onSubmitEditing={handleAddTimestampNote}
                      style={styles.noteInput}
                    />
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Add timestamp note"
                      onPress={handleAddTimestampNote}
                      isDisabled={!noteText.trim()}
                      style={[styles.addNoteBtn, !noteText.trim() && { opacity: 0.45 }]}
                    >
                      <Plus size={16} color={ink.black} strokeWidth={2.2} />
                    </PressableFeedback>
                  </View>

                  {notes.length > 0 ? (
                    <View style={{ gap: 7 }}>
                      {notes.map((note) => (
                        <View key={note.id} style={styles.noteRow}>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Jump to ${formatTimestamp(note.seconds)}`}
                            onPress={() =>
                              setSeekRequest({ seconds: note.seconds, key: Date.now() })
                            }
                            style={styles.tsBadge}
                          >
                            <Text style={styles.tsBadgeText}>{formatTimestamp(note.seconds)}</Text>
                          </PressableFeedback>
                          <Text style={[ui.small, { flex: 1, color: ink.text }]}>{note.text}</Text>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel="Delete timestamp note"
                            onPress={() => removeTimestampNote(video.id, note.id)}
                            hitSlop={6}
                          >
                            <Trash2 size={14} color={ink.quiet} strokeWidth={1.8} />
                          </PressableFeedback>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.emptyTabHint}>
                      Tap the timestamp pill or type a note to bookmark moments in this video.
                    </Text>
                  )}
                </View>
              )}

              {/* Tab 3: Up Next */}
              {activeTab === 'upnext' && upNext.length > 0 && (
                <View style={styles.upNextList}>
                  {upNext.map((item) => (
                    <PressableFeedback
                      key={item.id}
                      onPress={() => onSelect(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Play ${item.title}`}
                      style={styles.upNextRow}
                    >
                      <View style={styles.thumbWrap}>
                        {item.image ? (
                          <Image
                            source={{ uri: item.image }}
                            contentFit="cover"
                            style={styles.thumb}
                          />
                        ) : (
                          <View style={[styles.thumb, styles.thumbFallback]}>
                            <Play size={16} color={ink.accent} strokeWidth={1.8} />
                          </View>
                        )}
                        {!!item.duration && (
                          <Text numberOfLines={1} style={styles.thumbDuration}>
                            {item.duration}
                          </Text>
                        )}
                      </View>
                      <View style={styles.upNextMeta}>
                        <Text numberOfLines={2} style={styles.upNextTitle}>
                          {item.title}
                        </Text>
                        <Text numberOfLines={1} style={ui.small}>
                          {item.channel}
                          {item.date ? ` · ${item.date}` : ''}
                        </Text>
                      </View>
                    </PressableFeedback>
                  ))}
                </View>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </>
      )}

      <YouTubeAuthModal
        visible={authVisible}
        onClose={() => {
          setAuthVisible(false);
          reloadPlayer();
        }}
        onSignedIn={() => {
          setSignInPrompt(false);
        }}
      />

      {!!hdThumbUri && (
        <StoryPhotoViewer
          visible={thumbOpen}
          uri={hdThumbUri}
          fallbacks={thumbGallery.slice(1)}
          title={video.title}
          credit={video.channel}
          onClose={() => setThumbOpen(false)}
        />
      )}

      <ProjectPickerModal
        visible={projectOpen}
        kind="video"
        itemId={video.id}
        itemTitle={video.title}
        onClose={() => setProjectOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  androidOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: ink.bg,
  },
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  rootFullscreen: {
    backgroundColor: '#000000',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: ink.bg,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  topBarHidden: {
    height: 0,
    paddingTop: 0,
    paddingBottom: 0,
    paddingVertical: 0,
    borderBottomWidth: 0,
    overflow: 'hidden',
    opacity: 0,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  channelTop: {
    flexShrink: 1,
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  timeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  timeBadgeText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  topIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  topIconBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  stageWrap: {
    backgroundColor: '#000000',
    position: 'relative',
  },
  captionsToast: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(6, 9, 17, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    zIndex: 25,
  },
  captionsToastText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '600',
  },
  fsPillBtnActive: {
    backgroundColor: 'rgba(114, 230, 255, 0.18)',
    borderColor: ink.accentBorder,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  fsHudTop: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 30,
  },
  fsPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(6, 9, 17, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  fsPillText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
  },
  fsQualityStrip: {
    position: 'absolute',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
    maxWidth: 320,
    padding: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(6, 9, 17, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    zIndex: 31,
  },
  qualityDrawer: {
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  qualityDrawerLabel: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  qualityChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  qualityChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  qualityChipActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  qualityChipText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
  },
  transportBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  transportGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ctrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    minWidth: 34,
    height: 32,
    borderRadius: 10,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  ctrlBtnPrimary: {
    backgroundColor: ink.accent,
    borderColor: ink.accent,
    paddingHorizontal: 13,
  },
  ctrlBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  ctrlLabel: {
    color: ink.text,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  moreDrawer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 34,
    gap: 14,
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  headerBlock: {
    gap: 7,
  },
  title: {
    color: ink.text,
    fontSize: 17.5,
    fontWeight: '700',
    lineHeight: 24,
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
    gap: 6,
  },
  channel: {
    color: ink.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  velocityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  velocityTrending: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  velocityNormal: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  velocityText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actionRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 8,
  },
  segmentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ink.panel,
    borderRadius: 13,
    padding: 4,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  segmentBtnActive: {
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  segmentText: {
    color: ink.secondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: ink.accent,
    fontWeight: '700',
  },
  tabPanel: {
    gap: 12,
  },
  descCard: {
    backgroundColor: ink.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 13,
    gap: 9,
  },
  descText: {
    color: ink.secondary,
    fontSize: 13.5,
    lineHeight: 20,
  },
  descToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingTop: 2,
  },
  descToggleText: {
    color: ink.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  queueNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  queueNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  queueNavNext: {
    justifyContent: 'flex-end',
    borderColor: ink.accentBorder,
  },
  queueNavText: {
    flex: 1,
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  nowChip: {
    paddingHorizontal: 10,
    minHeight: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  nowChipText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  noteInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: 11,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    color: ink.text,
    fontSize: 13,
  },
  addNoteBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accent,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  tsBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 8,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  tsBadgeText: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  emptyTabHint: {
    color: ink.quiet,
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 4,
  },
  upNextList: {
    gap: 9,
  },
  upNextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 9,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  thumbWrap: {
    width: 116,
    height: 66,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: ink.raised,
    position: 'relative',
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbDuration: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(6, 9, 17, 0.85)',
    color: ink.text,
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  upNextMeta: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  upNextTitle: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
});
