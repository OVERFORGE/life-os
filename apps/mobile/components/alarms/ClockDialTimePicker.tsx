import React, { useMemo, useRef, useState } from 'react';
import {
  Modal,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { Keyboard, Clock } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const DIAL_SIZE = 244;
const DIAL_CENTER = DIAL_SIZE / 2;
const NUMBER_RADIUS = 92;

export interface ClockDialTimePickerProps {
  visible: boolean;
  initialTime24: string;
  onConfirm: (time24: string) => void;
  onCancel: () => void;
}

function parse24h(hhmm: string): { hour12: number; minute: number; isPm: boolean } {
  const parts = (hhmm || '07:30').split(':');
  const h24 = Math.min(23, Math.max(0, Number(parts[0]) || 7));
  const m = Math.min(59, Math.max(0, Number(parts[1]) || 0));
  const isPm = h24 >= 12;
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute: m, isPm };
}

function to24h(hour12: number, minute: number, isPm: boolean): string {
  let h24 = hour12 % 12;
  if (isPm) h24 += 12;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function ClockDialTimePicker({
  visible,
  initialTime24,
  onConfirm,
  onCancel,
}: ClockDialTimePickerProps) {
  const parsed = useMemo(() => parse24h(initialTime24), [initialTime24]);
  const [hour12, setHour12] = useState(parsed.hour12);
  const [minute, setMinute] = useState(parsed.minute);
  const [isPm, setIsPm] = useState(parsed.isPm);
  const [mode, setMode] = useState<'hour' | 'minute'>('hour');
  const [keyboardMode, setKeyboardMode] = useState(false);
  const [hourInput, setHourInput] = useState(String(parsed.hour12).padStart(2, '0'));
  const [minInput, setMinInput] = useState(String(parsed.minute).padStart(2, '0'));

  const lastValRef = useRef<number>(-1);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const updateFromAngle = (dx: number, dy: number, isRelease: boolean) => {
    let angle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
    if (angle < 0) angle += 360;

    if (modeRef.current === 'hour') {
      let h = Math.round(angle / 30);
      if (h === 0) h = 12;
      if (h !== lastValRef.current) {
        lastValRef.current = h;
        setHour12(h);
        setHourInput(String(h).padStart(2, '0'));
        void Haptics.selectionAsync().catch(() => {});
      }
      if (isRelease) {
        setMode('minute');
        lastValRef.current = -1;
      }
    } else {
      let m = Math.round(angle / 6) % 60;
      if (m !== lastValRef.current) {
        lastValRef.current = m;
        setMinute(m);
        setMinInput(String(m).padStart(2, '0'));
        if (m % 5 === 0) {
          void Haptics.selectionAsync().catch(() => {});
        }
      }
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          updateFromAngle(locationX - DIAL_CENTER, locationY - DIAL_CENTER, false);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          updateFromAngle(locationX - DIAL_CENTER, locationY - DIAL_CENTER, false);
        },
        onPanResponderRelease: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          updateFromAngle(locationX - DIAL_CENTER, locationY - DIAL_CENTER, true);
        },
      }),
    []
  );

  const activeAngleDeg = mode === 'hour' ? (hour12 % 12) * 30 : minute * 6;
  const activeRad = ((activeAngleDeg - 90) * Math.PI) / 180;
  const handX = DIAL_CENTER + NUMBER_RADIUS * Math.cos(activeRad);
  const handY = DIAL_CENTER + NUMBER_RADIUS * Math.sin(activeRad);

  const dialNumbers = useMemo(() => {
    if (mode === 'hour') {
      return Array.from({ length: 12 }, (_, idx) => {
        const val = idx === 0 ? 12 : idx;
        const rad = ((idx * 30 - 90) * Math.PI) / 180;
        return {
          val,
          label: String(val),
          x: DIAL_CENTER + NUMBER_RADIUS * Math.cos(rad),
          y: DIAL_CENTER + NUMBER_RADIUS * Math.sin(rad),
          selected: hour12 === val,
        };
      });
    }
    return Array.from({ length: 12 }, (_, idx) => {
      const val = idx * 5;
      const rad = ((idx * 30 - 90) * Math.PI) / 180;
      return {
        val,
        label: String(val).padStart(2, '0'),
        x: DIAL_CENTER + NUMBER_RADIUS * Math.cos(rad),
        y: DIAL_CENTER + NUMBER_RADIUS * Math.sin(rad),
        selected: minute === val,
      };
    });
  }, [mode, hour12, minute]);

  const handleConfirm = () => {
    if (keyboardMode) {
      const h = Math.min(12, Math.max(1, Number(hourInput) || hour12));
      const m = Math.min(59, Math.max(0, Number(minInput) || 0));
      onConfirm(to24h(h, m, isPm));
      return;
    }
    onConfirm(to24h(hour12, minute, isPm));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>SELECT TIME</Text>

          {/* Digital Header + AM/PM */}
          <View style={styles.headerRow}>
            {keyboardMode ? (
              <View style={styles.digitalRow}>
                <TextInput
                  value={hourInput}
                  onChangeText={(t) => setHourInput(t.replace(/[^0-9]/g, '').slice(0, 2))}
                  keyboardType="number-pad"
                  maxLength={2}
                  style={[styles.timeTile, styles.timeTileActive, styles.timeTileInput]}
                />
                <Text style={styles.colon}>:</Text>
                <TextInput
                  value={minInput}
                  onChangeText={(t) => setMinInput(t.replace(/[^0-9]/g, '').slice(0, 2))}
                  keyboardType="number-pad"
                  maxLength={2}
                  style={[styles.timeTile, styles.timeTileInput]}
                />
              </View>
            ) : (
              <View style={styles.digitalRow}>
                <TouchableOpacity
                  onPress={() => setMode('hour')}
                  style={[styles.timeTile, mode === 'hour' && styles.timeTileActive]}
                >
                  <Text style={[styles.timeTileText, mode === 'hour' && styles.timeTileTextActive]}>
                    {String(hour12).padStart(2, '0')}
                  </Text>
                </TouchableOpacity>
                <Text style={styles.colon}>:</Text>
                <TouchableOpacity
                  onPress={() => setMode('minute')}
                  style={[styles.timeTile, mode === 'minute' && styles.timeTileActive]}
                >
                  <Text style={[styles.timeTileText, mode === 'minute' && styles.timeTileTextActive]}>
                    {String(minute).padStart(2, '0')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <View style={styles.ampmCol}>
              <TouchableOpacity
                onPress={() => setIsPm(false)}
                style={[styles.ampmBtn, !isPm && styles.ampmBtnActive]}
              >
                <Text style={[styles.ampmText, !isPm && styles.ampmTextActive]}>AM</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setIsPm(true)}
                style={[styles.ampmBtn, isPm && styles.ampmBtnActive]}
              >
                <Text style={[styles.ampmText, isPm && styles.ampmTextActive]}>PM</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Interactive Analog Clock Dial */}
          {!keyboardMode && (
            <View style={styles.dialContainer} {...panResponder.panHandlers}>
              <Svg width={DIAL_SIZE} height={DIAL_SIZE}>
                <Circle
                  cx={DIAL_CENTER}
                  cy={DIAL_CENTER}
                  r={DIAL_CENTER - 2}
                  fill="#1C1C21"
                  stroke="#2B2B34"
                  strokeWidth={1}
                />
                <Line
                  x1={DIAL_CENTER}
                  y1={DIAL_CENTER}
                  x2={handX}
                  y2={handY}
                  stroke={darkTheme.colors.brand.primary}
                  strokeWidth={2}
                />
                <Circle cx={DIAL_CENTER} cy={DIAL_CENTER} r={4} fill={darkTheme.colors.brand.primary} />
                <Circle cx={handX} cy={handY} r={19} fill={darkTheme.colors.brand.primary} />
              </Svg>
              {dialNumbers.map((n) => (
                <View
                  key={n.val}
                  pointerEvents="none"
                  style={[
                    styles.dialLabelWrap,
                    {
                      left: n.x - 18,
                      top: n.y - 18,
                    },
                  ]}
                >
                  <Text style={[styles.dialLabel, n.selected && styles.dialLabelSelected]}>
                    {n.label}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {/* Footer */}
          <View style={styles.footer}>
            <TouchableOpacity
              onPress={() => setKeyboardMode((k) => !k)}
              style={styles.kbToggle}
              accessibilityLabel="Toggle keyboard input"
            >
              {keyboardMode ? (
                <Clock size={18} color="#A2A2AA" />
              ) : (
                <Keyboard size={18} color="#A2A2AA" />
              )}
            </TouchableOpacity>

            <View style={styles.footerBtns}>
              <TouchableOpacity onPress={onCancel} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleConfirm} style={styles.okBtn}>
                <Text style={styles.okText}>OK</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 332,
    backgroundColor: '#151519',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: '#2A2A32',
    padding: 20,
  },
  eyebrow: {
    color: '#88888E',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  digitalRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeTile: {
    width: 78,
    height: 66,
    borderRadius: 14,
    backgroundColor: '#1F1F26',
    borderWidth: 1,
    borderColor: '#2C2C36',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeTileActive: {
    backgroundColor: 'rgba(217,139,43,0.18)',
    borderColor: 'rgba(217,139,43,0.55)',
  },
  timeTileInput: {
    color: '#F5E6C8',
    fontFamily: MONO_FONT,
    fontSize: 34,
    fontWeight: '700',
    textAlign: 'center',
  },
  timeTileText: {
    color: '#E5E4DE',
    fontFamily: MONO_FONT,
    fontSize: 34,
    fontWeight: '700',
  },
  timeTileTextActive: {
    color: '#F5E6C8',
  },
  colon: {
    color: '#88888E',
    fontFamily: MONO_FONT,
    fontSize: 30,
    fontWeight: '700',
    marginHorizontal: 6,
  },
  ampmCol: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#2D2D36',
  },
  ampmBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#1C1C22',
    alignItems: 'center',
  },
  ampmBtnActive: {
    backgroundColor: 'rgba(217,139,43,0.25)',
  },
  ampmText: {
    color: '#88888E',
    fontSize: 12,
    fontWeight: '700',
  },
  ampmTextActive: {
    color: '#D98B2B',
  },
  dialContainer: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    alignSelf: 'center',
    marginBottom: 16,
    position: 'relative',
  },
  dialLabelWrap: {
    position: 'absolute',
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialLabel: {
    color: '#D5D4CE',
    fontFamily: MONO_FONT,
    fontSize: 14,
    fontWeight: '600',
  },
  dialLabelSelected: {
    color: '#111113',
    fontWeight: '700',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  kbToggle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1E1E24',
  },
  footerBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cancelText: {
    color: '#9A9AA2',
    fontSize: 14,
    fontWeight: '600',
  },
  okBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  okText: {
    color: '#111113',
    fontSize: 14,
    fontWeight: '700',
  },
});
