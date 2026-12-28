import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, RefreshCw, Save } from 'lucide-react-native';
import { useRouter } from 'expo-router';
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
};

export default function WeightsScreen() {
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [derived, setDerived] = useState<any>(null);
  const [overrides, setOverrides] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void loadSettings();
  }, []);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const [resData, resDerived] = await Promise.all([
        fetchWithAuth('/settings'),
        fetchWithAuth('/settings/derived'),
      ]);

      if (resData.ok) {
        const d = await resData.json();
        setData(d);
        setOverrides(d.overrides || {});
      }
      if (resDerived.ok) {
        const d = await resDerived.json();
        setDerived(d.derived || null);
      }
    } catch {
      Alert.alert('Error', 'Failed to load weights.');
    } finally {
      setLoading(false);
    }
  };

  const saveOverrides = async () => {
    setSaving(true);
    try {
      const res = await fetchWithAuth('/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(overrides),
      });
      if (res.ok) {
        Alert.alert('Saved', 'Weights updated.');
        await loadSettings();
      } else {
        Alert.alert('Error', 'Failed to save weights.');
      }
    } catch {
      Alert.alert('Error', 'Network request failed.');
    } finally {
      setSaving(false);
    }
  };

  const { confirm } = useConfirm();
  const resetDefaults = async () => {
    const ok = await confirm({
      title: 'Reset defaults?',
      description: 'Clear manual tuning and restore default weights.',
      confirmLabel: 'Reset',
      tone: 'amber',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await fetchWithAuth('/settings', { method: 'DELETE' });
      await loadSettings();
    } finally {
      setSaving(false);
    }
  };

  const getVal = (path: string[], fallback: number) => {
    let ref = overrides;
    for (const p of path) ref = ref?.[p];
    return ref ?? fallback;
  };

  const setVal = (path: string[], value: number) => {
    setOverrides((prev: any) => {
      const copy = JSON.parse(JSON.stringify(prev || {}));
      let ref = copy;
      for (let i = 0; i < path.length - 1; i++) {
        ref[path[i]] ||= {};
        ref = ref[path[i]];
      }
      ref[path[path.length - 1]] = value;
      return copy;
    });
  };

  if (loading && !data) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator color={C.amber} />
      </View>
    );
  }

  const effective = data?.effective || {};
  const phaseThresholds = effective?.phases?.thresholds || {};
  const phaseWeights = effective?.phases?.weights || {};
  const goalWeights = effective?.goals?.pressureWeights || {};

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
        <Text style={styles.headerTitle}>Intelligence Weights</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {derived && typeof derived === 'object' && Object.keys(derived).length > 0 ? (
          <>
            <Text style={styles.sectionEyebrow}>LEARNED BASELINES</Text>
            <View style={styles.card}>
              {Object.entries(derived).map(([key, metric]: any, index, arr) => (
                <View
                  key={key}
                  style={[styles.metricRow, index < arr.length - 1 && styles.rowBorder]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{key}</Text>
                    <Text style={styles.rowSub}>{metric.reason || 'Calibrated automatically'}</Text>
                  </View>
                  <Text style={styles.monoAmber}>
                    {typeof metric.value === 'number' ? metric.value.toFixed(2) : '—'}
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        <Text style={styles.sectionEyebrow}>PHASE THRESHOLDS</Text>
        <View style={styles.card}>
          {Object.entries(phaseThresholds).map(([phase, values]: any, pIdx, pArr) => (
            <View
              key={phase}
              style={pIdx < pArr.length - 1 ? styles.groupSpacer : undefined}
            >
              <Text style={styles.groupPill}>{phase}</Text>
              {Object.entries(values || {}).map(([key, val]: any) => (
                <View key={key} style={styles.inputRow}>
                  <Text style={styles.rowLabel}>{key}</Text>
                  <TextInput
                    keyboardType="decimal-pad"
                    value={String(getVal(['phases', 'thresholds', phase, key], val))}
                    onChangeText={(v) => {
                      const num = parseFloat(v);
                      if (!Number.isNaN(num)) setVal(['phases', 'thresholds', phase, key], num);
                    }}
                    style={styles.numInput}
                  />
                </View>
              ))}
            </View>
          ))}
        </View>

        <Text style={styles.sectionEyebrow}>PHASE SIGNAL WEIGHTS</Text>
        <View style={styles.card}>
          {Object.entries(phaseWeights).map(([key, val]: any) => (
            <View key={key} style={styles.inputRow}>
              <Text style={styles.rowLabel}>{key}</Text>
              <TextInput
                keyboardType="decimal-pad"
                value={String(getVal(['phases', 'weights', key], val))}
                onChangeText={(v) => {
                  const num = parseFloat(v);
                  if (!Number.isNaN(num)) setVal(['phases', 'weights', key], num);
                }}
                style={styles.numInput}
              />
            </View>
          ))}
        </View>

        <Text style={styles.sectionEyebrow}>GOAL PRESSURE WEIGHTS</Text>
        <View style={styles.card}>
          {Object.entries(goalWeights).map(([key, val]: any) => (
            <View key={key} style={styles.inputRow}>
              <Text style={styles.rowLabel}>{key}</Text>
              <TextInput
                keyboardType="decimal-pad"
                value={String(getVal(['goals', 'pressureWeights', key], val))}
                onChangeText={(v) => {
                  const num = parseFloat(v);
                  if (!Number.isNaN(num)) setVal(['goals', 'pressureWeights', key], num);
                }}
                style={styles.numInput}
              />
            </View>
          ))}
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity onPress={resetDefaults} disabled={saving} style={styles.resetBtn}>
            <RefreshCw size={15} color={C.subtext} />
            <Text style={styles.resetBtnText}>Reset</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void saveOverrides()} disabled={saving} style={styles.saveBtn}>
            {saving ? (
              <ActivityIndicator color={palette.neutral[950]} size="small" />
            ) : (
              <>
                <Save size={15} color={palette.neutral[950]} />
                <Text style={styles.saveBtnText}>Save Weights</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingWrap: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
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
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 110 },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 15,
    marginBottom: 20,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  rowTitle: { color: C.text, fontSize: 14, fontWeight: '600', textTransform: 'capitalize' },
  rowSub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
  monoAmber: { color: C.amber, fontSize: 14, fontFamily: MONO_FONT, fontWeight: '700' },
  groupSpacer: { marginBottom: 14 },
  groupPill: {
    color: C.amber,
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  rowLabel: { color: C.subtext, fontSize: 13.5, textTransform: 'capitalize' },
  numInput: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    width: 78,
    height: 38,
    color: C.text,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    textAlign: 'center',
  },
  actionsRow: { flexDirection: 'row', gap: 10 },
  resetBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  resetBtnText: { color: C.subtext, fontSize: 13.5, fontWeight: '600' },
  saveBtn: {
    flex: 2,
    height: 46,
    borderRadius: 12,
    backgroundColor: C.amber,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  saveBtnText: { color: palette.neutral[950], fontSize: 14, fontWeight: '700' },
});
