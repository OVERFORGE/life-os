import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, Plus, Sliders, Trash2, X } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { useConfirm } from '../../../components/ui/ConfirmSheet';
import { fetchWithAuth } from '../../../utils/api';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.12)',
  amberBorder: 'rgba(217,139,43,0.34)',
  sage: '#6B8E7B',
  error: '#E05A5A',
};

export default function SignalsScreen() {
  const router = useRouter();

  const [categories, setCategories] = useState<any[]>([]);
  const [signals, setSignals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    key: '',
    label: '',
    categoryKey: '',
    inputType: 'number',
    direction: 'higher_better',
    unit: '',
    target: '',
  });

  useEffect(() => {
    void loadAll();
  }, []);

  async function loadAll() {
    setLoading(true);
    try {
      const [catRes, sigRes] = await Promise.all([
        fetchWithAuth('/categories'),
        fetchWithAuth('/signals'),
      ]);

      if (catRes.ok) {
        const d = await catRes.json();
        setCategories(d.categories || []);
        if (d.categories?.length > 0) {
          setForm((f) => ({ ...f, categoryKey: f.categoryKey || d.categories[0].key }));
        }
      }
      if (sigRes.ok) {
        const d = await sigRes.json();
        setSignals(d.signals || []);
      }
    } catch {
      Alert.alert('Error', 'Failed to load signals');
    } finally {
      setLoading(false);
    }
  }

  const addSignal = async () => {
    const cleanKey = form.key.trim() || form.label.trim().toLowerCase().replace(/\s+/g, '_');
    if (!cleanKey || !form.label.trim() || !form.categoryKey) {
      Alert.alert('Required Fields', 'Please enter a label and select a category.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetchWithAuth('/signals', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          key: cleanKey,
          label: form.label.trim(),
          target: form.target ? Number(form.target) : null,
        }),
      });

      if (res.ok) {
        setModalVisible(false);
        setForm({
          key: '',
          label: '',
          categoryKey: categories[0]?.key || '',
          inputType: 'number',
          direction: 'higher_better',
          unit: '',
          target: '',
        });
        await loadAll();
      } else {
        const d = await res.json().catch(() => ({}));
        Alert.alert('Error', typeof d.error === 'string' ? d.error : 'Could not add signal.');
      }
    } catch {
      Alert.alert('Error', 'Network request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const { confirm } = useConfirm();
  const removeSignal = async (key: string) => {
    const ok = await confirm({
      title: 'Remove signal?',
      description: `Delete "${key}"?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await fetchWithAuth(`/signals?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
    await loadAll();
  };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(stack)/settings' as any)
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color={C.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Signals &amp; Categories</Text>
        <TouchableOpacity onPress={() => setModalVisible(true)} style={styles.newBtn}>
          <Plus size={14} color={palette.neutral[950]} />
          <Text style={styles.newBtnText}>New</Text>
        </TouchableOpacity>
      </View>

      {loading && signals.length === 0 ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={C.amber} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.subtitle}>
            Track custom daily inputs like hydration, reading minutes, or mood alongside your core rhythm.
          </Text>

          <Text style={styles.sectionEyebrow}>ACTIVE SIGNALS ({signals.length})</Text>
          {signals.length === 0 ? (
            <View style={styles.emptyCard}>
              <Sliders size={22} color={C.muted} />
              <Text style={styles.emptyTitle}>No custom signals yet</Text>
              <Text style={styles.emptySub}>
                Tap New above to create a custom metric to track.
              </Text>
            </View>
          ) : (
            <View style={styles.groupedCard}>
              {signals.map((sig, idx) => (
                <View
                  key={sig.key || idx}
                  style={[styles.sigRow, idx < signals.length - 1 && styles.sigRowBorder]}
                >
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.sigLabel}>{sig.label}</Text>
                    <Text style={styles.sigMeta}>
                      {sig.categoryKey} · {sig.inputType}
                      {sig.unit ? ` (${sig.unit})` : ''}
                      {sig.target ? ` · target ${sig.target}` : ''}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => removeSignal(sig.key)}
                    style={styles.deleteBtn}
                  >
                    <Trash2 size={15} color={C.error} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {/* Create Signal Modal */}
      <Modal visible={modalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Signal</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <X size={20} color={C.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 440 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.fieldLabel}>Label</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Reading Minutes"
                placeholderTextColor={C.muted}
                value={form.label}
                onChangeText={(t) => setForm({ ...form, label: t })}
              />

              <Text style={styles.fieldLabel}>Key (optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. reading_minutes"
                placeholderTextColor={C.muted}
                value={form.key}
                onChangeText={(t) => setForm({ ...form, key: t })}
              />

              <Text style={styles.fieldLabel}>Category</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {categories.map((c) => {
                    const active = form.categoryKey === c.key;
                    return (
                      <TouchableOpacity
                        key={c.key}
                        onPress={() => setForm({ ...form, categoryKey: c.key })}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {c.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>

              <Text style={styles.fieldLabel}>Input Type</Text>
              <View style={styles.wrapRow}>
                {['number', 'checkbox', 'slider', 'text'].map((t) => {
                  const active = form.inputType === t;
                  return (
                    <TouchableOpacity
                      key={t}
                      onPress={() => setForm({ ...form, inputType: t })}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{t}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {form.inputType === 'number' ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Unit</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="min"
                      placeholderTextColor={C.muted}
                      value={form.unit}
                      onChangeText={(t) => setForm({ ...form, unit: t })}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Target</Text>
                    <TextInput
                      keyboardType="numeric"
                      style={styles.input}
                      placeholder="30"
                      placeholderTextColor={C.muted}
                      value={form.target}
                      onChangeText={(t) => setForm({ ...form, target: t })}
                    />
                  </View>
                </View>
              ) : null}
            </ScrollView>

            <TouchableOpacity
              onPress={() => void addSignal()}
              disabled={submitting}
              style={styles.saveBtn}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={palette.neutral[950]} />
              ) : (
                <Text style={styles.saveBtnText}>Create Signal</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  headerTitle: { flex: 1, color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: C.amber,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  newBtnText: { color: palette.neutral[950], fontSize: 12, fontWeight: '700' },
  scrollContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 110 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 18, marginBottom: 18 },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  sigRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
  },
  sigRowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  sigLabel: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  sigMeta: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT, marginTop: 2 },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: 'rgba(224,90,90,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 26,
    alignItems: 'center',
  },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: 10 },
  emptySub: { color: C.muted, fontSize: 12.5, textAlign: 'center', marginTop: 5 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: C.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    padding: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: { color: C.text, fontSize: 16.5, fontWeight: '700' },
  fieldLabel: { color: C.subtext, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 11,
    paddingHorizontal: 12,
    height: 42,
    color: C.text,
    fontSize: 14,
    marginBottom: 12,
  },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  chipActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  chipText: { color: C.muted, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: C.amber, fontWeight: '700' },
  saveBtn: {
    marginTop: 8,
    height: 44,
    borderRadius: 12,
    backgroundColor: C.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: palette.neutral[950], fontSize: 14, fontWeight: '700' },
});
