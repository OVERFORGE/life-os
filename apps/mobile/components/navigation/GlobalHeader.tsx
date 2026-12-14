import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Inbox } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { apiClient } from '../../utils/apiClient';
import { getDeviceTimezone } from '../../utils/timezone';

export interface GlobalHeaderProps {
  title?: string;
  hasUnreadActivity?: boolean;
  userName?: string;
  userEmail?: string;
  userAvatar?: string | null;
  flushHorizontal?: boolean;
}

export function computeUserInitials(name?: string | null, email?: string | null): string {
  const cleanName = String(name || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = String(email || '').trim();
  if (cleanEmail) {
    return cleanEmail.slice(0, 2).toUpperCase();
  }
  return 'ME';
}

function formatHeaderDate(): string {
  try {
    const tz = getDeviceTimezone();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).formatToParts(new Date());
    const weekday = parts.find((p) => p.type === 'weekday')?.value?.toUpperCase() || '';
    const month = parts.find((p) => p.type === 'month')?.value?.toUpperCase() || '';
    const day = parts.find((p) => p.type === 'day')?.value || '';
    return `${weekday} · ${month} ${day}`.trim();
  } catch {
    return 'TODAY';
  }
}

export function GlobalHeader({
  title,
  hasUnreadActivity = false,
  userName,
  userEmail,
  userAvatar,
  flushHorizontal = false,
}: GlobalHeaderProps) {
  const router = useRouter();
  const [avatarFailed, setAvatarFailed] = useState(false);

  const { data: userData } = useFocusQuery<{ name?: string; email?: string; avatar?: string | null }>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<{ name?: string; email?: string; avatar?: string | null }>('/user'),
    staleTime: STALE_TIMES.userProfile,
    enabled: !userName && !userEmail,
  });

  const resolvedAvatar = userAvatar !== undefined ? userAvatar : userData?.avatar;
  const showAvatarImage =
    !avatarFailed &&
    typeof resolvedAvatar === 'string' &&
    (resolvedAvatar.startsWith('https://') || resolvedAvatar.startsWith('http://'));

  const initials = computeUserInitials(userName ?? userData?.name, userEmail ?? userData?.email);
  const dateBadge = formatHeaderDate();

  return (
    <View style={[styles.container, flushHorizontal && styles.containerFlush]}>
      <View style={styles.left}>
        {title ? (
          <Text style={styles.screenTitle}>{title}</Text>
        ) : (
          <Text style={styles.dateBadge}>{dateBadge}</Text>
        )}
      </View>

      <View style={styles.right}>
        <TouchableOpacity
          onPress={() => router.push('/(stack)/activity' as any)}
          accessibilityRole="button"
          accessibilityLabel="Activity inbox"
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          style={styles.inboxBtn}
          activeOpacity={0.75}
        >
          <Inbox size={19} color={darkTheme.colors.text.secondary} />
          {hasUnreadActivity ? <View style={styles.amberDot} /> : null}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/(stack)/settings' as any)}
          accessibilityRole="button"
          accessibilityLabel="Open settings"
          style={styles.avatarPill}
          activeOpacity={0.8}
        >
          {showAvatarImage ? (
            <Image
              source={{ uri: resolvedAvatar! }}
              style={styles.avatarImage}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <Text style={styles.avatarText}>{initials}</Text>
          )}
          <View style={styles.sageDot} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
    backgroundColor: darkTheme.colors.background.base,
  },
  containerFlush: {
    paddingHorizontal: 0,
  },
  left: {
    flex: 1,
  },
  dateBadge: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.8,
    color: darkTheme.colors.text.muted,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: darkTheme.colors.text.primary,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  inboxBtn: {
    position: 'relative',
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  amberDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  avatarPill: {
    position: 'relative',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '700',
    color: darkTheme.colors.text.primary,
    letterSpacing: 0.6,
  },
  avatarImage: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  sageDot: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: palette.status.success,
    borderWidth: 1.5,
    borderColor: darkTheme.colors.background.base,
  },
});
