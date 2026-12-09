import { router, type Href } from 'expo-router';

export function goBackOrReplace(fallback: Href) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function subscribeActiveTabPress(
  navigation: unknown,
  onActiveTabPress: () => void,
): (() => void) | undefined {
  if (!navigation || typeof navigation !== 'object') return undefined;
  const candidate = navigation as {
    addListener?: (event: string, cb: () => void) => () => void;
    isFocused?: () => boolean;
  };
  if (typeof candidate.addListener !== 'function') return undefined;
  return candidate.addListener('tabPress', () => {
    if (typeof candidate.isFocused !== 'function' || candidate.isFocused()) {
      onActiveTabPress();
    }
  });
}
