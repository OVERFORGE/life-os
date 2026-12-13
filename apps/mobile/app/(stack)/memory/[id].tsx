import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import { Archive, ArrowLeft, Save, Trash2 } from 'lucide-react-native';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const memoryId = String(id || '');

  const memoryQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.memory(`item:${memoryId}`),
    queryFn: () => apiClient.get(`/memory/${encodeURIComponent(memoryId)}`),
    staleTime: STALE_TIMES.memory,
    enabled: Boolean(memoryId),
  });

  const record = memoryQuery.data?.data ?? memoryQuery.data;
  const [content, setContent] = useState('');
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (record) {
      queueMicrotask(() => {
        setContent(String(record.content || ''));
        setSummary(String(record.summary || ''));
      });
    }
  }, [record]);

  const handleSave = async () => {
    if (content.trim().length < 5) {
      Alert.alert('Validation', 'Memory text must be at least 5 characters.');
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(`/memory/${encodeURIComponent(memoryId)}`, {
        content: content.trim(),
        ...(summary.trim().length >= 3 ? { summary: summary.trim() } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['memory'] });
      router.back();
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Could not update memory');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (hard: boolean) => {
    Alert.alert(
      hard ? 'Delete Permanently' : 'Archive Memory',
      hard
        ? 'This removes the memory permanently from retrieval and storage.'
        : 'Archive hides this memory from active retrieval while preserving history.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: hard ? 'Delete' : 'Archive',
          style: 'destructive',
          onPress: async () => {
            try {
              const path = `/memory/${encodeURIComponent(memoryId)}${hard ? '?mode=hard' : ''}`;
              await apiClient.delete(path);
              await qc.invalidateQueries({ queryKey: ['memory'] });
              router.back();
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Operation failed');
            }
          },
        },
      ]
    );
  };

  return (
    <ScreenContainer scrollable>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <ArrowLeft size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <Text style={styles.title}>Memory Entry</Text>
        <View style={{ width: 38 }} />
      </View>

      {memoryQuery.isLoading && !record ? (
        <View style={styles.center}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
        </View>
      ) : !record ? (
        <View style={styles.card}>
          <Text style={styles.label}>Memory unavailable or archived.</Text>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.metaBadge}>
            {record.domain || 'general'} · {(record.memoryType || 'fact').replace('_', ' ')}
          </Text>

          <Text style={styles.label}>Summary</Text>
          <TextInput
            style={styles.input}
            value={summary}
            onChangeText={setSummary}
            placeholder="Concise summary"
            placeholderTextColor={darkTheme.colors.text.muted}
          />

          <Text style={styles.label}>Content</Text>
          <TextInput
            style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]}
            multiline
            value={content}
            onChangeText={setContent}
            placeholder="Memory content"
            placeholderTextColor={darkTheme.colors.text.muted}
          />

          <TouchableOpacity
            disabled={saving}
            onPress={() => void handleSave()}
            style={styles.saveBtn}
          >
            {saving ? (
              <ActivityIndicator color={palette.neutral[950]} />
            ) : (
              <>
                <Save size={15} color={palette.neutral[950]} />
                <Text style={styles.saveText}>Save Changes</Text>
              </>
            )}
          </TouchableOpacity>

          <View style={styles.dangerRow}>
            <TouchableOpacity onPress={() => handleDelete(false)} style={styles.archiveBtn}>
              <Archive size={14} color={darkTheme.colors.text.secondary} />
              <Text style={styles.archiveText}>Archive</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleDelete(true)} style={styles.deleteBtn}>
              <Trash2 size={14} color={darkTheme.colors.status.error} />
              <Text style={styles.deleteText}>Delete Forever</Text>
            </TouchableOpacity>
          </View>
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
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  metaBadge: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  label: { color: darkTheme.colors.text.muted, fontSize: 11, fontWeight: '700', marginTop: 4 },
  input: {
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 12,
    padding: 12,
    color: darkTheme.colors.text.primary,
    fontSize: 14,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 13,
    marginTop: 8,
  },
  saveText: { color: palette.neutral[950], fontWeight: '800', fontSize: 14 },
  dangerRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  archiveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 12,
    paddingVertical: 11,
  },
  archiveText: { color: darkTheme.colors.text.secondary, fontSize: 13, fontWeight: '600' },
  deleteBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(214,69,69,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(214,69,69,0.35)',
    borderRadius: 12,
    paddingVertical: 11,
  },
  deleteText: { color: darkTheme.colors.status.error, fontSize: 13, fontWeight: '700' },
});
