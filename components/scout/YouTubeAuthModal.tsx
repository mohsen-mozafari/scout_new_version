import { useState } from 'react';
import { Button, Spinner } from 'heroui-native';
import { CheckCircle2, LogOut, ShieldCheck, X } from 'lucide-react-native';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { YOUTUBE_MOBILE_UA } from './YouTubeEmbed';

const SIGN_IN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fm.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Dm%26next%3Dhttps%253A%252F%252Fm.youtube.com%252F';
const SIGN_OUT_URL = 'https://accounts.google.com/Logout?continue=https%3A%2F%2Fm.youtube.com%2F';

export function YouTubeAuthModal({
  visible,
  mode = 'signin',
  onClose,
  onSignedIn,
  onSignedOut,
}: {
  visible: boolean;
  mode?: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  if (!visible) return null;

  return (
    <YouTubeAuthModalInner
      key={mode}
      mode={mode}
      onClose={onClose}
      onSignedIn={onSignedIn}
      onSignedOut={onSignedOut}
    />
  );
}

function YouTubeAuthModalInner({
  mode,
  onClose,
  onSignedIn,
  onSignedOut,
}: {
  mode: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [completed, setCompleted] = useState(false);

  const handleNavChange = (nav: WebViewNavigation) => {
    const url = nav.url.toLowerCase();
    if (
      mode === 'signin' &&
      (url.startsWith('https://m.youtube.com/') || url.startsWith('https://www.youtube.com/')) &&
      !url.includes('/signin') &&
      !url.includes('accounts.google.com')
    ) {
      setCompleted(true);
      onSignedIn?.();
    } else if (
      mode === 'signout' &&
      (url.startsWith('https://m.youtube.com/') || url.includes('loggedout'))
    ) {
      setCompleted(true);
      onSignedOut?.();
    }
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {mode === 'signin' ? (
              <ShieldCheck size={18} color={ink.accent} strokeWidth={1.85} />
            ) : (
              <LogOut size={18} color={ink.accent} strokeWidth={1.85} />
            )}
            <Text numberOfLines={1} style={styles.title}>
              {mode === 'signin' ? 'Sign in to YouTube' : 'Sign out of YouTube'}
            </Text>
          </View>
          <Button
            isIconOnly
            variant="secondary"
            size="sm"
            accessibilityLabel="Close YouTube sign-in"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <X size={18} color={ink.text} strokeWidth={2} />
          </Button>
        </View>

        <View style={styles.banner}>
          {completed ? (
            <View style={styles.bannerRow}>
              <CheckCircle2 size={16} color={ink.live} strokeWidth={2} />
              <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
                {mode === 'signin'
                  ? 'YouTube session active. Return to the player to watch.'
                  : 'Signed out of YouTube.'}
              </Text>
              <Action title="Done" primary onPress={onClose} />
            </View>
          ) : (
            <Text style={ui.small}>
              {mode === 'signin'
                ? 'Sign in once so the in-app player stays verified and avoids bot checks.'
                : 'Clearing your in-app YouTube session…'}
            </Text>
          )}
        </View>

        <View style={styles.webWrap}>
          <WebView
            source={{ uri: mode === 'signin' ? SIGN_IN_URL : SIGN_OUT_URL }}
            userAgent={YOUTUBE_MOBILE_UA}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onNavigationStateChange={handleNavChange}
            style={styles.webview}
          />
          {loading && (
            <View pointerEvents="none" style={styles.loading}>
              <Spinner size="md" color={ink.accent} />
            </View>
          )}
        </View>
      </SafeAreaView>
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
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  title: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  banner: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  webWrap: {
    flex: 1,
    position: 'relative',
  },
  webview: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  loading: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 9, 17, 0.35)',
  },
});
