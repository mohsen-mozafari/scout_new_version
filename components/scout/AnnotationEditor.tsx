import { PressableFeedback } from 'heroui-native';
import { StickyNote, Tag } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  PRODUCTION_TAGS,
  useResearch,
  type ProductionTag,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import { ui } from './DeskUI';

export function AnnotationEditor({ itemKey }: { itemKey: string }) {
  const annotation = useResearch((s) => s.annotations[itemKey]);
  const setAnnotation = useResearch((s) => s.setAnnotation);
  const [editingNote, setEditingNote] = useState(false);
  const [draft, setDraft] = useState(annotation?.note ?? '');

  const selectTag = (tag: ProductionTag) => {
    setAnnotation(itemKey, {
      tag: annotation?.tag === tag ? undefined : tag,
    });
  };

  const commitNote = () => {
    setAnnotation(itemKey, { note: draft.trim() });
    setEditingNote(false);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.tagRow}>
        <Tag size={13} color={ink.quiet} strokeWidth={1.8} />
        {PRODUCTION_TAGS.map((tag) => {
          const active = annotation?.tag === tag;
          return (
            <PressableFeedback
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => selectTag(tag)}
              style={[styles.tagChip, active && styles.tagChipActive]}
            >
              <Text
                numberOfLines={1}
                style={[styles.tagText, active && styles.tagTextActive]}
              >
                {tag}
              </Text>
            </PressableFeedback>
          );
        })}
      </View>

      {editingNote ? (
        <View style={styles.noteEdit}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Add a short research note or video angle..."
            placeholderTextColor={ink.quiet}
            multiline
            style={styles.noteInput}
            onBlur={commitNote}
            returnKeyType="done"
            onSubmitEditing={commitNote}
          />
          <PressableFeedback
            accessibilityRole="button"
            onPress={commitNote}
            style={styles.saveNoteBtn}
          >
            <Text style={styles.saveNoteText}>Save note</Text>
          </PressableFeedback>
        </View>
      ) : (
        <PressableFeedback
          accessibilityRole="button"
          onPress={() => {
            setDraft(annotation?.note ?? '');
            setEditingNote(true);
          }}
          style={styles.noteRow}
        >
          <StickyNote size={13} color={annotation?.note ? ink.accent : ink.quiet} strokeWidth={1.8} />
          <Text numberOfLines={2} style={annotation?.note ? styles.noteText : ui.small}>
            {annotation?.note ? annotation.note : 'Add note'}
          </Text>
        </PressableFeedback>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    gap: 8,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  tagChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: ink.line,
  },
  tagChipActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  tagText: {
    color: ink.secondary,
    fontSize: 11,
    fontWeight: '600',
  },
  tagTextActive: {
    color: ink.accent,
    fontWeight: '700',
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 4,
  },
  noteText: {
    color: ink.text,
    fontSize: 13,
    lineHeight: 19,
    flex: 1,
  },
  noteEdit: {
    gap: 8,
  },
  noteInput: {
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: ink.text,
    fontSize: 13,
    minHeight: 54,
    textAlignVertical: 'top',
  },
  saveNoteBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  saveNoteText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
});
