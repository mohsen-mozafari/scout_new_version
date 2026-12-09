import { Tabs, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { LiquidGlassTabBar } from '@/components/scout/LiquidGlassTabBar';
import { ink } from '@/lib/scout/theme';

const views = [
  { name: 'index', href: '/', title: 'Space', label: 'Space News' },
  { name: 'youtube-news', href: '/youtube-news', title: 'Yt news', label: 'Yt news' },
  { name: 'youtube-search', href: '/youtube-search', title: 'Youtube', label: 'Youtube' },
  { name: 'ai-studio', href: '/ai-studio', title: 'AI', label: 'AI Studio' },
  { name: 'library', href: '/library', title: 'Library', label: 'Research Library' },
] as const;

function createTabSwipeGesture(onDelta: (delta: number) => void) {
  return Gesture.Pan()
    .activeOffsetX([-42, 42])
    .failOffsetY([-10, 10])
    .onEnd((event) => {
      'worklet';
      if (Math.abs(event.translationY) > Math.abs(event.translationX) * 0.75) return;
      if (event.translationX <= -56 || event.velocityX <= -520) {
        scheduleOnRN(onDelta, 1);
      } else if (event.translationX >= 56 || event.velocityX >= 520) {
        scheduleOnRN(onDelta, -1);
      }
    });
}

export default function TabLayout() {
  const router = useRouter();
  const segments: readonly string[] = useSegments();

  const tabSegment = segments[1] ?? 'index';
  const foundIndex = views.findIndex((view) => view.name === tabSegment);
  const activeIndex = foundIndex >= 0 ? foundIndex : 0;

  const switchTabByDelta = useCallback(
    (delta: number) => {
      const nextIndex = activeIndex + delta;
      if (nextIndex < 0 || nextIndex >= views.length) return;
      const target = views[nextIndex];
      if (!target) return;
      router.navigate(target.href);
    },
    [activeIndex, router],
  );

  const swipeGesture = useMemo(
    () => createTabSwipeGesture(switchTabByDelta),
    [switchTabByDelta],
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.root}>
          <Tabs
            backBehavior="history"
            tabBar={(props) => <LiquidGlassTabBar {...props} />}
            screenOptions={{
              headerShown: false,
              freezeOnBlur: true,
              sceneStyle: { backgroundColor: ink.bg },
            }}
          >
            {views.map(({ name, title, label }) => (
              <Tabs.Screen
                key={name}
                name={name}
                options={{
                  title,
                  tabBarAccessibilityLabel: label,
                }}
              />
            ))}
          </Tabs>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
});
