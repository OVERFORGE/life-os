import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  Brain,
  ChevronRight,
  Clock,
  Compass,
  Dumbbell,
  HeartPulse,
  ListChecks,
  Plug,
  Search,
  Sparkles,
  Target,
  Utensils,
} from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { GlobalHeader } from '../../components/navigation/GlobalHeader';
import { ScreenContainer } from '../../components/ui/ScreenContainer';

interface CapabilityItem {
  id: string;
  title: string;
  subtitle: string;
  route: string;
  icon: React.ReactNode;
}

interface CapabilityGroup {
  heading: string;
  items: CapabilityItem[];
}

export default function ExploreScreen() {
  const router = useRouter();
  const [query, setQuery] = useState('');

  const groups: CapabilityGroup[] = useMemo(
    () => [
      {
        heading: 'Knowledge & Memory',
        items: [
          {
            id: 'memory-space',
            title: 'Memory Space',
            subtitle: 'Personal knowledge graph, people, projects & timeline',
            route: '/(stack)/memory',
            icon: <Brain size={18} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'memory-search',
            title: 'Search Memories',
            subtitle: 'Query remembered facts, events & relationships',
            route: '/(stack)/memory/search',
            icon: <Search size={18} color={darkTheme.colors.brand.lighter} />,
          },
        ],
      },
      {
        heading: 'Health & Wellbeing',
        items: [
          {
            id: 'vitals',
            title: 'Vitals',
            subtitle: 'Sleep, energy, weight & recovery overview',
            route: '/(dashboard)/health',
            icon: <HeartPulse size={18} color={darkTheme.colors.brand.lighter} />,
          },
          {
            id: 'daily-log',
            title: 'Daily Check-in Log',
            subtitle: 'Record sleep hours, mood, strain & custom signals',
            route: '/(dashboard)/tools/daily-log',
            icon: <Activity size={18} color={palette.status.success} />,
          },
          {
            id: 'gym',
            title: 'Gym Protocol',
            subtitle: 'Routines, equipment profiles, live sessions & progression',
            route: '/(dashboard)/gym',
            icon: <Dumbbell size={18} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'nutrition',
            title: 'Nutrition Hub',
            subtitle: 'Macro targets, AI meal scanner & food library',
            route: '/(dashboard)/nutrition',
            icon: <Utensils size={18} color={darkTheme.colors.brand.lighter} />,
          },
        ],
      },
      {
        heading: 'Long-Term Direction',
        items: [
          {
            id: 'goals',
            title: 'Goals & Pressure',
            subtitle: 'Horizons, tracked signals & execution pressure',
            route: '/(dashboard)/tools/goals',
            icon: <Target size={18} color={darkTheme.colors.brand.primary} />,
          },
          {
            id: 'tasks',
            title: 'Tasks & Commitments',
            subtitle: 'One-time actions, recurring schedules & due items',
            route: '/(dashboard)/tools/tasks',
            icon: <ListChecks size={18} color={darkTheme.colors.brand.lighter} />,
          },
          {
            id: 'trajectory',
            title: 'Trajectory & Phases',
            subtitle: 'Compound phase forecasts & historical shifts',
            route: '/(dashboard)/trajectory',
            icon: <Compass size={18} color={palette.status.success} />,
          },
          {
            id: 'eras',
            title: 'Life Eras',
            subtitle: 'Longitudinal chapters and inferred narratives',
            route: '/(dashboard)/era',
            icon: <Sparkles size={18} color={darkTheme.colors.brand.lighter} />,
          },
        ],
      },
      {
        heading: 'History & Connected Ecosystem',
        items: [
          {
            id: 'history',
            title: 'Log History',
            subtitle: 'Past daily entries, workouts & reflections',
            route: '/(dashboard)/tools/history',
            icon: <Clock size={18} color={darkTheme.colors.text.secondary} />,
          },
          {
            id: 'connections',
            title: 'Connected Apps',
            subtitle: 'Google Calendar, Fit, Gmail, Drive, Spotify & integrations',
            route: '/(stack)/settings/connections',
            icon: <Plug size={18} color={darkTheme.colors.brand.primary} />,
          },
        ],
      },
    ],
    []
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
      <GlobalHeader title="Explore" />

      <View style={styles.searchBar}>
        <Search size={16} color={darkTheme.colors.text.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search capabilities, tools & spaces"
          placeholderTextColor={darkTheme.colors.text.muted}
          style={styles.searchInput}
        />
      </View>

      {filteredGroups.map((group) => (
        <View key={group.heading} style={styles.group}>
          <Text style={styles.groupHeading}>{group.heading}</Text>
          <View style={styles.cardGroup}>
            {group.items.map((item, idx) => (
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
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </View>
                <ChevronRight size={16} color={darkTheme.colors.text.muted} />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ))}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 20,
    marginTop: 4,
  },
  searchInput: {
    flex: 1,
    color: darkTheme.colors.text.primary,
    fontSize: 14,
  },
  group: {
    marginBottom: 22,
  },
  groupHeading: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 10,
    marginLeft: 4,
  },
  cardGroup: {
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[600],
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: darkTheme.colors.background.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 15,
    fontWeight: '600',
  },
  rowSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
});
