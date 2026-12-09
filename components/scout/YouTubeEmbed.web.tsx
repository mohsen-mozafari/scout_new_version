import { StyleSheet, View } from 'react-native';
import type { YouTubeEmbedProps } from './YouTubeEmbed';

export type { PlayerCommand, VideoFitMode, YouTubeEmbedProps } from './YouTubeEmbed';

export function YouTubeEmbed({
  videoId,
  seekRequest,
  onLoadEnd,
  onReady,
}: YouTubeEmbedProps) {
  const startParam = seekRequest ? `&start=${Math.max(0, Math.floor(seekRequest.seconds))}` : '';
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&cc_load_policy=0${startParam}`;

  return (
    <View style={styles.container}>
      <iframe
        key={`${videoId}:${seekRequest?.key ?? 0}`}
        src={src}
        title="YouTube video player"
        // oxlint-disable-next-line react/iframe-missing-sandbox -- YouTube embed requires scripts and same-origin inside its own cross-origin frame
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => {
          onLoadEnd?.();
          onReady?.();
        }}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#000000',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
});
