import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowLeft, Search } from 'lucide-react-native';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';

export default function MemorySearchScreen() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [domain, setDomain] = useState<string>('');

  const searchQuery = useFocusQuery<{ data?: { memories?: any[] }; memories?: any[] }>({
    queryKey: QUERY_KEYS.memory(`search:${submitted}:${domain}`),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (submitted) qs.set('search', submitted);
      if (domain) qs.set('domain', domain);
      return apiClient.get(`/memory?${qs.toString()}`);
    },
    staleTime: STALE_TIMES.memory,
  });

  const results = searchQuery.data?.data?.memories ?? searchQuery.data?.memories ?? [];

  return (
    <ScreenContainer scrollable>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <ArrowLeft size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <Text style={styles.title}>Search Memories</Text>
      </View>

      <View style={styles.searchBar}>
        <Search size={16} color={darkTheme.colors.text.muted} />
        <TextInput
          style={styles.input}
          placeholder="Search facts, people, decisions..."
          placeholderTextColor={darkTheme.colors.text.muted}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => setSubmitted(query.trim())}
          returnKeyType="search"
        />
        <TouchableOpacity onPress={() => setSubmitted(query.trim())} style={styles.goBtn}>
          <Text style={styles.goText}>Go</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.filterRow}>
        {(['', 'general', 'productivity', 'health', 'wellness', 'identity'] as const).map((d) => {
          const active = domain === d;
          return (
            <TouchableOpacity
              key={d || 'all'}
              onPress={() => setDomain(d)}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {d || 'all'}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {searchQuery.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
        </View>
      ) : results.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No matching memories</Text>
          <Text style={styles.emptySub}>Try broader terms or another domain filter.</Text>
        </View>
      ) : (
        <View style={styles.stack}>
          {results.map((item: any) => (
            <TouchableOpacity
              key={item.memoryId}
              onPress={() => router.push(`/(stack)/memory/${item.memoryId}` as any)}
              style={styles.card}
            >
              <Text style={styles.domainBadge}>{item.domain || 'general'}</Text>
              <Text style={styles.content}>{item.summary || item.content}</Text>
              {item.explanation ? (
                <Text style={styles.explanation}>{item.explanation}</Text>
              ) : null}
            </TouchableOpacity>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: darkTheme.colors.text.primary, fontSize: 18, fontWeight: '800' },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 10,
  },
  input: { flex: 1, color: darkTheme.colors.text.primary, paddingVertical: 11, fontSize: 14 },
  goBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  goText: { color: palette.neutral[950], fontWeight: '800', fontSize: 12 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  chipActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  chipText: { color: darkTheme.colors.text.muted, fontSize: 11, textTransform: 'capitalize' },
  chipTextActive: { color: darkTheme.colors.brand.primary, fontWeight: '700' },
  center: { paddingVertical: 40, alignItems: 'center' },
  empty: { padding: 24, alignItems: 'center' },
  emptyTitle: { color: darkTheme.colors.text.primary, fontSize: 15, fontWeight: '700' },
  emptySub: { color: darkTheme.colors.text.muted, fontSize: 12, marginTop: 4 },
  stack: { gap: 10, paddingBottom: 40 },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
  },
  domainBadge: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  content: { color: darkTheme.colors.text.primary, fontSize: 14, lineHeight: 20 },
  explanation: { color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 6 },
});
