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
import { darkTheme, palette } from '@life-os/design-system';
import { X } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';
import { scheduleAllTaskReminders, scheduleTaskReminders } from '../../utils/notifications';
import {
  CustomDatePickerField,
  CustomDurationPickerField,
  CustomTimePickerField,
} from './CustomPickers';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: '#111113',
  card: darkTheme.colors.background.card,
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.14)',
  amberBorder: 'rgba(217,139,43,0.38)',
  sage: '#6B8E7B',
  error: '#E05A5A',
};

interface CreateTaskSheetProps {
  visible: boolean;
  defaultDate: string;
  goals?: Array<{ id?: string; _id?: string; title: string; status?: string }>;
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}

export function CreateTaskSheet({
  visible,
  defaultDate,
  goals = [],
  onClose,
  onCreated,
}: CreateTaskSheetProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(defaultDate);
  const [dueHour, setDueHour] = useState<number | null>(null);
  const [dueMinute, setDueMinute] = useState<number | null>(null);
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [recurringType, setRecurringType] = useState<'none' | 'daily' | 'weekly' | 'custom'>('none');
  const [recurringInterval, setRecurringInterval] = useState('2');
  const [goalId, setGoalId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setDueDate(defaultDate);
    }
  }, [visible, defaultDate]);

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setDueHour(null);
    setDueMinute(null);
    setDurationMinutes(30);
    setPriority('medium');
    setRecurringType('none');
    setGoalId(null);
  };

  const handleCreate = async () => {
    if (!title.trim()) {
      Alert.alert('Title required', 'Enter what needs to be done.');
      return;
    }
    setSaving(true);
    try {
      const recurring =
        recurringType === 'none'
          ? null
          : {
              type: recurringType,
              interval: recurringType === 'custom' ? Math.max(1, parseInt(recurringInterval, 10) || 2) : 1,
            };

      const dueTime =
        dueHour !== null
          ? `${String(dueHour).padStart(2, '0')}:${String(dueMinute ?? 0).padStart(2, '0')}`
          : null;

      const res = await apiClient.post<{ task?: any }>('/tasks/create', {
        title: title.trim(),
        description: description.trim(),
        dueDate,
        dueTime,
        priority,
        recurring,
        goalId,
        metadata: {
          energyCost: 3,
          estimatedDuration: durationMinutes,
        },
        subtasks: [],
        reminders: [],
      });

      if (res?.task) {
        scheduleTaskReminders(res.task).catch(() => {});
      }
      scheduleAllTaskReminders().catch(() => {});
      resetForm();
      await onCreated();
      onClose();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not create task.');
    } finally {
      setSaving(false);
    }
  };

  const activeGoals = goals.filter(
    (g) => g && g.status !== 'completed' && g.status !== 'archived'
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>New Task</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close new task sheet"
              style={styles.closeBtn}
            >
              <X size={20} color={C.muted} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 12 }}
          >
            <Text style={styles.label}>TITLE</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="What needs to get done?"
              placeholderTextColor={C.muted}
              style={styles.input}
              autoFocus
            />

            <Text style={styles.label}>NOTES (OPTIONAL)</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Context or details..."
              placeholderTextColor={C.muted}
              multiline
              style={[styles.input, { height: 68, paddingTop: 10, textAlignVertical: 'top' }]}
            />

            <CustomDatePickerField label="Due Date" value={dueDate} onChange={setDueDate} />

            <CustomTimePickerField
              label="Time (Optional)"
              hour={dueHour}
              minute={dueMinute}
              nullable
              onChange={(h, m) => {
                setDueHour(h);
                setDueMinute(m);
              }}
              onClear={() => {
                setDueHour(null);
                setDueMinute(null);
              }}
            />

            <CustomDurationPickerField
              label="Estimated Duration"
              durationMinutes={durationMinutes}
              onChange={setDurationMinutes}
            />

            <Text style={styles.label}>PRIORITY</Text>
            <View style={styles.pillsRow}>
              {(['low', 'medium', 'high'] as const).map((p) => {
                const active = priority === p;
                return (
                  <TouchableOpacity
                    key={p}
                    onPress={() => setPriority(p)}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.label}>REPEAT</Text>
            <View style={styles.pillsRow}>
              {(
                [
                  { id: 'none', label: 'Once' },
                  { id: 'daily', label: 'Daily' },
                  { id: 'weekly', label: 'Weekly' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((r) => {
                const active = recurringType === r.id;
                return (
                  <TouchableOpacity
                    key={r.id}
                    onPress={() => setRecurringType(r.id)}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {r.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {recurringType === 'custom' ? (
              <View style={styles.customRecurRow}>
                <Text style={styles.customRecurLabel}>Every</Text>
                <TextInput
                  value={recurringInterval}
                  onChangeText={setRecurringInterval}
                  keyboardType="number-pad"
                  style={styles.customRecurInput}
                />
                <Text style={styles.customRecurLabel}>days</Text>
              </View>
            ) : null}

            {activeGoals.length > 0 ? (
              <>
                <Text style={styles.label}>LINK TO GOAL (OPTIONAL)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {activeGoals.slice(0, 8).map((g) => {
                      const gid = String(g._id || g.id || '');
                      const active = goalId === gid;
                      return (
                        <TouchableOpacity
                          key={gid}
                          onPress={() => setGoalId(active ? null : gid)}
                          style={[styles.goalChip, active && styles.pillActive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[styles.pillText, active && styles.pillTextActive]}
                          >
                            {g.title}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>
              </>
            ) : null}
          </ScrollView>

          <TouchableOpacity
            onPress={() => void handleCreate()}
            disabled={saving}
            style={styles.submitBtn}
          >
            {saving ? (
              <ActivityIndicator color={palette.neutral[950]} />
            ) : (
              <Text style={styles.submitText}>Create Task</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.74)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  title: { color: C.text, fontSize: 18, fontWeight: '700' },
  closeBtn: { padding: 4 },
  label: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1,
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 13,
    height: 44,
    color: C.text,
    fontSize: 14,
  },
  pillsRow: { flexDirection: 'row', gap: 6 },
  pill: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalChip: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 180,
  },
  pillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  pillText: { color: C.subtext, fontSize: 12.5, fontWeight: '600' },
  pillTextActive: { color: C.amber, fontWeight: '700' },
  customRecurRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  customRecurLabel: { color: C.subtext, fontSize: 13 },
  customRecurInput: {
    width: 52,
    height: 36,
    borderRadius: 9,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    color: C.text,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    textAlign: 'center',
  },
  submitBtn: {
    marginTop: 14,
    height: 46,
    borderRadius: 12,
    backgroundColor: C.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: { color: palette.neutral[950], fontSize: 14.5, fontWeight: '700' },
});
