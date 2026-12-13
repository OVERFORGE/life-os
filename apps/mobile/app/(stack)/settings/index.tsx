import React from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  ArrowLeft,
  Bell,
  ChevronRight,
  Laptop,
  LogOut,
  MapPin,
  Mic,
  Plug,
  Sliders,
  Sparkles,
} from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { computeUserInitials } from '../../../components/navigation/GlobalHeader';
import { useFocusQuery } from '../../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { apiClient } from '../../../utils/apiClient';
import { performFullSignOut } from '../../../utils/secureSession';

interface UserProfileResponse {
  name?: string;
  email?: string;
  preferences?: {
    windingDownTime?: string;
    windDownTime?: string;
    checkinCadenceHours?: number;
    checkinIntervalHours?: number;
    phoneticName?: string;
    savedLocations?: Array<unknown>;
  };
}

interface StudioRowProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onPress: () => void;
  showDivider?: boolean;
}

function StudioRow({ title, subtitle, icon, onPress, showDivider = false }: StudioRowProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.78}
      style={[styles.row, showDivider && styles.rowDivider]}
    >
      <View style={styles.rowIconWrap}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <ChevronRight size={16} color={darkTheme.colors.text.muted} />
    </TouchableOpacity>
  );
}

export default function SettingsStudioScreen() {
  const router = useRouter();

  const { data: user } = useFocusQuery<UserProfileResponse>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<UserProfileResponse>('/user'),
    staleTime: STALE_TIMES.userProfile,
  });

  const displayName = String(user?.name || '').trim() || 'Account';
  const displayEmail = String(user?.email || '').trim() || 'Manage profile & preferences';
  const initials = computeUserInitials(user?.name, user?.email);
  const windDown = user?.preferences?.windingDownTime || user?.preferences?.windDownTime || '23:00';
  const cadence = user?.preferences?.checkinCadenceHours ?? user?.preferences?.checkinIntervalHours ?? 3;
  const locationCount = Array.isArray(user?.preferences?.savedLocations)
    ? user!.preferences!.savedLocations!.length
    : 0;

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Clear local caches and sign out of LifeOS on this device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await performFullSignOut();
          router.replace('/login');
        },
      },
    ]);
  };

  return (
    <ScreenContainer scrollable>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={18} color={darkTheme.colors.text.primary} />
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
          <Text style={styles.profileInitials}>{initials}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.profileName}>{displayName}</Text>
          <Text style={styles.profileEmail} numberOfLines={1}>
            {displayEmail}
          </Text>
          <Text style={styles.profileHint}>Profile & Biometrics</Text>
        </View>
        <ChevronRight size={18} color={darkTheme.colors.text.muted} />
      </TouchableOpacity>

      {/* Group 1: Personal & Daily Rhythm */}
      <Text style={styles.sectionLabel}>Personal & Daily Rhythm</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Personalization & Rhythm"
          subtitle={`Wind-down ${windDown} · Check-ins every ${cadence}h`}
          icon={<Sparkles size={17} color={darkTheme.colors.brand.lighter} />}
          onPress={() => router.push('/(stack)/settings/aven-voice' as any)}
          showDivider
        />
        <StudioRow
          title="Locations & Geofences"
          subtitle={locationCount > 0 ? `${locationCount} saved zones` : 'Voice zones & GPS radius'}
          icon={<MapPin size={17} color={darkTheme.colors.brand.primary} />}
          onPress={() => router.push('/(stack)/settings/locations' as any)}
          showDivider
        />
        <StudioRow
          title="Signals & Categories"
          subtitle="Custom telemetry tracking schemas"
          icon={<Activity size={17} color={palette.status.success} />}
          onPress={() => router.push('/(stack)/settings/signals' as any)}
          showDivider
        />
        <StudioRow
          title="Intelligence Weights"
          subtitle="Tune system forecasting & goal pressure"
          icon={<Sliders size={17} color={darkTheme.colors.text.secondary} />}
          onPress={() => router.push('/(stack)/settings/weights' as any)}
        />
      </View>

      {/* Group 2: Aven, Voice & Ambient */}
      <Text style={styles.sectionLabel}>Aven, Voice & Ambient</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Aven & Voice Identity"
          subtitle="Pronunciation, cadence & cloud transcription consent"
          icon={<Mic size={17} color={darkTheme.colors.brand.primary} />}
          onPress={() => router.push('/(stack)/settings/aven-voice' as any)}
          showDivider
        />
        <StudioRow
          title="Notifications & Ambient"
          subtitle="Live execution chronometer, widgets & wake word"
          icon={<Bell size={17} color={darkTheme.colors.brand.lighter} />}
          onPress={() => router.push('/(stack)/settings/ambient' as any)}
        />
      </View>

      {/* Group 3: Connected Services */}
      <Text style={styles.sectionLabel}>Connected Services</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Connected Apps"
          subtitle="Google Workspace, Fit, Spotify & external connectors"
          icon={<Plug size={17} color={darkTheme.colors.brand.primary} />}
          onPress={() => router.push('/(stack)/settings/connections' as any)}
        />
      </View>

      {/* Group 4: Privacy, Security & Account */}
      <Text style={styles.sectionLabel}>Account & Security</Text>
      <View style={styles.groupCard}>
        <StudioRow
          title="Devices & Sessions"
          subtitle="Active sessions & remote revocation"
          icon={<Laptop size={17} color={darkTheme.colors.text.secondary} />}
          onPress={() => router.push('/(stack)/settings/devices' as any)}
          showDivider
        />
        <StudioRow
          title="Sign Out & Clear Cache"
          subtitle="Revoke device token & wipe cached offline state"
          icon={<LogOut size={17} color={darkTheme.colors.status.error} />}
          onPress={handleSignOut}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    marginBottom: 8,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
  },
  headerTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 22,
    fontWeight: '700',
  },
  profileCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 24,
  },
  profileAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: darkTheme.colors.background.elevated,
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileInitials: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 16,
    fontWeight: '700',
  },
  profileName: {
    color: darkTheme.colors.text.primary,
    fontSize: 16,
    fontWeight: '700',
  },
  profileEmail: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
  profileHint: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  sectionLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 8,
    marginLeft: 4,
  },
  groupCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    overflow: 'hidden',
    marginBottom: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[600],
  },
  rowIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: darkTheme.colors.background.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  rowSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
});
