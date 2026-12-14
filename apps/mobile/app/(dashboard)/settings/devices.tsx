import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Globe,
  Laptop,
  LogOut,
  Monitor,
  RefreshCw,
  Shield,
  Smartphone,
  Tablet,
} from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { darkTheme } from '@life-os/design-system';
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
  sage: '#6B8E7B',
  sageBg: 'rgba(107,142,123,0.14)',
  error: '#E05A5A',
};

interface SessionEntry {
  id: string;
  deviceType: 'mobile' | 'desktop' | 'tablet' | 'web';
  platform: string;
  browser: string;
  os: string;
  deviceName?: string;
  title?: string;
  subtitle?: string;
  networkLabel?: string;
  ipAddress: string;
  lastActive: string;
  createdAt: string;
  isCurrent: boolean;
}

function formatRelativeTime(date: string): string {
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function getCleanDeviceTitle(s: SessionEntry): string {
  if (s.title && s.title.trim()) return s.title;
  if (s.deviceName && s.deviceName.trim()) return s.deviceName;
  if (s.platform === 'Desktop App') return 'LifeOS Desktop';
  if (s.platform === 'Mobile App') return s.os === 'iOS' ? 'iPhone' : 'Android Phone';
  return `${s.browser} on ${s.os}`;
}

export default function DevicesScreen() {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionEntry[]>([]);
  const [maxDevices, setMaxDevices] = useState<number>(5);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/sessions');
      if (res.ok) {
        const data = await res.json();
        if (data.sessions) setSessions(data.sessions);
        if (typeof data.maxDevices === 'number') setMaxDevices(data.maxDevices);
      }
    } catch {
      Alert.alert('Error', 'Could not load active devices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchSessions();
    });
  }, [fetchSessions]);

  const revokeSession = async (id: string) => {
    setRevoking(id);
    try {
      const res = await fetchWithAuth(`/sessions/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== id));
      } else {
        Alert.alert('Error', 'Failed to sign out device.');
      }
    } catch {
      Alert.alert('Error', 'Network request failed.');
    } finally {
      setRevoking(null);
    }
  };

  const revokeAllOthers = () => {
    Alert.alert('Sign out all other devices?', 'You will stay signed in on this device.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out All',
        style: 'destructive',
        onPress: async () => {
          setRevokingAll(true);
          try {
            const res = await fetchWithAuth('/sessions/all', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ revokeAll: true }),
            });
            if (res.ok) await fetchSessions();
            else Alert.alert('Error', 'Failed to sign out other devices.');
          } finally {
            setRevokingAll(false);
          }
        },
      },
    ]);
  };

  const renderIcon = (s: SessionEntry, color: string) => {
    if (s.platform === 'Mobile App' || s.deviceType === 'mobile') {
      return <Smartphone size={18} color={color} />;
    }
    if (s.platform === 'Desktop App') return <Laptop size={18} color={color} />;
    if (s.deviceType === 'tablet') return <Tablet size={18} color={color} />;
    if (s.deviceType === 'desktop') return <Monitor size={18} color={color} />;
    return <Globe size={18} color={color} />;
  };

  const otherSessions = sessions.filter((s) => !s.isCurrent);
  const currentSession = sessions.find((s) => s.isCurrent);

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {/* Header */}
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
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Devices &amp; Sessions</Text>
          <Text style={styles.headerMeta}>
            {sessions.length} of {maxDevices} active
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => void fetchSessions()}
          disabled={loading}
          style={styles.refreshBtn}
        >
          <RefreshCw size={16} color={C.subtext} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {loading && !sessions.length ? (
          <ActivityIndicator color={C.amber} style={{ marginTop: 40 }} />
        ) : (
          <>
            {currentSession ? (
              <View style={styles.section}>
                <Text style={styles.sectionEyebrow}>THIS DEVICE</Text>
                <View style={styles.card}>
                  <View style={styles.deviceRow}>
                    <View style={[styles.iconBox, { backgroundColor: C.sageBg }]}>
                      {renderIcon(currentSession, C.sage)}
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.titleRow}>
                        <Text style={styles.deviceTitle} numberOfLines={1}>
                          {getCleanDeviceTitle(currentSession)}
                        </Text>
                        <View style={styles.activePill}>
                          <Text style={styles.activePillText}>Active</Text>
                        </View>
                      </View>
                      <Text style={styles.deviceSub} numberOfLines={1}>
                        {currentSession.subtitle || currentSession.os}
                        {currentSession.networkLabel ? ` · ${currentSession.networkLabel}` : ''}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            ) : null}

            {otherSessions.length > 0 ? (
              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionEyebrow}>
                    OTHER DEVICES ({otherSessions.length})
                  </Text>
                  {otherSessions.length > 1 ? (
                    <TouchableOpacity onPress={revokeAllOthers} disabled={revokingAll}>
                      <Text style={styles.signOutAllText}>
                        {revokingAll ? 'Signing out...' : 'Sign out all'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.groupedCard}>
                  {otherSessions.map((s, idx) => (
                    <View
                      key={s.id}
                      style={[
                        styles.groupedRow,
                        idx < otherSessions.length - 1 && styles.groupedRowBorder,
                      ]}
                    >
                      <View style={[styles.iconBox, { backgroundColor: '#1E1F25' }]}>
                        {renderIcon(s, C.subtext)}
                      </View>
                      <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.deviceTitle} numberOfLines={1}>
                          {getCleanDeviceTitle(s)}
                        </Text>
                        <Text style={styles.deviceSub} numberOfLines={1}>
                          {s.subtitle || s.os} · {formatRelativeTime(s.lastActive)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => void revokeSession(s.id)}
                        disabled={revoking === s.id}
                        style={styles.logoutBtn}
                      >
                        {revoking === s.id ? (
                          <ActivityIndicator size="small" color={C.error} />
                        ) : (
                          <>
                            <LogOut size={13} color={C.error} />
                            <Text style={styles.logoutText}>Sign out</Text>
                          </>
                        )}
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              </View>
            ) : !loading ? (
              <View style={styles.emptyCard}>
                <Shield size={24} color={C.sage} />
                <Text style={styles.emptyTitle}>Only this device</Text>
                <Text style={styles.emptySub}>
                  No other active sessions. Signing out a device revokes its access immediately.
                </Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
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
  headerTitle: { color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  headerMeta: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT, marginTop: 1 },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 110 },
  section: { marginBottom: 22 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  signOutAllText: { color: C.amber, fontSize: 12, fontWeight: '600' },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 15,
  },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  groupedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
  },
  groupedRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  deviceRow: { flexDirection: 'row', alignItems: 'center' },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  deviceTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  deviceSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  activePill: {
    backgroundColor: C.sageBg,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  activePillText: { color: C.sage, fontSize: 10.5, fontFamily: MONO_FONT, fontWeight: '700' },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: 'rgba(224,90,90,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(224,90,90,0.28)',
  },
  logoutText: { color: C.error, fontSize: 11.5, fontWeight: '600' },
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
    marginTop: 6,
    lineHeight: 18,
  },
});
