import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { AlertCircle, ArrowLeft, Globe, MapPin, Mic, Plus, Trash2 } from 'lucide-react-native';
import * as Location from 'expo-location';
import { darkTheme, palette } from '@life-os/design-system';
import { useConfirm } from '../../../components/ui/ConfirmSheet';
import { fetchWithAuth } from '../../../utils/api';
import { getDeviceTimezone } from '../../../utils/timezone';

let MapView: any = null;
let Marker: any = null;
let PROVIDER_DEFAULT: any = undefined;
try {
  const RNMaps = require('react-native-maps');
  MapView = RNMaps.default;
  Marker = RNMaps.Marker;
  PROVIDER_DEFAULT = RNMaps.PROVIDER_DEFAULT;
} catch {
  // Maps native module not available
}

class MapErrorBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onError: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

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

type SavedLocation = {
  name: string;
  lat: number;
  lng: number;
  radius: number;
  voiceAssistantEnabled: boolean;
};

export default function LocationsSettingsScreen() {
  const router = useRouter();
  const deviceTimezone = getDeviceTimezone();

  const [savedTimezone, setSavedTimezone] = useState<string>(deviceTimezone);
  const [syncingTz, setSyncingTz] = useState(false);
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isAdding, setIsAdding] = useState(false);

  const [newName, setNewName] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [selectedCoord, setSelectedCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [mapError, setMapError] = useState(false);
  const [mapRegion, setMapRegion] = useState({
    latitude: 28.6139,
    longitude: 77.209,
    latitudeDelta: 0.01,
    longitudeDelta: 0.01,
  });

  const requestLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = loc.coords;
      setMapRegion({ latitude, longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 });
      setSelectedCoord({ lat: latitude, lng: longitude });
    } catch {
      // ignore location failure
    }
  };

  const fetchProfile = async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/user');
      if (res.ok) {
        const data = await res.json();
        if (data.preferences?.savedLocations) setLocations(data.preferences.savedLocations);
        if (data.settings?.timezone) setSavedTimezone(data.settings.timezone);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void fetchProfile();
      void requestLocation();
    });
  }, []);

  const syncTimezone = async () => {
    setSyncingTz(true);
    try {
      const res = await fetchWithAuth('/user', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { timezone: deviceTimezone } }),
      });
      if (res.ok) {
        setSavedTimezone(deviceTimezone);
      } else {
        Alert.alert('Error', 'Could not update timezone.');
      }
    } catch {
      Alert.alert('Error', 'Network request failed.');
    } finally {
      setSyncingTz(false);
    }
  };

  const persistLocations = async (list: SavedLocation[]) => {
    setSaving(true);
    try {
      const res = await fetchWithAuth('/user', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: { savedLocations: list } }),
      });
      if (!res.ok) throw new Error();
      setLocations(list);
      setIsAdding(false);
      setNewName('');
    } catch {
      Alert.alert('Error', 'Could not save location.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = () => {
    if (!newName.trim()) {
      Alert.alert('Name required', 'Enter a name like "Home" or "Office".');
      return;
    }
    if (!selectedCoord) {
      Alert.alert('Location unavailable', 'Enable location access to pin this zone.');
      return;
    }
    void persistLocations([
      ...locations,
      {
        name: newName.trim(),
        lat: selectedCoord.lat,
        lng: selectedCoord.lng,
        radius: 150,
        voiceAssistantEnabled: voiceEnabled,
      },
    ]);
  };

  const { confirm } = useConfirm();
  const handleDelete = async (index: number) => {
    const ok = await confirm({
      title: 'Remove zone?',
      description: `Delete "${locations[index].name}"?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    void persistLocations(locations.filter((_, i) => i !== index));
  };

  const toggleVoice = (index: number) => {
    const updated = locations.map((l, i) =>
      i === index ? { ...l, voiceAssistantEnabled: !l.voiceAssistantEnabled } : l
    );
    void persistLocations(updated);
  };

  const renderMap = () => {
    if (!MapView || mapError) {
      return (
        <View style={styles.mapFallback}>
          <AlertCircle size={22} color={C.muted} />
          <Text style={styles.mapFallbackText}>
            {selectedCoord
              ? `Using GPS: ${selectedCoord.lat.toFixed(4)}, ${selectedCoord.lng.toFixed(4)}`
              : 'Map preview unavailable'}
          </Text>
        </View>
      );
    }
    return (
      <MapErrorBoundary onError={() => setMapError(true)}>
        <View style={styles.mapWrap}>
          <MapView
            provider={PROVIDER_DEFAULT}
            style={{ width: '100%', height: 170 }}
            region={mapRegion}
            onRegionChangeComplete={setMapRegion}
            onPress={(e: any) =>
              setSelectedCoord({
                lat: e.nativeEvent.coordinate.latitude,
                lng: e.nativeEvent.coordinate.longitude,
              })
            }
            onError={() => setMapError(true)}
          >
            {selectedCoord ? (
              <Marker
                coordinate={{ latitude: selectedCoord.lat, longitude: selectedCoord.lng }}
                pinColor={C.amber}
              />
            ) : null}
          </MapView>
        </View>
      </MapErrorBoundary>
    );
  };

  const tzMatches = savedTimezone === deviceTimezone;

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
        <Text style={styles.headerTitle}>Locations &amp; Timezone</Text>
        <TouchableOpacity
          onPress={() => setIsAdding((v) => !v)}
          style={styles.addHeaderBtn}
        >
          <Plus size={14} color={palette.neutral[950]} />
          <Text style={styles.addHeaderText}>{isAdding ? 'Close' : 'Add Zone'}</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={C.amber} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Timezone Card */}
          <Text style={styles.sectionEyebrow}>TIMEZONE</Text>
          <View style={styles.card}>
            <View style={styles.tzRow}>
              <View style={styles.tzIconBox}>
                <Globe size={18} color={C.amber} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.tzValue}>{savedTimezone}</Text>
                <Text style={styles.tzSub}>
                  {tzMatches ? 'Synced with this device' : `Device: ${deviceTimezone}`}
                </Text>
              </View>
              {!tzMatches ? (
                <TouchableOpacity
                  onPress={() => void syncTimezone()}
                  disabled={syncingTz}
                  style={styles.syncPill}
                >
                  {syncingTz ? (
                    <ActivityIndicator size="small" color={C.amber} />
                  ) : (
                    <Text style={styles.syncPillText}>Sync</Text>
                  )}
                </TouchableOpacity>
              ) : (
                <Text style={styles.syncedLabel}>Synced</Text>
              )}
            </View>
          </View>

          {/* Add Zone Form */}
          {isAdding ? (
            <View style={styles.card}>
              <Text style={styles.formTitle}>New Saved Zone</Text>
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="Name (e.g. Home, Office, Gym)"
                placeholderTextColor={C.muted}
                style={styles.input}
              />
              {renderMap()}
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Allow Ambient Voice</Text>
                  <Text style={styles.rowSub}>Enable hands-free voice when inside this zone</Text>
                </View>
                <Switch
                  value={voiceEnabled}
                  onValueChange={setVoiceEnabled}
                  trackColor={{ false: '#25262E', true: C.amber }}
                  thumbColor="#F7F5F0"
                />
              </View>
              <TouchableOpacity
                onPress={handleAdd}
                disabled={saving}
                style={styles.saveBtn}
              >
                {saving ? (
                  <ActivityIndicator size="small" color={palette.neutral[950]} />
                ) : (
                  <Text style={styles.saveBtnText}>Save Zone</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Saved Zones */}
          <Text style={styles.sectionEyebrow}>SAVED ZONES ({locations.length})</Text>
          {locations.length === 0 ? (
            <View style={styles.emptyCard}>
              <MapPin size={22} color={C.muted} />
              <Text style={styles.emptyTitle}>No saved zones yet</Text>
              <Text style={styles.emptySub}>
                Add Home, Office, or Gym so Aven adapts reminders and voice context by place.
              </Text>
            </View>
          ) : (
            <View style={styles.groupedCard}>
              {locations.map((loc, idx) => (
                <View
                  key={`${loc.name}-${idx}`}
                  style={[styles.zoneRow, idx < locations.length - 1 && styles.zoneRowBorder]}
                >
                  <View style={styles.zoneIconBox}>
                    <MapPin size={16} color={C.amber} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.zoneName}>{loc.name}</Text>
                    <Text style={styles.zoneMeta}>
                      {loc.radius || 150}m radius · {loc.voiceAssistantEnabled ? 'Voice on' : 'Voice off'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => toggleVoice(idx)}
                    style={[
                      styles.iconPill,
                      loc.voiceAssistantEnabled && styles.iconPillActive,
                    ]}
                  >
                    <Mic size={14} color={loc.voiceAssistantEnabled ? C.amber : C.muted} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleDelete(idx)}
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
  addHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: C.amber,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  addHeaderText: { color: palette.neutral[950], fontSize: 12, fontWeight: '700' },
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
  tzRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tzIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: C.amberBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tzValue: { color: C.text, fontSize: 14.5, fontFamily: MONO_FONT, fontWeight: '700' },
  tzSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  syncPill: {
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  syncPillText: { color: C.amber, fontSize: 12, fontWeight: '700' },
  syncedLabel: { color: C.sage, fontSize: 12, fontFamily: MONO_FONT, fontWeight: '600' },
  formTitle: { color: C.text, fontSize: 15, fontWeight: '700', marginBottom: 12 },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    color: C.text,
    fontSize: 14.5,
    marginBottom: 12,
  },
  mapWrap: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 12,
  },
  mapFallback: {
    height: 92,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 12,
  },
  mapFallbackText: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  rowTitle: { color: C.text, fontSize: 14, fontWeight: '600' },
  rowSub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
  saveBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: C.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: palette.neutral[950], fontSize: 14, fontWeight: '700' },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  zoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 10,
  },
  zoneRowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  zoneIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.amberBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoneName: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  zoneMeta: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT, marginTop: 2 },
  iconPill: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: C.amberBg,
    borderColor: C.amberBorder,
  },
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
  emptySub: {
    color: C.muted,
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 5,
    lineHeight: 18,
  },
});
