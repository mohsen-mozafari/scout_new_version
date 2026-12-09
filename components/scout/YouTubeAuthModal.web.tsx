import { Button } from 'heroui-native';
import { ExternalLink, X } from 'lucide-react-native';
import { Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';

export function YouTubeAuthModal({
  visible,
  onClose,
}: {
  visible: boolean;
  mode?: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={ui.heading}>YouTube Sign-In</Text>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              accessibilityLabel="Close"
              onPress={onClose}
            >
              <X size={16} color={ink.text} strokeWidth={2} />
            </Button>
          </View>
          <Text style={ui.text}>
            In the Android app, YouTube Sign-In runs inside the app WebView. On web, sign in on
            youtube.com in your browser.
          </Text>
          <View style={ui.wrap}>
            <Action
              title="Open YouTube"
              primary
              icon={<ExternalLink size={14} color={ink.black} strokeWidth={1.85} />}
              onPress={() => {
                void Linking.openURL('https://www.youtube.com/');
                onClose();
              }}
            />
            <Action title="Close" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: ink.panel,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
