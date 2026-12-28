import React, { useState } from 'react';
import { Alert, Image, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { useConfirm } from '../../../components/ui/ConfirmSheet';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { computeUserInitials } from '../../../components/navigation/GlobalHeader';
import { useFocusQuery } from '../../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { apiClient } from '../../../utils/apiClient';
import { getDeviceTimezone } from '../../../utils/timezone';
import { resolveKokoroVoice } from '../../../services/localVoice/voiceModelRegistry';
import { performFullSignOut } from '../../../utils/secureSession';

interface UserProfileResponse {
  name?: string;
  email?: string;
  avatar?: string | null;
  hasPassword?: boolean;
  preferences?: {
    windingDownTime?: string;
    windDownTime?: string;
    checkinCadenceHours?: number;
    checkinIntervalHours?: number;
    localVoice?: string;
    preferLocalVoice?: boolean;
    voicePreference?: string;
    savedLocations?: Array<unknown>;
  };
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

interface StudioRowProps {
  title: string;
  valueText?: string;
  onPress: () => void;
  showDivider?: boolean;
}

function StudioRow({ title, valueText, onPress, showDivider = false }: StudioRowProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.76}
      style={[styles.row, showDivider && styles.rowDivider]}
    >
      <Text style={styles.rowTitle} numberOfLines={2}>
        {title}
      </Text>
      <View style={styles.rowRight}>
        {valueText ? (
          <Text style={styles.rowValue} numberOfLines={1}>
            {valueText}
          </Text>
        ) : null}
        <ChevronRight size={15} color="#66635B" />
      </View>
    </TouchableOpacity>
  );
}

export default function SettingsStudioScreen() {
  const { confirm } = useConfirm();
  const router = useRouter();
  const qc = useQueryClient();
  const [avatarFailed, setAvatarFailed] = useState(false);

  const { data: user } = useFocusQuery<UserProfileResponse>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<UserProfileResponse>('/user'),
    staleTime: STALE_TIMES.userProfile,
  });

  const { data: integrationsData } = useFocusQuery<{ connected?: any[] }>({
    queryKey: QUERY_KEYS.connections(),
    queryFn: async () => {
      const res = await apiClient
        .get<{ data?: { connected?: any[] }; connected?: any[] }>('/connections')
        .catch(() => ({ connected: [] }));
      return (res as { data?: { connected?: any[] }; connected?: any[] })?.data ?? res;
    },
    staleTime: STALE_TIMES.insights,
  });

  const { data: signalsData } = useFocusQuery<{ signals?: any[] }>({
    queryKey: QUERY_KEYS.insights('settings-signals'),
    queryFn: () => apiClient.get<{ signals?: any[] }>('/signals').catch(() => ({ signals: [] })),
    staleTime: STALE_TIMES.insights,
  });

  const { data: memoryOverview } = useFocusQuery<{ data?: { stats?: { activeCount?: number } }; stats?: { activeCount?: number } }>({
    queryKey: QUERY_KEYS.memory('overview'),
    queryFn: () => apiClient.get<any>('/memory/overview').catch(() => ({})),
    staleTime: STALE_TIMES.memory,
  });

  const { data: sessionsData } = useFocusQuery<{ sessions?: any[] }>({
    queryKey: QUERY_KEYS.devices(),
    queryFn: () =>
      apiClient.get<{ sessions?: any[] }>('/sessions').catch(() => ({ sessions: [] })),
    staleTime: STALE_TIMES.surfaceState,
  });

  const displayName = String(user?.name || '').trim() || 'Account';
  const displayEmail = String(user?.email || '').trim() || 'Manage profile & preferences';
  const initials = computeUserInitials(user?.name, user?.email);
  const avatarUrl = user?.avatar;
  const showAvatar =
    !avatarFailed &&
    typeof avatarUrl === 'string' &&
    (avatarUrl.startsWith('https://') || avatarUrl.startsWith('http://'));

  const windDown = user?.preferences?.windingDownTime || user?.preferences?.windDownTime || '23:00';
  const cadence = user?.preferences?.checkinCadenceHours ?? user?.preferences?.checkinIntervalHours ?? 2;
  const locationCount = Array.isArray(user?.preferences?.savedLocations)
    ? user!.preferences!.savedLocations!.length
    : 0;
  const tz = getDeviceTimezone();
  const rawVoice = user?.preferences?.localVoice || user?.preferences?.voicePreference;
  const voiceName = rawVoice ? resolveKokoroVoice(rawVoice).name : 'George';
  const preferLocalLabel = user?.preferences?.preferLocalVoice === false ? 'Cloud preferred' : 'Local preferred';

  const connectedList = Array.isArray(integrationsData?.connected)
    ? integrationsData!.connected!
    : [];
  const connectedSummary =
    connectedList.length > 0
      ? connectedList
          .slice(0, 3)
          .map((c: any) => String(c.displayName || c.providerId || '').split(' ')[0])
          .filter(Boolean)
          .join(' · ')
      : 'Manage apps';

  const signalCount = Array.isArray(signalsData?.signals) ? signalsData!.signals!.length : 0;
  const memoryCount =
    memoryOverview?.data?.stats?.activeCount ?? memoryOverview?.stats?.activeCount ?? 0;
  const sessionCount = Array.isArray(sessionsData?.sessions) ? sessionsData!.sessions!.length : 1;

  const handleClearCache = async () => {
    const ok = await confirm({
      title: 'Clear offline cache?',
      description: 'Refresh cached dashboard, timeline, and memory data.',
      confirmLabel: 'Clear',
      tone: 'amber',
    });
    if (!ok) return;
    void import('../../../utils/queryClient').then(({ clearQueryCacheOnSignOut }) =>
      clearQueryCacheOnSignOut()
    );
  };

  const handleSignOut = async () => {
    const ok = await confirm({
      title: 'Sign out?',
      description: 'Clear local caches and sign out of LifeOS on this device.',
      confirmLabel: 'Sign out',
      tone: 'danger',
    });
    if (!ok) return;
    await performFullSignOut();
    router.replace('/login');
  };

  return (
    <ScreenContainer scrollable>
      {/* Minimal Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color="#F7F5F0" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Settings</Text>
      </View>

      {/* Account Overview Card */}
      <TouchableOpacity
        onPress={() => router.push('/(stack)/settings/profile' as any)}
        activeOpacity={0.82}
        style={styles.profileCard}
      >
        <View style={styles.profileAvatar}>
          {showAvatar ? (
            <Image
              source={{ uri: avatarUrl! }}
              style={styles.profileAvatarImg}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <Text style={styles.profileInitials}>{initials}</Text>
          )}
        </View>
        <View style={{ flex: 1, marginRight: 8 }}>
          <Text style={styles.profileName} numberOfLines={1}>
            {displayName}
          </Text>
          <Text style={styles.profileEmail} numberOfLines={1}>
            {displayEmail}
          </Text>
        </View>
        <Text style={styles.profileLink}>Profile & Biometrics →</Text>
      </TouchableOpacity>

      {/* Group 1: Personal & Daily Rhythm */}
      <Text style={styles.sectionLabel}>PERSONAL & DAILY RHYTHM</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Personalization & Rhythm"
          valueText={`Wind-down ${windDown} · ${cadence}h`}
          onPress={() => router.push('/(stack)/settings/aven-voice' as any)}
          showDivider
        />
        <StudioRow
          title="Locations & Timezone"
          valueText={`${tz} · ${locationCount} ${locationCount === 1 ? 'zone' : 'zones'}`}
          onPress={() => router.push('/(stack)/settings/locations' as any)}
          showDivider
        />
        <StudioRow
          title="Signals & Categories"
          valueText={signalCount > 0 ? `${signalCount} custom signals` : 'Custom signals'}
          onPress={() => router.push('/(stack)/settings/signals' as any)}
          showDivider
        />
        <StudioRow
          title="Intelligence Weights"
          valueText="Forecasting"
          onPress={() => router.push('/(stack)/settings/weights' as any)}
        />
      </View>

      {/* Group 2: Aven, Voice & Ambient */}
      <Text style={styles.sectionLabel}>AVEN, VOICE & AMBIENT</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Aven & Voice"
          valueText={`${voiceName} · ${preferLocalLabel}`}
          onPress={() => router.push('/(stack)/settings/aven-voice' as any)}
          showDivider
        />
        <StudioRow
          title="Notifications & Ambient"
          valueText="Widgets · Wake Word"
          onPress={() => router.push('/(stack)/settings/ambient' as any)}
        />
      </View>

      {/* Group 3: Connected Services */}
      <Text style={styles.sectionLabel}>CONNECTED SERVICES</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Connected Apps"
          valueText={connectedSummary}
          onPress={() => router.push('/(stack)/settings/connections' as any)}
        />
      </View>

      {/* Group 4: Privacy, Security & Data */}
      <Text style={styles.sectionLabel}>PRIVACY, SECURITY & DATA</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Password & Security"
          valueText={user?.hasPassword ? 'Password set' : 'Set password'}
          onPress={() => router.push('/(stack)/settings/profile' as any)}
          showDivider
        />
        <StudioRow
          title="Memory Privacy & Export"
          valueText={memoryCount > 0 ? `${memoryCount} memories` : 'Manage'}
          onPress={() => router.push('/(stack)/memory' as any)}
          showDivider
        />
        <StudioRow
          title="Devices & Sessions"
          valueText={`${sessionCount} active`}
          onPress={() => router.push('/(stack)/settings/devices' as any)}
          showDivider
        />
        <StudioRow
          title="Data & Offline Storage"
          valueText="Clear cache"
          onPress={handleClearCache}
        />
      </View>

      {/* Standalone Sign Out Action */}
      <TouchableOpacity
        onPress={handleSignOut}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Sign Out & Clear Cache"
        style={styles.signOutBtn}
      >
        <Text style={styles.signOutText}>Sign Out & Clear Cache</Text>
      </TouchableOpacity>

      <Text style={styles.versionFooter}>LifeOS Mobile · v1.0</Text>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    paddingBottom: 16,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    color: '#F7F5F0',
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  profileCard: {
    backgroundColor: '#17171A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#23242A',
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 22,
  },
  profileAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#202024',
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  profileAvatarImg: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  profileInitials: {
    color: darkTheme.colors.brand.primary,
    fontSize: 15,
    fontWeight: '700',
  },
  profileName: {
    color: '#F7F5F0',
    fontSize: 15.5,
    fontWeight: '600',
  },
  profileEmail: {
    color: '#85827A',
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  profileLink: {
    color: '#C5C2BA',
    fontSize: 11.5,
    fontWeight: '500',
  },
  sectionLabel: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 2,
  },
  groupCard: {
    backgroundColor: '#17171A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#23242A',
    overflow: 'hidden',
    marginBottom: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 15,
    gap: 12,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  rowTitle: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 14.5,
    fontWeight: '500',
    lineHeight: 20,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '54%',
  },
  rowValue: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  signOutBtn: {
    backgroundColor: '#17171A',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#23242A',
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  signOutText: {
    color: '#E08A7E',
    fontSize: 14,
    fontWeight: '600',
  },
  versionFooter: {
    color: '#66635B',
    fontSize: 11,
    fontFamily: MONO_FONT,
    textAlign: 'center',
    marginTop: 16,
    marginBottom: 24,
  },
});
