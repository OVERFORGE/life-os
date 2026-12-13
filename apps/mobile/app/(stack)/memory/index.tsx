import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import {
  ArrowLeft,
  Brain,
  Check,
  Clock,
  FolderGit2,
  Plus,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react-native';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';

type MemoryTab = 'overview' | 'timeline' | 'review';
type MemoryDomain = 'general' | 'productivity' | 'health' | 'wellness' | 'identity';

interface MemoryOverviewData {
  stats?: { totalCount?: number; activeCount?: number };
  coreBlocks?: Array<{ blockId: string; title: string; content: string }>;
  reviewCount?: number;
  recentHighlights?: Array<{
    memoryId: string;
    content: string;
    summary?: string;
    domain?: string;
    memoryType?: string;
    lastObservedAt?: number;
  }>;
  topPeople?: Array<{ entityId: string; displayName: string; summary?: string; mentionCount?: number }>;
  topProjects?: Array<{ entityId: string; displayName: string; summary?: string; mentionCount?: number }>;
}

export default function MemorySpaceScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [tab, setTab] = useState<MemoryTab>('overview');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newDomain, setNewDomain] = useState<MemoryDomain>('general');
  const [saving, setSaving] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const overviewQuery = useFocusQuery<{ data?: MemoryOverviewData } & MemoryOverviewData>({
    queryKey: QUERY_KEYS.memory('overview'),
    queryFn: () => apiClient.get('/memory/overview'),
    staleTime: STALE_TIMES.memory,
  });

  const timelineQuery = useFocusQuery<{ data?: { items?: any[] }; items?: any[] }>({
    queryKey: QUERY_KEYS.memory('timeline'),
    queryFn: () => apiClient.get('/memory/timeline?limit=50'),
    staleTime: STALE_TIMES.memory,
    enabled: tab === 'timeline',
  });

  const reviewQuery = useFocusQuery<{
    data?: { pendingMemories?: any[]; ambiguousEntities?: any[] };
    pendingMemories?: any[];
    ambiguousEntities?: any[];
  }>({
    queryKey: QUERY_KEYS.memory('review'),
    queryFn: () => apiClient.get('/memory/review'),
    staleTime: STALE_TIMES.surfaceState,
    enabled: tab === 'review',
  });

  const overview: MemoryOverviewData = overviewQuery.data?.data ?? overviewQuery.data ?? {};
  const timelineItems = timelineQuery.data?.data?.items ?? timelineQuery.data?.items ?? [];
  const pendingMemories =
    reviewQuery.data?.data?.pendingMemories ?? reviewQuery.data?.pendingMemories ?? [];

  const handleCapture = async () => {
    const trimmed = newContent.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await apiClient.post('/memory', {
        content: trimmed,
        domain: newDomain,
        memoryType: 'semantic_fact',
      });
      setNewContent('');
      setCaptureOpen(false);
      await qc.invalidateQueries({ queryKey: ['memory'] });
    } catch (err: any) {
      Alert.alert('Memory Error', err?.message || 'Could not save memory');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewDecision = async (memoryId: string, decision: 'approve' | 'dismiss') => {
    setReviewingId(memoryId);
    try {
      await apiClient.post(`/memory/review/${memoryId}`, { decision });
      await qc.invalidateQueries({ queryKey: ['memory'] });
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Could not apply review decision');
    } finally {
      setReviewingId(null);
    }
  };

  const highlights = overview.recentHighlights ?? [];
  const people = overview.topPeople ?? [];
  const projects = overview.topProjects ?? [];
  const coreBlocks = overview.coreBlocks ?? [];
  const reviewCount = overview.reviewCount ?? 0;
  const totalMemories = overview.stats?.activeCount ?? overview.stats?.totalCount ?? highlights.length;

  return (
    <ScreenContainer scrollable>
      {/* Top Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.iconBtn}
        >
          <ArrowLeft size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.title}>Memory Space</Text>
          <Text style={styles.subtitle}>{totalMemories} remembered entries</Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/(stack)/memory/search' as any)}
          accessibilityRole="button"
          accessibilityLabel="Search memories"
          style={styles.iconBtn}
        >
          <Search size={17} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setCaptureOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Remember something new"
          style={styles.addBtn}
        >
          <Plus size={16} color={palette.neutral[950]} />
        </TouchableOpacity>
      </View>

      {/* Switcher: Overview | Timeline | Review */}
      <View style={styles.tabs}>
        {([
          { id: 'overview', label: 'Overview' },
          { id: 'timeline', label: 'Timeline' },
          { id: 'review', label: `Review${reviewCount > 0 ? ` (${reviewCount})` : ''}` },
        ] as const).map((t) => {
          const active = tab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              onPress={() => setTab(t.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.tab, active && styles.tabActive]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {tab === 'overview' && (
        overviewQuery.isLoading && !overviewQuery.data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : (
          <View style={styles.stack}>
            {/* People & Projects */}
            {(people.length > 0 || projects.length > 0) && (
              <View style={styles.card}>
                <Text style={styles.sectionLabel}>PEOPLE & PROJECTS</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  {people.map((p) => (
                    <TouchableOpacity
                      key={p.entityId}
                      onPress={() => router.push(`/(stack)/memory/entity/${p.entityId}` as any)}
                      style={styles.entityChip}
                    >
                      <User size={13} color={darkTheme.colors.brand.primary} />
                      <Text style={styles.entityChipText}>{p.displayName}</Text>
                    </TouchableOpacity>
                  ))}
                  {projects.map((p) => (
                    <TouchableOpacity
                      key={p.entityId}
                      onPress={() => router.push(`/(stack)/memory/entity/${p.entityId}` as any)}
                      style={styles.entityChip}
                    >
                      <FolderGit2 size={13} color={darkTheme.colors.status.success} />
                      <Text style={styles.entityChipText}>{p.displayName}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Core Memory Blocks */}
            {coreBlocks.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.sectionLabel}>CORE IDENTITY BLOCKS</Text>
                {coreBlocks.slice(0, 4).map((b) => (
                  <View key={b.blockId} style={styles.coreBlock}>
                    <Text style={styles.coreTitle}>{b.title}</Text>
                    <Text style={styles.coreBody} numberOfLines={3}>
                      {b.content}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {/* Recent Memories */}
            <Text style={styles.sectionLabel}>RECENT MEMORIES</Text>
            {highlights.length === 0 ? (
              <View style={styles.emptyCard}>
                <Brain size={28} color={darkTheme.colors.brand.primary} />
                <Text style={styles.emptyTitle}>Nothing stored in Memory yet</Text>
                <Text style={styles.emptySub}>
                  Share preferences, key relationships, or personal context with Aven or add a note directly.
                </Text>
                <TouchableOpacity onPress={() => setCaptureOpen(true)} style={styles.emptyBtn}>
                  <Text style={styles.emptyBtnText}>Add First Memory</Text>
                </TouchableOpacity>
              </View>
            ) : (
              highlights.map((item) => (
                <TouchableOpacity
                  key={item.memoryId}
                  onPress={() => router.push(`/(stack)/memory/${item.memoryId}` as any)}
                  style={styles.memoryCard}
                >
                  <View style={styles.badgeRow}>
                    <Text style={styles.domainBadge}>{item.domain || 'general'}</Text>
                    {item.memoryType ? (
                      <Text style={styles.typeText}>{item.memoryType.replace('_', ' ')}</Text>
                    ) : null}
                  </View>
                  <Text style={styles.memoryContent} numberOfLines={3}>
                    {item.summary || item.content}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        )
      )}

      {tab === 'timeline' && (
        timelineQuery.isLoading && !timelineQuery.data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : timelineItems.length === 0 ? (
          <View style={styles.emptyCard}>
            <Clock size={26} color={darkTheme.colors.text.muted} />
            <Text style={styles.emptyTitle}>Timeline is empty</Text>
            <Text style={styles.emptySub}>Remembered events will appear chronologically here.</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            {timelineItems.map((item: any, idx: number) => (
              <TouchableOpacity
                key={item.memoryId || idx}
                onPress={() =>
                  item.memoryId ? router.push(`/(stack)/memory/${item.memoryId}` as any) : undefined
                }
                style={styles.memoryCard}
              >
                <View style={styles.badgeRow}>
                  <Text style={styles.domainBadge}>{item.domain || 'general'}</Text>
                  {item.occurredAt || item.createdAt ? (
                    <Text style={styles.typeText}>
                      {new Date(item.occurredAt || item.createdAt).toLocaleDateString()}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.memoryContent}>{item.summary || item.content}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )
      )}

      {tab === 'review' && (
        reviewQuery.isLoading && !reviewQuery.data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : pendingMemories.length === 0 ? (
          <View style={styles.emptyCard}>
            <Sparkles size={26} color={darkTheme.colors.status.success} />
            <Text style={styles.emptyTitle}>No memories awaiting review</Text>
            <Text style={styles.emptySub}>Uncertain inferences will surface here for confirmation.</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            {pendingMemories.map((item: any) => {
              const id = item.memoryId || item._id;
              const busy = reviewingId === id;
              return (
                <View key={id} style={styles.memoryCard}>
                  <Text style={styles.memoryContent}>{item.summary || item.content}</Text>
                  <View style={styles.reviewActions}>
                    <TouchableOpacity
                      disabled={busy}
                      onPress={() => void handleReviewDecision(id, 'approve')}
                      style={styles.approveBtn}
                    >
                      <Check size={14} color={palette.neutral[950]} />
                      <Text style={styles.approveText}>Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={busy}
                      onPress={() => void handleReviewDecision(id, 'dismiss')}
                      style={styles.dismissBtn}
                    >
                      <X size={14} color={darkTheme.colors.text.muted} />
                      <Text style={styles.dismissText}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )
      )}

      {/* Capture Memory Modal */}
      <Modal visible={captureOpen} transparent animationType="slide" onRequestClose={() => setCaptureOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add Memory</Text>
              <TouchableOpacity onPress={() => setCaptureOpen(false)}>
                <X size={18} color={darkTheme.colors.text.muted} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.modalInput}
              multiline
              placeholder="What should LifeOS remember?"
              placeholderTextColor={darkTheme.colors.text.muted}
              value={newContent}
              onChangeText={setNewContent}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 10 }}>
              {(['general', 'productivity', 'health', 'wellness', 'identity'] as const).map((d) => (
                <TouchableOpacity
                  key={d}
                  onPress={() => setNewDomain(d)}
                  style={[styles.domainPick, newDomain === d && styles.domainPickActive]}
                >
                  <Text style={[styles.domainPickText, newDomain === d && styles.domainPickTextActive]}>
                    {d}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              onPress={() => void handleCapture()}
              disabled={saving || !newContent.trim()}
              style={[styles.saveBtn, (!newContent.trim() || saving) && { opacity: 0.5 }]}
            >
              {saving ? (
                <ActivityIndicator color={palette.neutral[950]} />
              ) : (
                <Text style={styles.saveBtnText}>Save to Memory</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 8,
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
  addBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: darkTheme.colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: darkTheme.colors.text.primary, fontSize: 19, fontWeight: '800' },
  subtitle: { color: darkTheme.colors.text.muted, fontSize: 11, marginTop: 1 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    alignItems: 'center',
  },
  tabActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  tabText: { color: darkTheme.colors.text.muted, fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: darkTheme.colors.brand.primary },
  centerBox: { paddingVertical: 48, alignItems: 'center' },
  stack: { gap: 12, paddingBottom: 40 },
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 16,
  },
  sectionLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 8,
  },
  chipRow: { gap: 8 },
  entityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 99,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  entityChipText: { color: darkTheme.colors.text.primary, fontSize: 12, fontWeight: '600' },
  coreBlock: {
    backgroundColor: palette.neutral[800],
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  coreTitle: { color: darkTheme.colors.brand.lighter, fontSize: 12, fontWeight: '700', marginBottom: 4 },
  coreBody: { color: darkTheme.colors.text.secondary, fontSize: 13, lineHeight: 18 },
  memoryCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
  },
  badgeRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  domainBadge: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  typeText: { color: darkTheme.colors.text.muted, fontSize: 11, textTransform: 'capitalize' },
  memoryContent: { color: darkTheme.colors.text.primary, fontSize: 14, lineHeight: 20 },
  emptyCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 16,
    padding: 26,
    alignItems: 'center',
    marginTop: 12,
  },
  emptyTitle: { color: darkTheme.colors.text.primary, fontSize: 16, fontWeight: '700', marginTop: 10 },
  emptySub: { color: darkTheme.colors.text.muted, fontSize: 12, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  emptyBtn: {
    marginTop: 14,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  emptyBtnText: { color: palette.neutral[950], fontWeight: '800', fontSize: 13 },
  reviewActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  approveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 9,
  },
  approveText: { color: palette.neutral[950], fontWeight: '800', fontSize: 13 },
  dismissBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 10,
    paddingVertical: 9,
  },
  dismissText: { color: darkTheme.colors.text.secondary, fontWeight: '600', fontSize: 13 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: palette.neutral[700],
    padding: 20,
    paddingBottom: 32,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { color: darkTheme.colors.text.primary, fontSize: 18, fontWeight: '800' },
  modalInput: {
    backgroundColor: palette.neutral[800],
    color: darkTheme.colors.text.primary,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    padding: 14,
    minHeight: 96,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  domainPick: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: palette.neutral[800],
    borderWidth: 1,
    borderColor: palette.neutral[700],
    marginRight: 8,
  },
  domainPickActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  domainPickText: { color: darkTheme.colors.text.muted, fontSize: 12, textTransform: 'capitalize' },
  domainPickTextActive: { color: darkTheme.colors.brand.primary, fontWeight: '700' },
  saveBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  saveBtnText: { color: palette.neutral[950], fontWeight: '800', fontSize: 15 },
});
