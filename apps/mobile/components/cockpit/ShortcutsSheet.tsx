import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { darkTheme } from '@life-os/design-system';
import {
  Activity,
  BookOpen,
  Calendar,
  Compass,
  Dumbbell,
  GripVertical,
  Mic,
  MinusCircle,
  Moon,
  Plus,
  ScanLine,
  Target,
  Utensils,
  Zap,
} from 'lucide-react-native';
import {
  COCKPIT_SHORTCUT_CATALOG,
  CockpitShortcutItem,
  DEFAULT_PINNED_SHORTCUT_IDS,
  MAX_PINNED_SHORTCUTS,
} from './shortcutCatalog';

interface ShortcutsSheetProps {
  visible: boolean;
  initialPinnedIds: string[];
  invalidSavedIds?: string[];
  saving?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSave: (nextPinnedIds: string[]) => Promise<void> | void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function renderShortcutIcon(iconName: CockpitShortcutItem['iconName']) {
  switch (iconName) {
    case 'dumbbell':
      return <Dumbbell size={16} color="#F7F5F0" />;
    case 'utensils':
      return <Utensils size={16} color="#F7F5F0" />;
    case 'check-square':
      return <Zap size={16} color="#F7F5F0" />;
    case 'brain':
      return <BookOpen size={16} color="#F7F5F0" />;
    case 'target':
      return <Target size={16} color="#F7F5F0" />;
    case 'moon':
      return <Moon size={16} color="#F7F5F0" />;
    case 'scan':
      return <ScanLine size={16} color="#F7F5F0" />;
    case 'activity':
      return <Activity size={16} color="#F7F5F0" />;
    case 'mic':
      return <Mic size={16} color="#F7F5F0" />;
    case 'calendar':
      return <Calendar size={16} color="#F7F5F0" />;
    case 'compass':
    default:
      return <Compass size={16} color="#F7F5F0" />;
  }
}

export function ShortcutsSheet({
  visible,
  initialPinnedIds,
  invalidSavedIds = [],
  saving = false,
  errorMessage = null,
  onClose,
  onSave,
}: ShortcutsSheetProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const validSet = new Set(COCKPIT_SHORTCUT_CATALOG.map((c) => c.id));
    const clean = initialPinnedIds.filter((id) => validSet.has(id)).slice(0, MAX_PINNED_SHORTCUTS);
    return clean.length > 0 ? clean : [...DEFAULT_PINNED_SHORTCUT_IDS];
  });

  const pinnedItems = useMemo(
    () =>
      selectedIds
        .map((id) => COCKPIT_SHORTCUT_CATALOG.find((item) => item.id === id))
        .filter((item): item is CockpitShortcutItem => Boolean(item)),
    [selectedIds]
  );

  const availableItems = useMemo(
    () => COCKPIT_SHORTCUT_CATALOG.filter((item) => !selectedIds.includes(item.id)),
    [selectedIds]
  );

  const togglePin = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= MAX_PINNED_SHORTCUTS) return prev;
      return [...prev, id];
    });
  };

  const cycleReorder = (index: number) => {
    if (selectedIds.length <= 1) return;
    setSelectedIds((prev) => {
      const next = [...prev];
      const target = index === 0 ? next.length - 1 : index - 1;
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TouchableOpacity style={styles.backdropDismiss} activeOpacity={1} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Cockpit Shortcuts</Text>
              <Text style={styles.subtitle}>
                Pin up to {MAX_PINNED_SHORTCUTS} quick actions to your Cockpit.
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => onSave(selectedIds)}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Save Cockpit shortcuts"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              {saving ? (
                <ActivityIndicator size="small" color={darkTheme.colors.brand.primary} />
              ) : (
                <Text style={styles.doneText}>Done</Text>
              )}
            </TouchableOpacity>
          </View>

          {invalidSavedIds.length > 0 && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                {invalidSavedIds.length} outdated shortcut(s) removed automatically.
              </Text>
            </View>
          )}

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.scrollBody} showsVerticalScrollIndicator={false}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeader}>PINNED ON COCKPIT</Text>
              <Text style={styles.counterText}>
                {selectedIds.length} / {MAX_PINNED_SHORTCUTS}
              </Text>
            </View>

            {pinnedItems.map((item, idx) => (
              <View key={item.id} style={styles.pinnedCard}>
                <TouchableOpacity
                  onPress={() => cycleReorder(idx)}
                  accessibilityRole="button"
                  accessibilityLabel={`Reorder ${item.label}`}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  style={styles.gripBtn}
                >
                  <GripVertical size={15} color="#66635B" />
                </TouchableOpacity>

                <View style={styles.iconTile}>{renderShortcutIcon(item.iconName)}</View>

                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {item.label}
                  </Text>
                  <Text style={styles.itemSub} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </View>

                <TouchableOpacity
                  onPress={() => togglePin(item.id)}
                  disabled={selectedIds.length <= 1}
                  accessibilityRole="button"
                  accessibilityLabel={`Unpin ${item.label}`}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={selectedIds.length <= 1 ? { opacity: 0.35 } : undefined}
                >
                  <MinusCircle size={18} color={darkTheme.colors.brand.primary} />
                </TouchableOpacity>
              </View>
            ))}

            <Text style={[styles.sectionHeader, { marginTop: 18, marginBottom: 10 }]}>
              AVAILABLE CAPABILITIES
            </Text>

            <View style={styles.availableGrid}>
              {availableItems.map((item) => {
                const limitReached = selectedIds.length >= MAX_PINNED_SHORTCUTS;
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => togglePin(item.id)}
                    disabled={limitReached}
                    accessibilityRole="button"
                    accessibilityLabel={`Pin ${item.label}`}
                    activeOpacity={0.8}
                    style={[styles.availCard, limitReached && styles.disabledCard]}
                  >
                    <Text style={styles.availTitle} numberOfLines={1}>
                      {item.label}
                    </Text>
                    <Plus size={15} color="#85827A" />
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  backdropDismiss: {
    flex: 1,
  },
  sheet: {
    backgroundColor: '#17171A',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(245, 230, 200, 0.14)',
    maxHeight: '84%',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 28,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#32343D',
    alignSelf: 'center',
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  title: {
    color: '#F7F5F0',
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    color: '#85827A',
    fontSize: 12.5,
    marginTop: 4,
  },
  doneText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 14,
    fontWeight: '700',
    paddingTop: 2,
  },
  noticeBox: {
    backgroundColor: 'rgba(217,139,43,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  noticeText: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
  },
  errorBox: {
    backgroundColor: 'rgba(214,69,69,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(214,69,69,0.4)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  errorText: {
    color: darkTheme.colors.status.error,
    fontSize: 12,
  },
  scrollBody: {
    marginBottom: 4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionHeader: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    letterSpacing: 1.4,
  },
  counterText: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  pinnedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1B1B1F',
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.25)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 8,
    gap: 10,
  },
  gripBtn: {
    paddingVertical: 4,
  },
  iconTile: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#24252A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {
    color: '#F7F5F0',
    fontSize: 14,
    fontWeight: '600',
  },
  itemSub: {
    color: '#85827A',
    fontSize: 11.5,
    marginTop: 2,
  },
  availableGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 12,
  },
  availCard: {
    width: '48.6%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#2A2B33',
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 13,
    gap: 6,
  },
  disabledCard: {
    opacity: 0.45,
  },
  availTitle: {
    flex: 1,
    color: '#E6E3DC',
    fontSize: 13,
    fontWeight: '500',
  },
});
