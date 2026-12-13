import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowLeft, Save } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';

interface DailyLogPlanning {
  plannedTasks: number;
  completedTasks: number;
  reasonNotCompleted: string;
}

interface DailyLogReflection {
  win: string;
  mistake: string;
  learned: string;
  bothering: string;
}

export interface DailyLogFormState {
  planning: DailyLogPlanning;
  reflection: DailyLogReflection;
  signals: Record<string, any>;
}

const DEFAULT_PLANNING: DailyLogPlanning = {
  plannedTasks: 0,
  completedTasks: 0,
  reasonNotCompleted: '',
};

const DEFAULT_REFLECTION: DailyLogReflection = {
  win: '',
  mistake: '',
  learned: '',
  bothering: '',
};

export function sanitizeDecimalInput(raw: string): string {
  const normalized = raw.replace(',', '.').replace(/[^0-9.]/g, '');
  const parts = normalized.split('.');
  if (parts.length <= 2) return normalized;
  return `${parts[0]}.${parts.slice(1).join('')}`;
}

export function sanitizeIntegerInput(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

interface DailyCheckinFormProps {
  title: string;
  logEndpoint: string;
  dateParam: string;
  onBack: () => void;
}

export function DailyCheckinForm({
  title,
  logEndpoint,
  dateParam,
  onBack,
}: DailyCheckinFormProps) {
  const qc = useQueryClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const debounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const [form, setForm] = useState<DailyLogFormState>({
    planning: { ...DEFAULT_PLANNING },
    reflection: { ...DEFAULT_REFLECTION },
    signals: {},
  });

  // Raw text buffers keep partial numeric/decimal inputs like "7." intact during editing
  const [signalTexts, setSignalTexts] = useState<Record<string, string>>({});
  const [plannedTasksText, setPlannedTasksText] = useState('0');
  const [completedTasksText, setCompletedTasksText] = useState('0');
  const [schemaSignals, setSchemaSignals] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [logData, sigData] = await Promise.all([
          apiClient.get<any>(logEndpoint),
          apiClient.get<any>('/signals'),
        ]);
        if (cancelled) return;

        const planning: DailyLogPlanning = {
          plannedTasks: Number(logData?.planning?.plannedTasks ?? 0) || 0,
          completedTasks: Number(logData?.planning?.completedTasks ?? 0) || 0,
          reasonNotCompleted: String(logData?.planning?.reasonNotCompleted ?? ''),
        };
        const reflection: DailyLogReflection = {
          win: String(logData?.reflection?.win ?? ''),
          mistake: String(logData?.reflection?.mistake ?? ''),
          learned: String(logData?.reflection?.learned ?? ''),
          bothering: String(logData?.reflection?.bothering ?? ''),
        };
        const signals: Record<string, any> =
          logData?.signals && typeof logData.signals === 'object' ? { ...logData.signals } : {};

        setForm({ planning, reflection, signals });
        setPlannedTasksText(String(planning.plannedTasks));
        setCompletedTasksText(String(planning.completedTasks));

        const initialTexts: Record<string, string> = {};
        for (const [k, v] of Object.entries(signals)) {
          if (v !== null && v !== undefined) {
            initialTexts[k] = String(v);
          }
        }
        setSignalTexts(initialTexts);
        setSchemaSignals(Array.isArray(sigData?.signals) ? sigData.signals : []);
      } catch {
        if (!cancelled) setStatus('Unable to load previous check-in values.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();

    return () => {
      cancelled = true;
      Object.values(debounceTimersRef.current).forEach(clearTimeout);
    };
  }, [logEndpoint]);

  const updateForm = (section: 'planning' | 'reflection', field: string, value: any) => {
    setForm((prev) => ({
      ...prev,
      [section]: {
        ...(section === 'planning'
          ? prev.planning || DEFAULT_PLANNING
          : prev.reflection || DEFAULT_REFLECTION),
        [field]: value,
      },
    }));
  };

  const commitSignal = (key: string, value: any, immediate = false) => {
    setForm((prev) => ({
      ...prev,
      signals: { ...prev.signals, [key]: value },
    }));

    if (debounceTimersRef.current[key]) {
      clearTimeout(debounceTimersRef.current[key]);
    }

    const send = async () => {
      try {
        await apiClient.post('/signals/log', { date: dateParam, key, value });
        void qc.invalidateQueries({ queryKey: ['health'] });
      } catch {
        // Non-fatal auto-save; full Save Check-in remains authoritative
      }
    };

    if (immediate) {
      void send();
    } else {
      debounceTimersRef.current[key] = setTimeout(() => {
        void send();
      }, 450);
    }
  };

  const handleDecimalSignalChange = (key: string, raw: string) => {
    const cleaned = sanitizeDecimalInput(raw);
    setSignalTexts((prev) => ({ ...prev, [key]: cleaned }));

    // Keep partial decimal string like "7." intact in UI while avoiding sending NaN/incomplete float
    if (cleaned === '' || cleaned.endsWith('.')) return;
    const parsed = parseFloat(cleaned);
    if (Number.isFinite(parsed)) {
      commitSignal(key, parsed, false);
    }
  };

  const handleDecimalSignalBlur = (key: string) => {
    const current = signalTexts[key];
    if (!current || current === '.') {
      setSignalTexts((prev) => ({ ...prev, [key]: '' }));
      return;
    }
    const parsed = parseFloat(current);
    if (Number.isFinite(parsed)) {
      setSignalTexts((prev) => ({ ...prev, [key]: String(parsed) }));
      commitSignal(key, parsed, true);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus('');
    Object.values(debounceTimersRef.current).forEach(clearTimeout);

    // Flush any remaining decimal text buffers cleanly
    const mergedSignals = { ...form.signals };
    for (const [k, raw] of Object.entries(signalTexts)) {
      if (raw !== '' && raw !== '.') {
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) {
          mergedSignals[k] = parsed;
        }
      }
    }

    const payload: DailyLogFormState = {
      planning: {
        ...(form.planning || DEFAULT_PLANNING),
        plannedTasks: parseInt(plannedTasksText || '0', 10) || 0,
        completedTasks: parseInt(completedTasksText || '0', 10) || 0,
      },
      reflection: form.reflection || { ...DEFAULT_REFLECTION },
      signals: mergedSignals,
    };

    try {
      await apiClient.post(logEndpoint, payload as unknown as Record<string, unknown>);
      setForm(payload);
      setStatus('Check-in saved');
      void qc.invalidateQueries({ queryKey: ['health'] });
    } catch {
      setStatus('Could not save check-in');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={darkTheme.colors.brand.primary} />
      </View>
    );
  }

  const planning = form.planning || DEFAULT_PLANNING;
  const reflection = form.reflection || DEFAULT_REFLECTION;
  const categories = ['physical', 'habits', 'work'];

  const renderNumberSignal = (key: string, label: string, defaultPlaceholder: string) => (
    <View key={key} style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        keyboardType="decimal-pad"
        placeholder={defaultPlaceholder}
        placeholderTextColor={darkTheme.colors.text.muted}
        value={signalTexts[key] ?? ''}
        onChangeText={(txt) => handleDecimalSignalChange(key, txt)}
        onBlur={() => handleDecimalSignalBlur(key)}
      />
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.iconBtn}
        >
          <ArrowLeft color={darkTheme.colors.text.secondary} size={17} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{title}</Text>
        <TouchableOpacity
          onPress={handleSave}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="Save daily check-in"
          style={styles.saveIconBtn}
        >
          {saving ? (
            <ActivityIndicator size="small" color={darkTheme.colors.brand.primary} />
          ) : (
            <Save color={darkTheme.colors.brand.primary} size={17} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingBottom: 100 }}
        keyboardShouldPersistTaps="handled"
      >
        {status ? <Text style={styles.statusText}>{status}</Text> : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Core Signals</Text>
          <Text style={styles.sectionSub}>How your nervous system and focus feel today</Text>
          {renderNumberSignal('mood', 'Mood (1-10)', '7')}
          {renderNumberSignal('energy', 'Energy (1-10)', '7')}
          {renderNumberSignal('stress', 'Stress (1-10)', '4')}
          {renderNumberSignal('deepWorkHours', 'Deep Work Hours', '3.5')}
          {renderNumberSignal('sleepHours', 'Sleep Duration (hrs)', '7.5')}
        </View>

        {categories.map((category) => {
          const sigs = schemaSignals.filter((s) => s.categoryKey === category && !s.isCore);
          if (sigs.length === 0) return null;

          return (
            <View key={category} style={styles.card}>
              <Text style={[styles.sectionTitle, { textTransform: 'capitalize' }]}>{category}</Text>
              {sigs.map((s) => {
                if (s.dependsOn && Number(form.signals?.[s.dependsOn]) !== Number(s.showIf ?? 1)) {
                  return null;
                }
                if (s.inputType === 'checkbox') {
                  return (
                    <View key={s.key} style={styles.switchRow}>
                      <Text style={styles.switchLabel}>{s.label}</Text>
                      <Switch
                        value={form.signals?.[s.key] === 1}
                        onValueChange={(v) => commitSignal(s.key, v ? 1 : 0, true)}
                        trackColor={{
                          true: darkTheme.colors.brand.primary,
                          false: palette.neutral[700],
                        }}
                      />
                    </View>
                  );
                }
                if (s.inputType === 'number' || s.inputType === 'slider') {
                  return renderNumberSignal(s.key, s.label, '');
                }
                return (
                  <View key={s.key} style={styles.fieldGroup}>
                    <Text style={styles.fieldLabel}>{s.label}</Text>
                    <TextInput
                      style={styles.input}
                      value={String(form.signals?.[s.key] ?? '')}
                      onChangeText={(v) => commitSignal(s.key, v, false)}
                    />
                  </View>
                );
              })}
            </View>
          );
        })}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Planning & Execution</Text>
          <View style={styles.planRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Tasks Planned</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={plannedTasksText}
                onChangeText={(v) => {
                  const clean = sanitizeIntegerInput(v);
                  setPlannedTasksText(clean);
                  updateForm('planning', 'plannedTasks', parseInt(clean || '0', 10) || 0);
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Tasks Completed</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={completedTasksText}
                onChangeText={(v) => {
                  const clean = sanitizeIntegerInput(v);
                  setCompletedTasksText(clean);
                  updateForm('planning', 'completedTasks', parseInt(clean || '0', 10) || 0);
                }}
              />
            </View>
          </View>
          <Text style={styles.fieldLabel}>Unfinished Context</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            multiline
            value={planning.reasonNotCompleted || ''}
            onChangeText={(v) => updateForm('planning', 'reasonNotCompleted', v)}
            placeholder="Anything that shifted today?"
            placeholderTextColor={darkTheme.colors.text.muted}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Daily Reflection</Text>
          {(['win', 'mistake', 'learned', 'bothering'] as const).map((field) => (
            <View key={field} style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { textTransform: 'capitalize' }]}>{field}</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                multiline
                value={reflection[field] || ''}
                onChangeText={(v) => updateForm('reflection', field, v)}
                placeholder={`Note on ${field}...`}
                placeholderTextColor={darkTheme.colors.text.muted}
              />
            </View>
          ))}
        </View>

        <TouchableOpacity
          onPress={handleSave}
          disabled={saving}
          accessibilityRole="button"
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>{saving ? 'Saving...' : 'Save Check-in'}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: darkTheme.colors.background.base },
  center: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    paddingTop: 60,
    paddingBottom: 16,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[700],
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(217,139,43,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { color: darkTheme.colors.text.primary, fontWeight: '800', fontSize: 16 },
  statusText: {
    textAlign: 'center',
    color: darkTheme.colors.brand.primary,
    marginBottom: 14,
    fontWeight: '700',
  },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
  },
  sectionTitle: {
    color: darkTheme.colors.text.primary,
    fontWeight: '800',
    fontSize: 16,
    marginBottom: 8,
  },
  sectionSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginBottom: 14,
  },
  fieldGroup: { marginBottom: 14 },
  fieldLabel: { color: darkTheme.colors.text.muted, fontSize: 11, marginBottom: 6 },
  input: {
    backgroundColor: palette.neutral[900],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    color: darkTheme.colors.text.primary,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    fontSize: 14,
  },
  textArea: { minHeight: 72, textAlignVertical: 'top' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  switchLabel: { color: darkTheme.colors.text.secondary, fontSize: 14 },
  planRow: { flexDirection: 'row', gap: 12, marginBottom: 14 },
  primaryBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
    marginBottom: 20,
  },
  primaryBtnText: { color: palette.neutral[950], fontWeight: '800', fontSize: 15 },
});
