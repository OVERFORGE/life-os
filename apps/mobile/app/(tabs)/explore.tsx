import React, { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlarmClock,
  CheckCircle2,
  ChevronRight,
  Compass,
  Dumbbell,
  HeartPulse,
  Network,
  Pin,
  Search,
  Target,
  Users,
  Utensils,
} from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { GlobalHeader } from '../../components/navigation/GlobalHeader';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { useFocusQuery } from '../../utils/useFocusQuery';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { apiClient } from '../../utils/apiClient';

interface CapabilityItem {
  id: string;
  shortcutId?: string;
  title: string;
  subtitle: string;
  hasAmberDot?: boolean;
  route: string;
  icon: React.ReactNode;
}

interface CapabilityGroup {
  heading: string;
  items: CapabilityItem[];
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const DEFAULT_ECOSYSTEM = ['Google Calendar', 'Google Fit', 'Gmail', 'Spotify'];

export default function ExploreScreen() {
  const router = useRouter();
  const [query, setQuery] = useState('');

  const userQuery = useFocusQuery<{ preferences?: { mobileShortcuts?: string[] } }>({
    queryKey: QUERY_KEYS.userProfile(),
    queryFn: () => apiClient.get<any>('/user').catch(() => ({})),
    staleTime: STALE_TIMES.userProfile,
  });

  const memoryQuery = useFocusQuery<{
    data?: {
      topPeople?: any[];
      topProjects?: any[];
      reviewCount?: number;
    };
    topPeople?: any[];
    topProjects?: any[];
    reviewCount?: number;
  }>({
    queryKey: QUERY_KEYS.memory('overview'),
    queryFn: () => apiClient.get<any>('/memory/overview').catch(() => ({})),
    staleTime: STALE_TIMES.memory,
  });

  const systemInsightQuery = useFocusQuery<{ insight?: { era?: { title?: string } }; era?: { title?: string } }>({
    queryKey: QUERY_KEYS.insights('system'),
    queryFn: () => apiClient.get<any>('/insights/system').catch(() => ({})),
    staleTime: STALE_TIMES.insights,
  });

  const integrationsQuery = useFocusQuery<{ connected?: any[] }>({
    queryKey: QUERY_KEYS.connections(),
    queryFn: async () => {
      const res = await apiClient
        .get<{ data?: { connected?: any[] }; connected?: any[] }>('/connections')
        .catch(() => ({ connected: [] }));
      return (res as { data?: { connected?: any[] }; connected?: any[] })?.data ?? res;
    },
    staleTime: STALE_TIMES.insights,
  });

  const memData = memoryQuery.data?.data ?? memoryQuery.data ?? {};
  const peopleCount = Array.isArray(memData.topPeople) ? memData.topPeople.length : 0;
  const projectsCount = Array.isArray(memData.topProjects) ? memData.topProjects.length : 0;
  const reviewCount = Number(memData.reviewCount ?? 0);
  const eraTitle =
    systemInsightQuery.data?.insight?.era?.title ||
    systemInsightQuery.data?.era?.title ||
    'Growth Era';

  const pinnedIds = useMemo(
    () => new Set(userQuery.data?.preferences?.mobileShortcuts || []),
    [userQuery.data]
  );

  const ecosystemLabels = useMemo(() => {
    const connected = integrationsQuery.data?.connected;
    if (Array.isArray(connected) && connected.length > 0) {
      return connected
        .map((c: any) => String(c.displayName || c.providerId || '').trim())
        .filter(Boolean);
    }
    return [];
  }, [integrationsQuery.data]);

  const groups: CapabilityGroup[] = useMemo(
    () => [
      {
        heading: 'Health & Wellbeing',
        items: [
          {
            id: 'vitals',
            shortcutId: 'sleep',
            title: 'Vitals',
            subtitle: 'Sleep, energy, activity & hydration',
            route: '/(dashboard)/health',
            icon: <HeartPulse size={17} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'gym',
            shortcutId: 'gym',
            title: 'Gym Protocol',
            subtitle: 'Routines, live sessions & progression',
            route: '/(dashboard)/gym',
            icon: <Dumbbell size={17} color="#C5C2BA" />,
          },
          {
            id: 'nutrition',
            shortcutId: 'nutrition',
            title: 'Nutrition Hub',
            subtitle: 'Macros, AI meal scan & templates',
            route: '/(dashboard)/nutrition',
            icon: <Utensils size={17} color={darkTheme.colors.status.success} />,
          },
          {
            id: 'alarms',
            title: 'Alarms & Wake',
            subtitle: 'Smart alarms, naps & wake check-in',
            route: '/(dashboard)/alarms',
            icon: <AlarmClock size={17} color={darkTheme.colors.brand.primary} />,
          },
        ],
      },
      {
        heading: 'Knowledge & Memory',
        items: [
          {
            id: 'memory-space',
            shortcutId: 'memory',
            title: 'Memory Space',
            subtitle: 'Connection map, timeline & recall',
            route: '/(stack)/memory',
            icon: <Network size={17} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'people-projects',
            title: 'People & Projects',
            subtitle:
              peopleCount > 0 || projectsCount > 0
                ? `${peopleCount} people · ${projectsCount} projects`
                : 'Entity dossiers & links',
            route: '/(stack)/memory',
            icon: <Users size={17} color="#C5C2BA" />,
          },
          {
            id: 'memory-review',
            title: 'Memory Review',
            subtitle:
              reviewCount > 0
                ? `${reviewCount} ${reviewCount === 1 ? 'item' : 'items'} to verify`
                : 'All caught up',
            hasAmberDot: reviewCount > 0,
            route: '/(stack)/memory?tab=review',
            icon: <CheckCircle2 size={17} color={darkTheme.colors.brand.primary} />,
          },
        ],
      },
      {
        heading: 'Long-Term Direction',
        items: [
          {
            id: 'trajectory',
            shortcutId: 'trajectory',
            title: 'Trajectory & Goals',
            subtitle: 'Horizons, milestones & habits',
            route: '/(dashboard)/trajectory',
            icon: <Target size={17} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'eras',
            title: 'Life Eras & Phases',
            subtitle: `${eraTitle} · longitudinal history`,
            route: '/(dashboard)/era',
            icon: <Compass size={17} color="#C5C2BA" />,
          },
        ],
      },
    ],
    [peopleCount, projectsCount, reviewCount, eraTitle]
  );

  const normalizedQuery = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (i) =>
            i.title.toLowerCase().includes(normalizedQuery) ||
            i.subtitle.toLowerCase().includes(normalizedQuery)
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [groups, normalizedQuery]);

  return (
    <ScreenContainer scrollable hasBottomDock>
      <GlobalHeader title="Explore" flushHorizontal />

      <View style={styles.searchBar}>
        <Search size={15} color="#85827A" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search capabilities, people, routines..."
          placeholderTextColor="#66635B"
          style={styles.searchInput}
        />
      </View>

      {filteredGroups.map((group) => (
        <View key={group.heading} style={styles.group}>
          <Text style={styles.groupHeading}>{group.heading}</Text>
          <View style={styles.cardGroup}>
            {group.items.map((item, idx) => {
              const isPinned = Boolean(item.shortcutId && pinnedIds.has(item.shortcutId));
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => router.push(item.route as any)}
                  activeOpacity={0.78}
                  style={[
                    styles.row,
                    idx < group.items.length - 1 && styles.rowBorder,
                  ]}
                >
                  <View style={styles.iconWrap}>{item.icon}</View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>{item.title}</Text>
                    <View style={styles.subRow}>
                      {item.hasAmberDot ? <View style={styles.amberDot} /> : null}
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {item.subtitle}
                      </Text>
                    </View>
                  </View>
                  {isPinned ? <Pin size={13} color="#66635B" style={{ marginRight: 2 }} /> : null}
                  <ChevronRight size={15} color="#66635B" />
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ))}

      {/* Connected Ecosystem */}
      <View style={styles.ecoHeader}>
        <Text style={styles.groupHeading}>CONNECTED ECOSYSTEM</Text>
        <TouchableOpacity
          onPress={() => router.push('/(stack)/settings/connections' as any)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.manageLink}>Manage →</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.ecoRow}
        style={styles.ecoScroll}
      >
        {ecosystemLabels.map((label) => (
          <TouchableOpacity
            key={label}
            onPress={() => router.push('/(stack)/settings/connections' as any)}
            activeOpacity={0.8}
            style={styles.ecoPill}
          >
            <Text style={styles.ecoPillText}>{label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 20,
    marginTop: 2,
  },
  searchInput: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 13.5,
  },
  group: {
    marginBottom: 20,
  },
  groupHeading: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 8,
    marginLeft: 2,
  },
  cardGroup: {
    backgroundColor: '#17171A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#23242A',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#202024',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    color: '#F7F5F0',
    fontSize: 14.5,
    fontWeight: '600',
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  amberDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  rowSub: {
    color: '#85827A',
    fontSize: 12,
    flex: 1,
  },
  ecoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  manageLink: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  ecoScroll: {
    marginBottom: 16,
  },
  ecoRow: {
    flexDirection: 'row',
    gap: 8,
  },
  ecoPill: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  ecoPillText: {
    color: '#E6E3DC',
    fontSize: 12.5,
    fontWeight: '500',
  },
});
