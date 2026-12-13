import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowDown, ArrowUp, Check, Plus, X } from 'lucide-react-native';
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
        if (prev.length <= 1) return prev; // Keep at least 1 shortcut
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= MAX_PINNED_SHORTCUTS) return prev;
      return [...prev, id];
    });
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    setSelectedIds((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      next.splice(target, 0, removed);
      return next;
    });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Customize Shortcuts</Text>
              <Text style={styles.subtitle}>
                Pin up to {MAX_PINNED_SHORTCUTS} quick actions to your Cockpit ({selectedIds.length}/
                {MAX_PINNED_SHORTCUTS})
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close shortcut customizer"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.closeBtn}
            >
              <X size={18} color={darkTheme.colors.text.muted} />
            </TouchableOpacity>
          </View>

          {invalidSavedIds.length > 0 && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                {invalidSavedIds.length} outdated shortcut reference(s) removed automatically.
              </Text>
            </View>
          )}

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.scrollBody} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionHeader}>PINNED ON COCKPIT</Text>
            {pinnedItems.map((item, idx) => (
              <View key={item.id} style={styles.itemCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>{item.label}</Text>
                  <Text style={styles.itemSub}>{item.subtitle}</Text>
                </View>
                <View style={styles.controlsRow}>
                  <TouchableOpacity
                    onPress={() => moveItem(idx, -1)}
                    disabled={idx === 0}
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${item.label} up`}
                    style={[styles.orderBtn, idx === 0 && styles.disabledBtn]}
                  >
                    <ArrowUp size={14} color={darkTheme.colors.text.secondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => moveItem(idx, 1)}
                    disabled={idx === pinnedItems.length - 1}
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${item.label} down`}
                    style={[styles.orderBtn, idx === pinnedItems.length - 1 && styles.disabledBtn]}
                  >
                    <ArrowDown size={14} color={darkTheme.colors.text.secondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => togglePin(item.id)}
                    disabled={selectedIds.length <= 1}
                    accessibilityRole="button"
                    accessibilityLabel={`Unpin ${item.label}`}
                    style={[styles.pinBadgeActive, selectedIds.length <= 1 && styles.disabledBtn]}
                  >
                    <Check size={14} color={palette.neutral[950]} />
                    <Text style={styles.pinBadgeActiveText}>Pinned</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}

            <Text style={[styles.sectionHeader, { marginTop: 18 }]}>AVAILABLE CAPABILITIES</Text>
            {availableItems.map((item) => {
              const limitReached = selectedIds.length >= MAX_PINNED_SHORTCUTS;
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => togglePin(item.id)}
                  disabled={limitReached}
                  accessibilityRole="button"
                  accessibilityLabel={`Pin ${item.label}`}
                  style={[styles.itemCard, limitReached && styles.disabledCard]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>{item.label}</Text>
                    <Text style={styles.itemSub}>{item.subtitle}</Text>
                  </View>
                  <View style={styles.pinBadgeIdle}>
                    <Plus size={14} color={darkTheme.colors.brand.primary} />
                    <Text style={styles.pinBadgeIdleText}>Pin</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <View style={styles.footerRow}>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => onSave(selectedIds)}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Save Cockpit shortcuts"
              style={styles.saveBtn}
            >
              {saving ? (
                <ActivityIndicator size="small" color={palette.neutral[950]} />
              ) : (
                <Text style={styles.saveText}>Save Shortcuts</Text>
              )}
            </TouchableOpacity>
          </View>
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
  sheet: {
    backgroundColor: darkTheme.colors.background.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: palette.neutral[700],
    maxHeight: '84%',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: palette.neutral[600],
    alignSelf: 'center',
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  title: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '800',
  },
  subtitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 4,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: palette.neutral[800],
    alignItems: 'center',
    justifyContent: 'center',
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
    marginBottom: 14,
  },
  sectionHeader: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    gap: 10,
  },
  disabledCard: {
    opacity: 0.48,
  },
  itemTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    marginTop: 2,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  orderBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.35,
  },
  pinBadgeActive: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pinBadgeActiveText: {
    color: palette.neutral[950],
    fontSize: 12,
    fontWeight: '700',
  },
  pinBadgeIdle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(217,139,43,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pinBadgeIdleText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    paddingVertical: 13,
    alignItems: 'center',
  },
  cancelText: {
    color: darkTheme.colors.text.secondary,
    fontWeight: '600',
    fontSize: 14,
  },
  saveBtn: {
    flex: 1.4,
    borderRadius: 14,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 14,
  },
});
