import { Button, Input, PressableFeedback } from 'heroui-native';
import { Check, FolderPlus, Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Action, ui } from '@/components/scout/DeskUI';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

export function ProjectPickerModal({
  visible,
  kind,
  itemId,
  itemTitle,
  onClose,
}: {
  visible: boolean;
  kind: 'story' | 'video';
  itemId: string;
  itemTitle: string;
  onClose: () => void;
}) {
  const projects = useResearch((s) => s.projects);
  const createProject = useResearch((s) => s.createProject);
  const toggleItemInProject = useResearch((s) => s.toggleItemInProject);
  const [newName, setNewName] = useState('');

  const handleCreate = () => {
    const clean = newName.trim();
    if (!clean) return;
    const created = createProject(clean);
    toggleItemInProject(created.id, kind, itemId);
    setNewName('');
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.title}>Research Projects</Text>
              <Text numberOfLines={1} style={ui.small}>
                {itemTitle}
              </Text>
            </View>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              onPress={onClose}
              accessibilityLabel="Close projects picker"
              style={styles.closeBtn}
            >
              <X size={16} color={ink.text} strokeWidth={2} />
            </Button>
          </View>

          <View style={styles.createRow}>
            <Input
              aria-label="New project name"
              value={newName}
              onChangeText={setNewName}
              placeholder="New project (e.g. JWST Video)"
              placeholderTextColor={ink.quiet}
              onSubmitEditing={handleCreate}
              style={styles.input}
            />
            <Action
              title="Create"
              primary
              onPress={handleCreate}
              disabled={!newName.trim()}
              icon={<Plus size={14} color={ink.black} strokeWidth={2.2} />}
            />
          </View>

          <ScrollView
            style={styles.list}
            contentContainerStyle={{ gap: 8 }}
            keyboardShouldPersistTaps="handled"
          >
            {projects.length === 0 ? (
              <View style={styles.emptyBox}>
                <FolderPlus size={20} color={ink.quiet} strokeWidth={1.8} />
                <Text style={ui.small}>
                  Create a project above to group stories and videos for a script or brief.
                </Text>
              </View>
            ) : (
              projects.map((project) => {
                const list = kind === 'story' ? project.storyIds : project.videoIds;
                const included = list.includes(itemId);
                const total = project.storyIds.length + project.videoIds.length;
                return (
                  <PressableFeedback
                    key={project.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: included }}
                    onPress={() => toggleItemInProject(project.id, kind, itemId)}
                    style={[styles.projectRow, included ? styles.projectRowActive : null]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={styles.projectName}>
                        {project.name}
                      </Text>
                      <Text style={ui.small}>
                        {total === 1 ? '1 item' : `${total} items`}
                      </Text>
                    </View>
                    <View style={[styles.checkBox, included ? styles.checkBoxActive : null]}>
                      {included && <Check size={14} color={ink.black} strokeWidth={2.4} />}
                    </View>
                  </PressableFeedback>
                );
              })
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Action title="Done" primary onPress={onClose} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 4, 10, 0.78)',
    justifyContent: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: ink.panel,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 16,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    color: ink.text,
    fontSize: 17,
    fontWeight: '700',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: ink.raised,
    borderColor: ink.line,
    borderWidth: 1,
  },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: ink.text,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 40,
    fontSize: 13.5,
  },
  list: {
    maxHeight: 260,
  },
  emptyBox: {
    padding: 16,
    borderRadius: 14,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    gap: 8,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  projectRowActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  projectName: {
    color: ink.text,
    fontSize: 14,
    fontWeight: '700',
  },
  checkBox: {
    width: 24,
    height: 24,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: ink.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxActive: {
    backgroundColor: ink.accent,
    borderColor: ink.accent,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
