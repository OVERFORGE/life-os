import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import {
  ArrowLeft,
  Calendar,
  FolderGit2,
  Globe,
  HardDrive,
  Mail,
  Music,
  Plug,
  X,
} from 'lucide-react-native';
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
  amberBorder: 'rgba(217,139,43,0.34)',
  sage: '#6B8E7B',
  sageBg: 'rgba(107,142,123,0.14)',
};

interface ConnectedItem {
  providerId: string;
  displayName: string;
  category: string;
  description: string;
  iconName: string;
  status: string;
  connectedAccount: string;
  lastSuccessfulSync?: string;
  humanPermissions: string[];
}

interface AvailableItem {
  providerId: string;
  displayName: string;
  category: string;
  description: string;
  iconName: string;
  humanPermissions: string[];
  authType: string;
}

export default function ConnectionsSettingsScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [connected, setConnected] = useState<ConnectedItem[]>([]);
  const [available, setAvailable] = useState<AvailableItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<ConnectedItem | null>(null);

  const loadConnections = async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/connections');
      if (res.ok) {
        const json = await res.json();
        const data = json.data || json;
        setConnected(data.connected || []);
        setAvailable(data.available || []);
      } else {
        Alert.alert('Error', 'Failed to load connections');
      }
    } catch {
      Alert.alert('Error', 'Network request failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadConnections();
    });
  }, []);

  const handleConnect = async (providerId: string, displayName: string) => {
    setActionLoading(providerId);
    try {
      const oauthKind = providerId.startsWith('google')
        ? 'google'
        : providerId === 'spotify'
          ? 'spotify'
          : null;

      if (oauthKind) {
        const authInitRes = await fetchWithAuth(`/connections/${oauthKind}/authorize?source=mobile&mode=json`);
        if (authInitRes.ok) {
          const { authorizeUrl } = await authInitRes.json();
          if (authorizeUrl) {
            const redirectUri = Linking.createURL('oauth-complete');
            const authResult = await WebBrowser.openAuthSessionAsync(authorizeUrl, redirectUri);
            if (authResult.type === 'success' || authResult.type === 'dismiss') {
              await loadConnections();
              return;
            }
            if (authResult.type === 'cancel') return;
          }
        } else {
          const errPayload = await authInitRes.json().catch(() => ({}));
          Alert.alert('OAuth Unavailable', errPayload.error || `Could not start ${displayName} OAuth.`);
          return;
        }
      }

      const res = await fetchWithAuth(`/connections/${encodeURIComponent(providerId)}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      if (res.ok) {
        await loadConnections();
      } else {
        const errPayload = await res.json().catch(() => ({}));
        Alert.alert('Error', errPayload.error || `Could not connect ${displayName}.`);
      }
    } catch {
      Alert.alert('Error', 'Connection failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDisconnect = (providerId: string, displayName: string) => {
    Alert.alert(`Disconnect ${displayName}?`, 'Aven will stop syncing data from this service.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          setActionLoading(providerId);
          try {
            const res = await fetchWithAuth(`/connections/${encodeURIComponent(providerId)}`, {
              method: 'DELETE',
            });
            if (res.ok) {
              setSelectedItem(null);
              await loadConnections();
            } else {
              Alert.alert('Error', 'Failed to disconnect');
            }
          } catch {
            Alert.alert('Error', 'Network request failed');
          } finally {
            setActionLoading(null);
          }
        },
      },
    ]);
  };

  const renderIcon = (iconName: string, color: string) => {
    switch (iconName) {
      case 'Calendar':
        return <Calendar size={18} color={color} />;
      case 'Music':
        return <Music size={18} color={color} />;
      case 'FolderGit2':
        return <FolderGit2 size={18} color={color} />;
      case 'Mail':
        return <Mail size={18} color={color} />;
      case 'HardDrive':
        return <HardDrive size={18} color={color} />;
      case 'Globe':
        return <Globe size={18} color={color} />;
      default:
        return <Plug size={18} color={color} />;
    }
  };

  // Unified grid: connected providers sorted to the top, followed by available providers
  const unifiedItems: Array<
    ({ isConnected: true } & ConnectedItem) | ({ isConnected: false } & AvailableItem)
  > = [
    ...connected.map((c) => ({ ...c, isConnected: true as const })),
    ...available
      .filter((a) => !connected.some((c) => c.providerId === a.providerId))
      .map((a) => ({ ...a, isConnected: false as const })),
  ];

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
        <Text style={styles.headerTitle}>Connected Apps</Text>
        <Text style={styles.countBadge}>{connected.length} active</Text>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={C.amber} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.subtitle}>
            Connect services so Aven can sync your calendar, tasks, walks, and context.
          </Text>

          <View style={styles.grid}>
            {unifiedItems.map((item) => {
              const busy = actionLoading === item.providerId;
              return (
                <TouchableOpacity
                  key={item.providerId}
                  activeOpacity={0.82}
                  onPress={() => {
                    if (item.isConnected) setSelectedItem(item);
                  }}
                  style={[styles.gridCard, item.isConnected && styles.gridCardConnected]}
                >
                  <View style={styles.cardTopRow}>
                    <View
                      style={[
                        styles.iconBox,
                        { backgroundColor: item.isConnected ? C.sageBg : '#1E1F25' },
                      ]}
                    >
                      {renderIcon(item.iconName, item.isConnected ? C.sage : C.subtext)}
                    </View>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: item.isConnected ? C.sage : '#3A3B45' },
                      ]}
                    />
                  </View>

                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.displayName}
                  </Text>
                  <Text style={styles.cardStatus} numberOfLines={1}>
                    {item.isConnected
                      ? item.connectedAccount || 'Connected'
                      : 'Not connected'}
                  </Text>

                  <TouchableOpacity
                    disabled={busy}
                    onPress={() =>
                      item.isConnected
                        ? handleDisconnect(item.providerId, item.displayName)
                        : void handleConnect(item.providerId, item.displayName)
                    }
                    style={[
                      styles.actionBtn,
                      item.isConnected ? styles.disconnectBtn : styles.connectBtn,
                    ]}
                  >
                    {busy ? (
                      <ActivityIndicator
                        size="small"
                        color={item.isConnected ? C.subtext : C.amber}
                      />
                    ) : (
                      <Text
                        style={[
                          styles.actionBtnText,
                          item.isConnected ? styles.disconnectText : styles.connectText,
                        ]}
                      >
                        {item.isConnected ? 'Disconnect' : 'Connect'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* Details Modal for Connected Services */}
      <Modal visible={Boolean(selectedItem)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{selectedItem?.displayName}</Text>
              <TouchableOpacity onPress={() => setSelectedItem(null)}>
                <X size={20} color={C.muted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalAccount}>
              {selectedItem?.connectedAccount || 'Connected account'}
            </Text>
            {selectedItem?.description ? (
              <Text style={styles.modalDesc}>{selectedItem.description}</Text>
            ) : null}
            <TouchableOpacity
              onPress={() => {
                if (selectedItem) {
                  handleDisconnect(selectedItem.providerId, selectedItem.displayName);
                }
              }}
              style={styles.modalDisconnectBtn}
            >
              <Text style={styles.modalDisconnectText}>Disconnect Service</Text>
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
  headerTitle: { flex: 1, color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  countBadge: {
    color: C.sage,
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  scrollContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 110 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 18, marginBottom: 16 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  gridCard: {
    width: '48.4%',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 14,
  },
  gridCardConnected: {
    borderColor: 'rgba(107,142,123,0.38)',
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  cardTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  cardStatus: { color: C.muted, fontSize: 11.5, marginTop: 2, marginBottom: 12 },
  actionBtn: {
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  connectBtn: {
    backgroundColor: C.amberBg,
    borderColor: C.amberBorder,
  },
  disconnectBtn: {
    backgroundColor: C.bg,
    borderColor: C.border,
  },
  actionBtnText: { fontSize: 12, fontWeight: '700' },
  connectText: { color: C.amber },
  disconnectText: { color: C.subtext },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    backgroundColor: C.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: { color: C.text, fontSize: 17, fontWeight: '700' },
  modalAccount: { color: C.sage, fontSize: 12.5, fontFamily: MONO_FONT, marginBottom: 10 },
  modalDesc: { color: C.subtext, fontSize: 13, lineHeight: 19, marginBottom: 16 },
  modalDisconnectBtn: {
    height: 42,
    borderRadius: 10,
    backgroundColor: 'rgba(224,90,90,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(224,90,90,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDisconnectText: { color: '#E05A5A', fontSize: 13.5, fontWeight: '700' },
});
