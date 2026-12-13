import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowLeft } from 'lucide-react-native';
import { ScreenContainer } from '../../../../components/ui/ScreenContainer';
import { apiClient } from '../../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../../utils/queryClient';
import { useFocusQuery } from '../../../../utils/useFocusQuery';

export default function MemoryEntityDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const entityId = String(id || '');

  const query = useFocusQuery<any>({
    queryKey: QUERY_KEYS.memory(`entity:${entityId}`),
    queryFn: () => apiClient.get(`/memory/entities/${encodeURIComponent(entityId)}`),
    staleTime: STALE_TIMES.memory,
    enabled: Boolean(entityId),
  });

  const payload = query.data?.data ?? query.data ?? {};
  const entity = payload.entity;
  const linkedMemories = payload.linkedMemories ?? [];
  const connections = payload.connections ?? payload.edges ?? [];

  return (
    <ScreenContainer scrollable>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <ArrowLeft size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <Text style={styles.title}>{entity?.displayName || 'Entity Detail'}</Text>
        <View style={{ width: 38 }} />
      </View>

      {query.isLoading && !entity ? (
        <View style={styles.center}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
        </View>
      ) : (
        <View style={styles.stack}>
          {entity && (
            <View style={styles.card}>
              <Text style={styles.kind}>{entity.kind || 'entity'}</Text>
              <Text style={styles.name}>{entity.displayName}</Text>
              {entity.summary ? <Text style={styles.summary}>{entity.summary}</Text> : null}
            </View>
          )}

          {connections.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>CONNECTIONS</Text>
              {connections.slice(0, 8).map((c: any, idx: number) => (
                <Text key={idx} style={styles.linkText}>
                  · {c.relation || c.predicate || 'connected'} → {c.targetName || c.toEntityId}
                </Text>
              ))}
            </View>
          )}

          <Text style={styles.sectionLabel}>RELATED MEMORIES</Text>
          {linkedMemories.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.summary}>No memories directly linked yet.</Text>
            </View>
          ) : (
            linkedMemories.map((m: any) => (
              <TouchableOpacity
                key={m.memoryId}
                onPress={() => router.push(`/(stack)/memory/${m.memoryId}` as any)}
                style={styles.card}
              >
                <Text style={styles.summary}>{m.summary || m.content}</Text>
              </TouchableOpacity>
            ))
          )}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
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
  center: { paddingVertical: 48, alignItems: 'center' },
  stack: { gap: 12, paddingBottom: 40 },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 16,
  },
  kind: { color: darkTheme.colors.brand.primary, fontSize: 10, fontWeight: '700', textTransform: 'uppercase' },
  name: { color: darkTheme.colors.text.primary, fontSize: 20, fontWeight: '800', marginTop: 4 },
  summary: { color: darkTheme.colors.text.secondary, fontSize: 13, lineHeight: 19, marginTop: 4 },
  sectionLabel: { color: darkTheme.colors.text.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  linkText: { color: darkTheme.colors.text.secondary, fontSize: 13, marginTop: 6 },
});
