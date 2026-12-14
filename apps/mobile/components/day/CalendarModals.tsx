import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View, Modal, ScrollView } from 'react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { CheckCircle2, Clock, X } from 'lucide-react-native';
import { TimelineBlock, WeekDayItem, formatMinutes } from './types';
import {
  CustomDatePickerField,
  CustomDurationPickerField,
  CustomTimePickerField,
} from './CustomPickers';

interface CalendarModalsProps {
  // Schedule Modal
  scheduleModalOpen: boolean;
  onCloseSchedule: () => void;
  scheduleTitle: string;
  onChangeScheduleTitle: (val: string) => void;
  scheduleDate: string;
  onChangeScheduleDate: (val: string) => void;
  scheduleHour: number;
  scheduleMinute?: number;
  onChangeScheduleHour: (h: number) => void;
  onChangeScheduleTime?: (h: number, m: number) => void;
  scheduleDuration: number;
  onChangeScheduleDuration: (dur: number) => void;
  weekDays: WeekDayItem[];
  onConfirmSchedule: () => void;

  // Block Actions Modal
  selectedBlock: TimelineBlock | null;
  onCloseSelectedBlock: () => void;
  onRescheduleBlock: (offsetHours: number) => void;
  onCompleteBlock: () => void;
  onOpenLogTimeFromBlock: (block: TimelineBlock) => void;

  // Log Time Modal
  logTimeModalOpen: boolean;
  onCloseLogTime: () => void;
  logTaskTitle: string;
  onChangeLogTaskTitle: (val: string) => void;
  logMinutes: string;
  onChangeLogMinutes: (val: string) => void;
  onConfirmLogTime: () => void;

  isMutating: boolean;
}

export function CalendarModals({
  scheduleModalOpen,
  onCloseSchedule,
  scheduleTitle,
  onChangeScheduleTitle,
  scheduleDate,
  onChangeScheduleDate,
  scheduleHour,
  scheduleMinute = 0,
  onChangeScheduleHour,
  onChangeScheduleTime,
  scheduleDuration,
  onChangeScheduleDuration,
  onConfirmSchedule,
  selectedBlock,
  onCloseSelectedBlock,
  onRescheduleBlock,
  onCompleteBlock,
  onOpenLogTimeFromBlock,
  logTimeModalOpen,
  onCloseLogTime,
  logTaskTitle,
  onChangeLogTaskTitle,
  logMinutes,
  onChangeLogMinutes,
  onConfirmLogTime,
  isMutating,
}: CalendarModalsProps) {
  return (
    <>
      {/* SCHEDULE EVENT MODAL */}
      <Modal visible={scheduleModalOpen} transparent animationType="slide" onRequestClose={onCloseSchedule}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Schedule Block</Text>
              <TouchableOpacity
                onPress={onCloseSchedule}
                accessibilityRole="button"
                accessibilityLabel="Close schedule dialog"
              >
                <X size={20} color={darkTheme.colors.text.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 460 }}
            >
              <Text style={styles.inputLabel}>Title</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Deep work, Design review"
                placeholderTextColor={darkTheme.colors.text.muted}
                value={scheduleTitle}
                onChangeText={onChangeScheduleTitle}
              />

              <CustomDatePickerField
                label="Date"
                value={scheduleDate}
                onChange={onChangeScheduleDate}
              />

              <CustomTimePickerField
                label="Start Time"
                hour={scheduleHour}
                minute={scheduleMinute}
                onChange={(h, m) => {
                  if (onChangeScheduleTime) onChangeScheduleTime(h, m);
                  else onChangeScheduleHour(h);
                }}
              />

              <CustomDurationPickerField
                label="Duration"
                durationMinutes={scheduleDuration}
                onChange={onChangeScheduleDuration}
              />
            </ScrollView>

            <TouchableOpacity
              style={styles.primaryModalBtn}
              onPress={onConfirmSchedule}
              disabled={isMutating}
            >
              {isMutating ? (
                <ActivityIndicator color={palette.neutral[950]} />
              ) : (
                <Text style={styles.primaryModalBtnText}>Confirm Schedule</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* BLOCK ACTIONS MODAL */}
      <Modal visible={!!selectedBlock} transparent animationType="fade" onRequestClose={onCloseSelectedBlock}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {selectedBlock?.title}
                </Text>
                {selectedBlock?.planned && (
                  <Text style={styles.modalSubTitle}>
                    {formatMinutes(selectedBlock.planned.startMinute)} –{' '}
                    {formatMinutes(selectedBlock.planned.endMinute)} (
                    {selectedBlock.planned.durationMinutes}m)
                  </Text>
                )}
              </View>
              <TouchableOpacity
                onPress={onCloseSelectedBlock}
                accessibilityRole="button"
                accessibilityLabel="Close block actions"
              >
                <X size={20} color={darkTheme.colors.text.muted} />
              </TouchableOpacity>
            </View>

            <Text style={styles.actionSectionTitle}>Quick Reschedule</Text>
            <View style={styles.rescheduleGrid}>
              {[
                { label: '- 1 Hour', delta: -1 },
                { label: '- 30 Mins', delta: -0.5 },
                { label: '+ 30 Mins', delta: 0.5 },
                { label: '+ 1 Hour', delta: 1 },
              ].map((btn) => (
                <TouchableOpacity
                  key={btn.label}
                  style={styles.rescheduleBtn}
                  onPress={() => onRescheduleBlock(btn.delta)}
                  disabled={isMutating}
                >
                  <Text style={styles.rescheduleBtnText}>{btn.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                style={styles.completeActionBtn}
                onPress={onCompleteBlock}
                disabled={isMutating}
              >
                <CheckCircle2 size={16} color={darkTheme.colors.status.success} />
                <Text style={styles.completeActionBtnText}>Mark Done</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.logTimeActionBtn}
                onPress={() => {
                  if (selectedBlock) {
                    onOpenLogTimeFromBlock(selectedBlock);
                  }
                }}
              >
                <Clock size={16} color={palette.neutral[950]} />
                <Text style={styles.logTimeActionBtnText}>Log Time</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* LOG TIME MODAL */}
      <Modal visible={logTimeModalOpen} transparent animationType="slide" onRequestClose={onCloseLogTime}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Log Execution Time</Text>
              <TouchableOpacity
                onPress={onCloseLogTime}
                accessibilityRole="button"
                accessibilityLabel="Close log time dialog"
              >
                <X size={20} color={darkTheme.colors.text.muted} />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Activity</Text>
            <TextInput
              style={styles.textInput}
              placeholder="What did you focus on?"
              placeholderTextColor={darkTheme.colors.text.muted}
              value={logTaskTitle}
              onChangeText={onChangeLogTaskTitle}
            />

            <Text style={styles.inputLabel}>Minutes Spent</Text>
            <TextInput
              style={styles.textInput}
              keyboardType="numeric"
              placeholder="45"
              placeholderTextColor={darkTheme.colors.text.muted}
              value={logMinutes}
              onChangeText={onChangeLogMinutes}
            />

            <TouchableOpacity
              style={styles.primaryModalBtn}
              onPress={onConfirmLogTime}
              disabled={isMutating}
            >
              {isMutating ? (
                <ActivityIndicator color={palette.neutral[950]} />
              ) : (
                <Text style={styles.primaryModalBtnText}>Save Execution Log</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: darkTheme.colors.background.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: palette.neutral[700],
    padding: 20,
    paddingBottom: 32,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '800',
  },
  modalSubTitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
  inputLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 6,
    marginTop: 10,
  },
  textInput: {
    backgroundColor: palette.neutral[800],
    color: darkTheme.colors.text.primary,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  timeChipsScroll: { marginVertical: 4 },
  timeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    marginRight: 8,
  },
  timeChipActive: {
    backgroundColor: 'rgba(217,139,43,0.18)',
    borderColor: darkTheme.colors.brand.primary,
  },
  timeChipText: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  timeChipTextActive: {
    color: darkTheme.colors.brand.primary,
    fontWeight: '700',
  },
  durationsRow: { flexDirection: 'row', gap: 8, marginTop: 4, marginBottom: 18 },
  durationBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
  },
  durationBtnActive: {
    backgroundColor: 'rgba(217,139,43,0.18)',
    borderColor: darkTheme.colors.brand.primary,
  },
  durationBtnText: { color: darkTheme.colors.text.secondary, fontSize: 12, fontWeight: '600' },
  durationBtnTextActive: { color: darkTheme.colors.brand.primary, fontWeight: '800' },
  primaryModalBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 14,
  },
  primaryModalBtnText: {
    color: palette.neutral[950],
    fontSize: 15,
    fontWeight: '800',
  },
  actionSectionTitle: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
  },
  rescheduleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  rescheduleBtn: {
    width: '48%',
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  rescheduleBtnText: {
    color: darkTheme.colors.text.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  modalActionsRow: { flexDirection: 'row', gap: 10 },
  completeActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(107,142,123,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(107,142,123,0.4)',
    borderRadius: 12,
    paddingVertical: 12,
  },
  completeActionBtnText: {
    color: darkTheme.colors.status.success,
    fontWeight: '700',
    fontSize: 13,
  },
  logTimeActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 12,
  },
  logTimeActionBtnText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 13,
  },
});
