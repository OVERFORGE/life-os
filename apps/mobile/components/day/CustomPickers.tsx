import React, { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, Timer, X } from 'lucide-react-native';
import { formatLocalDateOnly, parseLocalDateOnly } from '../../utils/timezone';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: '#111113',
  surface: '#17171A',
  elevated: '#1E1F24',
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.14)',
  amberBorder: 'rgba(217,139,43,0.38)',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatFriendlyDate(dateStr: string): string {
  if (!dateStr) return 'Select date';
  const todayStr = formatLocalDateOnly();
  const tmrw = new Date();
  tmrw.setDate(tmrw.getDate() + 1);
  const tmrwStr = toDateStr(tmrw);

  const d = parseLocalDateOnly(dateStr);
  const short = `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
  if (dateStr === todayStr) return `Today · ${short}`;
  if (dateStr === tmrwStr) return `Tomorrow · ${short}`;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${weekday}, ${short}`;
}

export function formatFriendlyTime(hour: number, minute: number): string {
  const h12 = hour % 12 || 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  return `${h12}:${String(minute).padStart(2, '0')} ${ampm}`;
}

export function formatFriendlyDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// ─── 1. Custom Date Picker ───────────────────────────────────────────────────
export function CustomDatePickerField({
  label = 'Date',
  value,
  onChange,
}: {
  label?: string;
  value: string;
  onChange: (dateStr: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const initialDate = useMemo(() => (value ? parseLocalDateOnly(value) : new Date()), [value]);
  const [viewYear, setViewYear] = useState(() => initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(() => initialDate.getMonth());

  useEffect(() => {
    if (!value) return;
    const parsed = parseLocalDateOnly(value);
    setViewYear(parsed.getFullYear());
    setViewMonth(parsed.getMonth());
  }, [value]);

  const todayStr = formatLocalDateOnly();

  const daysGrid = useMemo(() => {
    const firstDow = new Date(viewYear, viewMonth, 1).getDay();
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= totalDays; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [viewYear, viewMonth]);

  const applyPreset = (preset: 'today' | 'tomorrow' | 'weekend' | 'next_week') => {
    const d = new Date();
    if (preset === 'tomorrow') d.setDate(d.getDate() + 1);
    else if (preset === 'weekend') {
      const dow = d.getDay();
      d.setDate(d.getDate() + (dow === 6 ? 7 : 6 - dow));
    } else if (preset === 'next_week') {
      const dow = d.getDay();
      d.setDate(d.getDate() + (dow === 0 ? 1 : 8 - dow));
    }
    const nextStr = toDateStr(d);
    onChange(nextStr);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setOpen(false);
  };

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <View style={styles.fieldWrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => setOpen((v) => !v)}
        style={[styles.trigger, open && styles.triggerOpen]}
      >
        <View style={styles.triggerLeft}>
          <Calendar size={15} color={C.amber} />
          <Text style={styles.triggerText}>{formatFriendlyDate(value)}</Text>
        </View>
        <ChevronDown
          size={15}
          color={C.muted}
          style={open ? { transform: [{ rotate: '180deg' }] } : undefined}
        />
      </TouchableOpacity>

      {open ? (
        <View style={styles.popover}>
          {/* Quick Presets */}
          <View style={styles.presetRow}>
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'tomorrow', label: 'Tomorrow' },
                { id: 'weekend', label: 'Weekend' },
                { id: 'next_week', label: 'Next Wk' },
              ] as const
            ).map((p) => (
              <TouchableOpacity
                key={p.id}
                onPress={() => applyPreset(p.id)}
                style={styles.presetBtn}
              >
                <Text style={styles.presetText}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Month Header */}
          <View style={styles.calHeader}>
            <TouchableOpacity onPress={() => stepMonth(-1)} style={styles.navIconBtn}>
              <ChevronLeft size={16} color={C.subtext} />
            </TouchableOpacity>
            <Text style={styles.calMonthTitle}>
              {MONTHS[viewMonth]} {viewYear}
            </Text>
            <TouchableOpacity onPress={() => stepMonth(1)} style={styles.navIconBtn}>
              <ChevronRight size={16} color={C.subtext} />
            </TouchableOpacity>
          </View>

          {/* DOW Header */}
          <View style={styles.dowRow}>
            {DOW.map((d) => (
              <Text key={d} style={styles.dowText}>
                {d}
              </Text>
            ))}
          </View>

          {/* 7-column Day Grid */}
          <View style={styles.grid}>
            {daysGrid.map((dayNum, idx) => {
              if (!dayNum) return <View key={`e-${idx}`} style={styles.dayCell} />;
              const cellStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
              const isSelected = cellStr === value;
              const isToday = cellStr === todayStr;
              return (
                <TouchableOpacity
                  key={cellStr}
                  onPress={() => {
                    onChange(cellStr);
                    setOpen(false);
                  }}
                  style={[
                    styles.dayCell,
                    isSelected && styles.dayCellSelected,
                    !isSelected && isToday && styles.dayCellToday,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      isSelected && styles.dayTextSelected,
                      !isSelected && isToday && styles.dayTextToday,
                    ]}
                  >
                    {dayNum}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ─── 2. Custom Time Picker ───────────────────────────────────────────────────
const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTE_STEPS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

export function CustomTimePickerField({
  label = 'Start Time',
  hour,
  minute,
  nullable = false,
  onChange,
  onClear,
}: {
  label?: string;
  hour: number | null;
  minute: number | null;
  nullable?: boolean;
  onChange: (h: number, m: number) => void;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);

  const effectiveHour = hour ?? 9;
  const effectiveMinute = minute ?? 0;
  const isPm = effectiveHour >= 12;
  const hour12 = effectiveHour % 12 || 12;

  const setHour12 = (h12: number, pm: boolean) => {
    const h24 = pm ? (h12 === 12 ? 12 : h12 + 12) : h12 === 12 ? 0 : h12;
    onChange(h24, effectiveMinute);
  };

  const shiftMinutes = (delta: number) => {
    const total = ((effectiveHour * 60 + effectiveMinute + delta) % 1440 + 1440) % 1440;
    onChange(Math.floor(total / 60), total % 60);
  };

  return (
    <View style={styles.fieldWrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            if (hour === null) onChange(9, 0);
            setOpen((v) => !v);
          }}
          style={[styles.trigger, { flex: 1 }, open && styles.triggerOpen]}
        >
          <View style={styles.triggerLeft}>
            <Clock size={15} color={C.amber} />
            <Text style={[styles.triggerText, hour === null && { color: C.muted }]}>
              {hour === null ? 'Anytime (optional)' : formatFriendlyTime(effectiveHour, effectiveMinute)}
            </Text>
          </View>
          <ChevronDown
            size={15}
            color={C.muted}
            style={open ? { transform: [{ rotate: '180deg' }] } : undefined}
          />
        </TouchableOpacity>

        {nullable && hour !== null && onClear ? (
          <TouchableOpacity
            onPress={() => {
              onClear();
              setOpen(false);
            }}
            style={styles.clearBtn}
          >
            <X size={15} color={C.muted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {open ? (
        <View style={styles.popover}>
          <View style={styles.timeTopRow}>
            <View style={styles.ampmTrack}>
              <TouchableOpacity
                onPress={() => setHour12(hour12, false)}
                style={[styles.ampmBtn, !isPm && styles.ampmBtnActive]}
              >
                <Text style={[styles.ampmText, !isPm && styles.ampmTextActive]}>AM</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setHour12(hour12, true)}
                style={[styles.ampmBtn, isPm && styles.ampmBtnActive]}
              >
                <Text style={[styles.ampmText, isPm && styles.ampmTextActive]}>PM</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.fineTuneRow}>
              <TouchableOpacity onPress={() => shiftMinutes(-5)} style={styles.fineBtn}>
                <Text style={styles.fineBtnText}>-5m</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => shiftMinutes(5)} style={styles.fineBtn}>
                <Text style={styles.fineBtnText}>+5m</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={styles.subLabel}>HOUR</Text>
          <View style={styles.chipGrid}>
            {HOURS_12.map((h) => {
              const active = hour12 === h && hour !== null;
              return (
                <TouchableOpacity
                  key={h}
                  onPress={() => setHour12(h, isPm)}
                  style={[styles.smallChip, active && styles.smallChipActive]}
                >
                  <Text style={[styles.smallChipText, active && styles.smallChipTextActive]}>
                    {h}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[styles.subLabel, { marginTop: 10 }]}>MINUTE</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {MINUTE_STEPS.map((m) => {
                const active = effectiveMinute === m && hour !== null;
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => onChange(effectiveHour, m)}
                    style={[styles.minChip, active && styles.smallChipActive]}
                  >
                    <Text style={[styles.smallChipText, active && styles.smallChipTextActive]}>
                      :{String(m).padStart(2, '0')}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

// ─── 3. Custom Duration Picker ───────────────────────────────────────────────
const HOUR_OPTS = [0, 1, 2, 3, 4, 5, 6];
const MIN_OPTS = [0, 5, 10, 15, 20, 30, 45];

export function CustomDurationPickerField({
  label = 'Duration',
  durationMinutes,
  onChange,
}: {
  label?: string;
  durationMinutes: number;
  onChange: (mins: number) => void;
}) {
  const [open, setOpen] = useState(false);

  const curH = Math.floor(durationMinutes / 60);
  const curM = durationMinutes % 60;

  const setHM = (h: number, m: number) => {
    const total = Math.max(5, h * 60 + m);
    onChange(total);
  };

  return (
    <View style={styles.fieldWrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => setOpen((v) => !v)}
        style={[styles.trigger, open && styles.triggerOpen]}
      >
        <View style={styles.triggerLeft}>
          <Timer size={15} color={C.amber} />
          <Text style={styles.triggerText}>{formatFriendlyDuration(durationMinutes)}</Text>
        </View>
        <View style={styles.fineTuneRow}>
          <TouchableOpacity
            onPress={(e) => {
              e.stopPropagation?.();
              onChange(Math.max(5, durationMinutes - 5));
            }}
            style={styles.inlineMinusPlus}
          >
            <Text style={styles.inlineMinusPlusText}>-5m</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={(e) => {
              e.stopPropagation?.();
              onChange(Math.min(480, durationMinutes + 5));
            }}
            style={styles.inlineMinusPlus}
          >
            <Text style={styles.inlineMinusPlusText}>+5m</Text>
          </TouchableOpacity>
          <ChevronDown
            size={15}
            color={C.muted}
            style={open ? { transform: [{ rotate: '180deg' }], marginLeft: 2 } : { marginLeft: 2 }}
          />
        </View>
      </TouchableOpacity>

      {open ? (
        <View style={styles.popover}>
          <Text style={styles.subLabel}>HOURS</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {HOUR_OPTS.map((h) => {
                const active = curH === h;
                return (
                  <TouchableOpacity
                    key={h}
                    onPress={() => setHM(h, curM)}
                    style={[styles.minChip, active && styles.smallChipActive]}
                  >
                    <Text style={[styles.smallChipText, active && styles.smallChipTextActive]}>
                      {h}h
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <Text style={styles.subLabel}>MINUTES</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {MIN_OPTS.map((m) => {
                const active = curM === m;
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setHM(curH, m)}
                    style={[styles.minChip, active && styles.smallChipActive]}
                  >
                    <Text style={[styles.smallChipText, active && styles.smallChipTextActive]}>
                      {m}m
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fieldWrap: { marginTop: 10 },
  label: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 6,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 13,
    height: 44,
  },
  triggerOpen: { borderColor: C.amberBorder },
  triggerLeft: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  triggerText: { color: C.text, fontSize: 13.5, fontFamily: MONO_FONT, fontWeight: '600' },
  clearBtn: {
    width: 40,
    height: 44,
    borderRadius: 12,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popover: {
    marginTop: 8,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 12,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 10,
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  presetBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  presetText: { color: C.subtext, fontSize: 11, fontFamily: MONO_FONT, fontWeight: '600' },
  calHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  navIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calMonthTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  dowRow: { flexDirection: 'row', marginBottom: 4 },
  dowText: {
    flex: 1,
    textAlign: 'center',
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: {
    width: '14.285%',
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    marginVertical: 1,
  },
  dayCellSelected: { backgroundColor: C.amber },
  dayCellToday: { borderWidth: 1, borderColor: C.amberBorder },
  dayText: { color: C.subtext, fontSize: 12.5, fontFamily: MONO_FONT },
  dayTextSelected: { color: palette.neutral[950], fontWeight: '700' },
  dayTextToday: { color: C.amber, fontWeight: '700' },
  timeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  ampmTrack: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  ampmBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 7 },
  ampmBtnActive: { backgroundColor: C.amberBg },
  ampmText: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT, fontWeight: '700' },
  ampmTextActive: { color: C.amber },
  fineTuneRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fineBtn: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  fineBtnText: { color: C.subtext, fontSize: 11, fontFamily: MONO_FONT },
  inlineMinusPlus: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  inlineMinusPlusText: { color: C.subtext, fontSize: 10.5, fontFamily: MONO_FONT },
  subLabel: {
    color: C.muted,
    fontSize: 9.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1,
    marginBottom: 6,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  smallChip: {
    width: '15%',
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  minChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  smallChipActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  smallChipText: { color: C.subtext, fontSize: 12, fontFamily: MONO_FONT, fontWeight: '600' },
  smallChipTextActive: { color: C.amber, fontWeight: '700' },
});
