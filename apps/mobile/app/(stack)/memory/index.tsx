import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import {
  ArrowLeft,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react-native';
import { ScreenContainer } from '../../../components/ui/ScreenContainer';
import { ObsidianMemoryGraph } from '../../../components/memory/ObsidianMemoryGraph';
import type { ObsidianGraphPayload } from '../../../components/memory/obsidianGraphHtml';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';

type MemoryTab = 'overview' | 'all' | 'timeline' | 'review';
type MapScope = 'all' | 'direct' | 'extended';
type MemoryDomain = 'general' | 'productivity' | 'health' | 'wellness' | 'identity';

interface MemoryOverviewData {
  stats?: { totalCount?: number; activeCount?: number; activeMemories?: number };
  coreBlocks?: Array<{ blockId: string; title: string; content: string }>;
  reviewCount?: number;
  recentHighlights?: Array<{
    memoryId: string;
    content: string;
    summary?: string;
    domain?: string;
    memoryType?: string;
    epistemicSource?: string;
    lifecycleStatus?: string;
    lastObservedAt?: number | string;
    firstObservedAt?: number | string;
  }>;
  topPeople?: Array<{ entityId: string; displayName: string; summary?: string; mentionCount?: number }>;
  topProjects?: Array<{ entityId: string; displayName: string; summary?: string; mentionCount?: number }>;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const DOMAIN_OPTIONS = [
  { id: '', label: 'All' },
  { id: 'productivity', label: 'Work & Focus' },
  { id: 'identity', label: 'Personal' },
  { id: 'health', label: 'Health' },
  { id: 'wellness', label: 'Wellbeing' },
];

function formatDomainLabel(domain?: string): string {
  switch ((domain || '').toLowerCase()) {
    case 'productivity':
      return 'Work';
    case 'identity':
      return 'Personal';
    case 'health':
      return 'Health';
    case 'wellness':
      return 'Wellbeing';
    default:
      return 'General';
  }
}

function formatShortDate(raw?: number | string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatStatusLabel(status?: string): string {
  if (!status) return 'Verified';
  if (status === 'verified') return 'Verified';
  if (status === 'reinforced') return 'Reinforced';
  if (status === 'superseded') return 'Past';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export default function MemorySpaceScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ tab?: string }>();

  const [tab, setTab] = useState<MemoryTab>(() =>
    params.tab === 'review'
      ? 'review'
      : params.tab === 'timeline'
        ? 'timeline'
        : params.tab === 'all'
          ? 'all'
          : 'overview'
  );

  useEffect(() => {
    if (params.tab === 'review' || params.tab === 'timeline' || params.tab === 'all' || params.tab === 'overview') {
      const nextTab = params.tab;
      const id = setTimeout(() => setTab(nextTab), 0);
      return () => clearTimeout(id);
    }
  }, [params.tab]);
  const [graphScope, setGraphScope] = useState<MapScope>('all');
  const [includePastGraph, setIncludePastGraph] = useState(false);

  // All Memories state
  const [searchQuery, setSearchQuery] = useState('');
  const [allDomain, setAllDomain] = useState('');

  // Timeline state
  const [timelineDomain, setTimelineDomain] = useState('');
  const [includeSuperseded, setIncludeSuperseded] = useState(true);

  // Review state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  // Capture Modal state
  const [captureOpen, setCaptureOpen] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newDomain, setNewDomain] = useState<MemoryDomain>('general');
  const [saving, setSaving] = useState(false);

  const overviewQuery = useFocusQuery<{ data?: MemoryOverviewData } & MemoryOverviewData>({
    queryKey: QUERY_KEYS.memory('overview'),
    queryFn: () => apiClient.get('/memory/overview'),
    staleTime: STALE_TIMES.memory,
  });

  const graphQuery = useFocusQuery<{ data?: ObsidianGraphPayload } & ObsidianGraphPayload>({
    queryKey: QUERY_KEYS.memory(`graph:${graphScope}:${includePastGraph ? '1' : '0'}`),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (graphScope === 'all') qs.set('mode', 'all');
      else qs.set('hops', graphScope === 'extended' ? '2' : '1');
      qs.set('includePast', String(includePastGraph));
      return apiClient.get(`/memory/graph?${qs.toString()}`);
    },
    staleTime: STALE_TIMES.memory,
    enabled: tab === 'overview',
  });

  const allMemoriesQuery = useFocusQuery<{ data?: { memories?: any[] }; memories?: any[] }>({
    queryKey: QUERY_KEYS.memory(`all:${searchQuery.trim()}:${allDomain}`),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());
      if (allDomain) qs.set('domain', allDomain);
      const q = qs.toString();
      return apiClient.get(q ? `/memory?${q}` : '/memory');
    },
    staleTime: STALE_TIMES.memory,
    enabled: tab === 'all',
  });

  const timelineQuery = useFocusQuery<{ data?: { items?: any[] }; items?: any[] }>({
    queryKey: QUERY_KEYS.memory(`timeline:${timelineDomain}:${includeSuperseded ? '1' : '0'}`),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (timelineDomain) qs.set('domain', timelineDomain);
      qs.set('includeSuperseded', String(includeSuperseded));
      qs.set('limit', '100');
      return apiClient.get(`/memory/timeline?${qs.toString()}`);
    },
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
  const graphData: ObsidianGraphPayload | null = useMemo(() => {
    const raw = graphQuery.data?.data ?? graphQuery.data;
    if (!raw || !Array.isArray(raw.nodes)) return null;
    return {
      nodes: raw.nodes,
      edges: Array.isArray(raw.edges) ? raw.edges : [],
    };
  }, [graphQuery.data]);

  const allMemories = useMemo(
    () => allMemoriesQuery.data?.data?.memories ?? allMemoriesQuery.data?.memories ?? [],
    [allMemoriesQuery.data]
  );

  const timelineItems = useMemo(
    () => timelineQuery.data?.data?.items ?? timelineQuery.data?.items ?? [],
    [timelineQuery.data]
  );

  const groupedTimeline = useMemo(() => {
    const groups: Array<{ dateLabel: string; entries: any[] }> = [];
    const byDate = new Map<string, any[]>();
    for (const item of timelineItems) {
      const label = formatShortDate(item.timestamp || item.occurredAt || item.createdAt) || 'Earlier';
      const bucket = byDate.get(label);
      if (bucket) bucket.push(item);
      else {
        const arr = [item];
        byDate.set(label, arr);
        groups.push({ dateLabel: label, entries: arr });
      }
    }
    return groups;
  }, [timelineItems]);

  const pendingMemories =
    reviewQuery.data?.data?.pendingMemories ?? reviewQuery.data?.pendingMemories ?? [];
  const ambiguousEntities =
    reviewQuery.data?.data?.ambiguousEntities ?? reviewQuery.data?.ambiguousEntities ?? [];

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

  const handleReviewDecision = async (
    memoryId: string,
    decision: 'approve' | 'edit_and_approve' | 'dismiss'
  ) => {
    setReviewingId(memoryId);
    try {
      await apiClient.post(`/memory/review/${memoryId}`, {
        decision,
        ...(decision === 'edit_and_approve' ? { content: editingDraft.trim() } : {}),
      });
      setEditingReviewId(null);
      await qc.invalidateQueries({ queryKey: ['memory'] });
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Could not apply review decision');
    } finally {
      setReviewingId(null);
    }
  };

  const handleEntityDecision = async (
    entityId: string,
    decision: 'confirm_distinct' | 'merge_into',
    targetEntityId?: string
  ) => {
    setReviewingId(entityId);
    try {
      await apiClient.patch(`/memory/entities/${entityId}`, {
        decision,
        ...(decision === 'merge_into' && targetEntityId ? { targetEntityId } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['memory'] });
    } catch (err: any) {
      Alert.alert('Entity Error', err?.message || 'Could not update connection');
    } finally {
      setReviewingId(null);
    }
  };

  const highlights = overview.recentHighlights ?? [];
  const people = overview.topPeople ?? [];
  const projects = overview.topProjects ?? [];
  const combinedEntities = [
    ...people.map((p) => ({ ...p, kind: 'person' })),
    ...projects.map((p) => ({ ...p, kind: 'project' })),
  ];
  const reviewCount = overview.reviewCount ?? pendingMemories.length;
  const totalMemories =
    overview.stats?.activeMemories ??
    overview.stats?.activeCount ??
    overview.stats?.totalCount ??
    highlights.length;

  return (
    <ScreenContainer scrollable>
      {/* Image 7 Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <TouchableOpacity
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.backBtn}
          >
            <ArrowLeft size={20} color="#F7F5F0" />
          </TouchableOpacity>
          <Text style={styles.title}>Memory</Text>
        </View>

        <TouchableOpacity
          onPress={() => setCaptureOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Remember something new"
          style={styles.addPillBtn}
        >
          <Plus size={14} color="#111113" />
          <Text style={styles.addPillText}>Add</Text>
        </TouchableOpacity>
      </View>

      {/* 4 Pill Tabs (Image 7) */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabsRow}
        style={styles.tabsScroll}
      >
        {(
          [
            { id: 'overview', label: 'Overview', dot: false },
            { id: 'all', label: `All · ${totalMemories}`, dot: false },
            { id: 'timeline', label: 'Timeline', dot: false },
            { id: 'review', label: `Review · ${reviewCount}`, dot: reviewCount > 0 },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              onPress={() => setTab(t.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.tabPill, active && styles.tabPillActive]}
            >
              {t.dot ? <View style={styles.tabAmberDot} /> : null}
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {tab === 'overview' && (
        overviewQuery.isLoading && !overviewQuery.data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : (
          <View style={styles.stack}>
            {/* Connections Card with Obsidian Force Graph */}
            <View style={styles.connectionsCard}>
              <View style={styles.connectionsHeader}>
                <Text style={styles.sectionLabel}>CONNECTIONS</Text>
                <View style={styles.graphControls}>
                  <View style={styles.scopeTrack}>
                    {(['all', 'direct', 'extended'] as const).map((sc) => {
                      const active = graphScope === sc;
                      return (
                        <TouchableOpacity
                          key={sc}
                          onPress={() => setGraphScope(sc)}
                          style={[styles.scopeBtn, active && styles.scopeBtnActive]}
                        >
                          <Text style={[styles.scopeText, active && styles.scopeTextActive]}>
                            {sc === 'all' ? 'All' : sc === 'direct' ? 'Direct' : 'Extended'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <TouchableOpacity
                    onPress={() => setIncludePastGraph((v) => !v)}
                    style={[styles.pastToggle, includePastGraph && styles.pastToggleActive]}
                  >
                    <Text
                      style={[
                        styles.pastToggleText,
                        includePastGraph && styles.pastToggleTextActive,
                      ]}
                    >
                      Past
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <ObsidianMemoryGraph
                graph={graphData}
                height={265}
                onOpenEntity={(entityId) =>
                  router.push(`/(stack)/memory/entity/${entityId}` as any)
                }
              />
            </View>

            {/* People & Projects Horizontal Pills */}
            {combinedEntities.length > 0 && (
              <View style={styles.entitiesBlock}>
                <Text style={styles.sectionLabel}>PEOPLE & PROJECTS</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipRow}
                >
                  {combinedEntities.map((ent) => (
                    <TouchableOpacity
                      key={ent.entityId}
                      onPress={() => router.push(`/(stack)/memory/entity/${ent.entityId}` as any)}
                      style={styles.entityPill}
                    >
                      <Text style={styles.entityName}>{ent.displayName}</Text>
                      {typeof ent.mentionCount === 'number' ? (
                        <Text style={styles.entityCount}>· {ent.mentionCount}</Text>
                      ) : null}
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Recent Memories (Image 7 Cards) */}
            <Text style={styles.sectionLabel}>RECENT MEMORIES</Text>
            {highlights.length === 0 ? (
              <View style={styles.emptyCard}>
                <Brain size={24} color={darkTheme.colors.brand.primary} />
                <Text style={styles.emptyTitle}>Nothing stored in Memory yet</Text>
                <Text style={styles.emptySub}>
                  Share preferences, key relationships, or personal context with Aven or add a note directly.
                </Text>
                <TouchableOpacity onPress={() => setCaptureOpen(true)} style={styles.emptyBtn}>
                  <Text style={styles.emptyBtnText}>Add First Memory</Text>
                </TouchableOpacity>
              </View>
            ) : (
              highlights.map((item) => {
                const domainLabel = formatDomainLabel(item.domain);
                const statusLabel = formatStatusLabel(item.lifecycleStatus);
                const dateStr = formatShortDate(item.lastObservedAt || item.firstObservedAt);
                const sourceStr =
                  item.epistemicSource === 'explicit_user_statement' ? 'Explicit' : 'From Aven';
                return (
                  <TouchableOpacity
                    key={item.memoryId}
                    onPress={() => router.push(`/(stack)/memory/${item.memoryId}` as any)}
                    activeOpacity={0.82}
                    style={styles.memoryCard}
                  >
                    <Text style={styles.memoryContent} numberOfLines={3}>
                      {item.summary || item.content}
                    </Text>
                    <View style={styles.memoryFooter}>
                      <View style={styles.statusChip}>
                        <View style={styles.sageDot} />
                        <Text style={styles.statusChipText}>
                          {domainLabel} · {statusLabel}
                        </Text>
                      </View>
                      <Text style={styles.memoryDateText}>
                        {sourceStr}
                        {dateStr ? ` · ${dateStr}` : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        )
      )}

      {tab === 'all' && (
        <View style={styles.stack}>
          <View style={styles.searchBar}>
            <Search size={15} color="#85827A" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search memories, people, projects..."
              placeholderTextColor="#66635B"
              style={styles.searchInput}
            />
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {DOMAIN_OPTIONS.map((opt) => {
              const active = allDomain === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id || 'all'}
                  onPress={() => setAllDomain(opt.id)}
                  style={[styles.domainFilterPill, active && styles.domainFilterPillActive]}
                >
                  <Text style={[styles.domainFilterText, active && styles.domainFilterTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {allMemoriesQuery.isLoading && !allMemoriesQuery.data ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={darkTheme.colors.brand.primary} />
            </View>
          ) : allMemories.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No matching memories</Text>
              <Text style={styles.emptySub}>Try another search term or domain filter.</Text>
            </View>
          ) : (
            allMemories.map((item: any) => (
              <TouchableOpacity
                key={item.memoryId}
                onPress={() => router.push(`/(stack)/memory/${item.memoryId}` as any)}
                activeOpacity={0.82}
                style={styles.memoryCard}
              >
                <Text style={styles.memoryContent}>{item.summary || item.content}</Text>
                <View style={styles.memoryFooter}>
                  <View style={styles.statusChip}>
                    <View style={styles.sageDot} />
                    <Text style={styles.statusChipText}>
                      {formatDomainLabel(item.domain)} · {formatStatusLabel(item.lifecycleStatus)}
                    </Text>
                  </View>
                  <Text style={styles.memoryDateText}>
                    {formatShortDate(item.lastObservedAt || item.firstObservedAt)}
                  </Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </View>
      )}

      {tab === 'timeline' && (
        <View style={styles.stack}>
          <View style={styles.timelineControls}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
              style={{ flex: 1 }}
            >
              {DOMAIN_OPTIONS.map((opt) => {
                const active = timelineDomain === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id || 'all'}
                    onPress={() => setTimelineDomain(opt.id)}
                    style={[styles.domainFilterPill, active && styles.domainFilterPillActive]}
                  >
                    <Text style={[styles.domainFilterText, active && styles.domainFilterTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              onPress={() => setIncludeSuperseded((v) => !v)}
              style={[styles.pastToggle, includeSuperseded && styles.pastToggleActive]}
            >
              <Text
                style={[styles.pastToggleText, includeSuperseded && styles.pastToggleTextActive]}
              >
                Past updates
              </Text>
            </TouchableOpacity>
          </View>

          {timelineQuery.isLoading && !timelineQuery.data ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={darkTheme.colors.brand.primary} />
            </View>
          ) : groupedTimeline.length === 0 ? (
            <View style={styles.emptyCard}>
              <Clock size={24} color="#85827A" />
              <Text style={styles.emptyTitle}>No moments in this view yet</Text>
              <Text style={styles.emptySub}>
                Important moments, life chapters, and memory updates will appear chronologically.
              </Text>
            </View>
          ) : (
            groupedTimeline.map((grp) => (
              <View key={grp.dateLabel} style={styles.timelineDateGroup}>
                <View style={styles.timelineDateRow}>
                  <View style={styles.tabAmberDot} />
                  <Text style={styles.sectionLabel}>{grp.dateLabel.toUpperCase()}</Text>
                </View>

                <View style={styles.timelineRail}>
                  {grp.entries.map((item: any, idx: number) => {
                    const isEra = item.kind === 'life_era';
                    const isTransition = item.kind === 'relationship_transition';
                    const isPast = item.lifecycleStatus === 'superseded';
                    const dotColor = isEra
                      ? darkTheme.colors.brand.primary
                      : isTransition
                        ? darkTheme.colors.status.success
                        : isPast
                          ? '#66635B'
                          : '#F5E6C8';

                    return (
                      <TouchableOpacity
                        key={`${item.kind || 'm'}-${item.id || item.memoryId || idx}`}
                        activeOpacity={0.82}
                        onPress={() =>
                          item.kind === 'memory' && (item.id || item.memoryId)
                            ? router.push(`/(stack)/memory/${item.id || item.memoryId}` as any)
                            : undefined
                        }
                        style={styles.timelineItemCard}
                      >
                        <View style={[styles.timelineNodeDot, { backgroundColor: dotColor }]} />
                        <View style={styles.timelineItemTop}>
                          <Text style={styles.timelineItemTitle} numberOfLines={2}>
                            {item.title || item.summary || item.content}
                          </Text>
                          <Text style={styles.timelineBadge}>
                            {isEra ? 'Chapter' : isTransition ? 'Connection' : 'Memory'}
                          </Text>
                        </View>
                        {item.description ? (
                          <Text style={styles.timelineDesc}>{item.description}</Text>
                        ) : null}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))
          )}
        </View>
      )}

      {tab === 'review' && (
        reviewQuery.isLoading && !reviewQuery.data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : pendingMemories.length === 0 && ambiguousEntities.length === 0 ? (
          <View style={styles.emptyCard}>
            <CheckCircle2 size={24} color={darkTheme.colors.status.success} />
            <Text style={styles.emptyTitle}>You&apos;re all caught up</Text>
            <Text style={styles.emptySub}>Nothing is waiting for your review right now.</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            {pendingMemories.map((item: any) => {
              const busy = reviewingId === item.memoryId;
              const isEditing = editingReviewId === item.memoryId;
              return (
                <View key={item.memoryId} style={styles.reviewCard}>
                  <View style={styles.reviewTop}>
                    <Text style={styles.reviewPill}>Suggested · Needs check</Text>
                    <Text style={styles.memoryDateText}>
                      {formatShortDate(item.firstObservedAt)}
                    </Text>
                  </View>

                  {isEditing ? (
                    <TextInput
                      multiline
                      value={editingDraft}
                      onChangeText={setEditingDraft}
                      style={styles.editDraftInput}
                    />
                  ) : (
                    <Text style={styles.memoryContent}>{item.content}</Text>
                  )}

                  {item.sourceQuote ? (
                    <Text style={styles.quoteLine}>&ldquo;{item.sourceQuote}&rdquo;</Text>
                  ) : null}

                  <View style={styles.reviewActions}>
                    {isEditing ? (
                      <>
                        <TouchableOpacity
                          disabled={busy || !editingDraft.trim()}
                          onPress={() => void handleReviewDecision(item.memoryId, 'edit_and_approve')}
                          style={styles.approveBtn}
                        >
                          <Check size={14} color="#111113" />
                          <Text style={styles.approveText}>Save & keep</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => setEditingReviewId(null)}
                          style={styles.dismissBtn}
                        >
                          <Text style={styles.dismissText}>Cancel</Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <>
                        <TouchableOpacity
                          disabled={busy}
                          onPress={() => void handleReviewDecision(item.memoryId, 'approve')}
                          style={styles.approveBtn}
                        >
                          <Check size={14} color="#111113" />
                          <Text style={styles.approveText}>Confirm & keep</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={busy}
                          onPress={() => {
                            setEditingReviewId(item.memoryId);
                            setEditingDraft(item.content || '');
                          }}
                          style={styles.dismissBtn}
                        >
                          <Edit3 size={13} color="#F7F5F0" />
                          <Text style={styles.dismissText}>Edit</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={busy}
                          onPress={() => void handleReviewDecision(item.memoryId, 'dismiss')}
                          style={styles.dismissBtn}
                        >
                          <Trash2 size={13} color="#85827A" />
                        </TouchableOpacity>
                      </>
                    )}
                  </View>
                </View>
              );
            })}

            {ambiguousEntities.map((ent: any) => {
              const busy = reviewingId === ent.entityId;
              const candidates = Array.isArray(ent.candidateTargets) ? ent.candidateTargets : [];
              return (
                <View key={ent.entityId} style={styles.reviewCard}>
                  <View style={styles.reviewTop}>
                    <View style={styles.entityMatchRow}>
                      <Users size={13} color={darkTheme.colors.brand.primary} />
                      <Text style={styles.reviewPill}>Possible match</Text>
                    </View>
                  </View>
                  <Text style={styles.memoryContent}>
                    Keep &ldquo;{ent.displayName}&rdquo; separate or merge with an existing entry?
                  </Text>
                  <View style={styles.reviewActions}>
                    <TouchableOpacity
                      disabled={busy}
                      onPress={() => void handleEntityDecision(ent.entityId, 'confirm_distinct')}
                      style={styles.approveBtn}
                    >
                      <Text style={styles.approveText}>Keep separate</Text>
                    </TouchableOpacity>
                    {candidates[0] ? (
                      <TouchableOpacity
                        disabled={busy}
                        onPress={() =>
                          void handleEntityDecision(ent.entityId, 'merge_into', candidates[0].entityId)
                        }
                        style={styles.dismissBtn}
                      >
                        <Text style={styles.dismissText}>Merge into {candidates[0].displayName}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        )
      )}

      {/* Add Memory Modal */}
      <Modal visible={captureOpen} transparent animationType="slide" onRequestClose={() => setCaptureOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Sparkles size={16} color={darkTheme.colors.brand.primary} />
                <Text style={styles.modalTitle}>Add Memory</Text>
              </View>
              <TouchableOpacity onPress={() => setCaptureOpen(false)}>
                <X size={20} color="#85827A" />
              </TouchableOpacity>
            </View>

            <TextInput
              value={newContent}
              onChangeText={setNewContent}
              placeholder="What should LifeOS remember?"
              placeholderTextColor="#66635B"
              multiline
              style={styles.modalInput}
            />

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {(['general', 'productivity', 'health', 'wellness', 'identity'] as const).map((d) => (
                <TouchableOpacity
                  key={d}
                  onPress={() => setNewDomain(d)}
                  style={[styles.domainChip, newDomain === d && styles.domainChipActive]}
                >
                  <Text style={[styles.domainChipText, newDomain === d && styles.domainChipTextActive]}>
                    {formatDomainLabel(d)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <TouchableOpacity
              onPress={handleCapture}
              disabled={saving || !newContent.trim()}
              style={[styles.saveBtn, (!newContent.trim() || saving) && { opacity: 0.5 }]}
            >
              <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save to Memory'}</Text>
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
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingBottom: 14,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    padding: 4,
  },
  title: {
    color: '#F7F5F0',
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  addPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  addPillText: {
    color: '#111113',
    fontSize: 13,
    fontWeight: '700',
  },
  tabsScroll: {
    marginBottom: 16,
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  tabPillActive: {
    backgroundColor: '#23242A',
    borderColor: '#32343D',
  },
  tabAmberDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  tabText: {
    color: '#85827A',
    fontSize: 12.5,
    fontWeight: '500',
  },
  tabTextActive: {
    color: '#F7F5F0',
    fontWeight: '600',
  },
  centerBox: { paddingVertical: 54, alignItems: 'center' },
  stack: { gap: 12, paddingBottom: 40 },
  connectionsCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  connectionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  graphControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scopeTrack: {
    flexDirection: 'row',
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    padding: 2,
  },
  scopeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  scopeBtnActive: {
    backgroundColor: '#23242A',
  },
  scopeText: {
    color: '#85827A',
    fontSize: 10.5,
    fontWeight: '600',
  },
  scopeTextActive: {
    color: '#F7F5F0',
  },
  pastToggle: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  pastToggleActive: {
    borderColor: 'rgba(217,139,43,0.45)',
    backgroundColor: 'rgba(217,139,43,0.12)',
  },
  pastToggleText: {
    color: '#85827A',
    fontSize: 10.5,
    fontWeight: '600',
  },
  pastToggleTextActive: {
    color: darkTheme.colors.brand.lighter,
  },
  sectionLabel: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    letterSpacing: 1.4,
  },
  entitiesBlock: {
    gap: 8,
    marginTop: 4,
  },
  chipRow: { gap: 8, paddingVertical: 2 },
  entityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  entityName: {
    color: '#F7F5F0',
    fontSize: 12.5,
    fontWeight: '500',
  },
  entityCount: {
    color: '#85827A',
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  memoryCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 15,
    gap: 12,
  },
  memoryContent: {
    color: '#F7F5F0',
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: '500',
  },
  memoryFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  sageDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.status.success,
  },
  statusChipText: {
    color: darkTheme.colors.status.success,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  memoryDateText: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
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
  },
  searchInput: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 13.5,
  },
  domainFilterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  domainFilterPillActive: {
    backgroundColor: '#23242A',
    borderColor: '#32343D',
  },
  domainFilterText: {
    color: '#85827A',
    fontSize: 12,
    fontWeight: '500',
  },
  domainFilterTextActive: {
    color: '#F7F5F0',
    fontWeight: '600',
  },
  timelineControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timelineDateGroup: {
    gap: 8,
    marginTop: 4,
  },
  timelineDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timelineRail: {
    borderLeftWidth: 1,
    borderLeftColor: '#23242A',
    paddingLeft: 14,
    marginLeft: 3,
    gap: 10,
  },
  timelineItemCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    padding: 14,
    position: 'relative',
  },
  timelineNodeDot: {
    position: 'absolute',
    left: -19,
    top: 18,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 2,
    borderColor: '#111113',
  },
  timelineItemTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  timelineItemTitle: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 14,
    fontWeight: '600',
  },
  timelineBadge: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  timelineDesc: {
    color: '#9A968E',
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: 6,
  },
  emptyCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 26,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { color: '#F7F5F0', fontSize: 15, fontWeight: '600' },
  emptySub: { color: '#85827A', fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  emptyBtn: {
    marginTop: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  emptyBtnText: { color: '#111113', fontWeight: '700', fontSize: 13 },
  reviewCard: {
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
    borderRadius: 16,
    padding: 15,
    gap: 10,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  entityMatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reviewPill: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  quoteLine: {
    color: '#85827A',
    fontSize: 12,
    fontStyle: 'italic',
    borderLeftWidth: 2,
    borderLeftColor: '#23242A',
    paddingLeft: 10,
  },
  editDraftInput: {
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    borderRadius: 12,
    padding: 10,
    color: '#F7F5F0',
    fontSize: 14,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  reviewActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  approveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  approveText: { color: '#111113', fontWeight: '700', fontSize: 12.5 },
  dismissBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  dismissText: { color: '#C5C2BA', fontWeight: '600', fontSize: 12.5 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: palette.overlay.modal,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#17171A',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#23242A',
    padding: 20,
    gap: 14,
  },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { color: '#F7F5F0', fontSize: 17, fontWeight: '700' },
  modalInput: {
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    padding: 14,
    color: '#F7F5F0',
    fontSize: 14,
    minHeight: 100,
    textAlignVertical: 'top',
  },
  domainChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  domainChipActive: {
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderColor: darkTheme.colors.brand.primary,
  },
  domainChipText: { color: '#85827A', fontSize: 12, fontWeight: '600' },
  domainChipTextActive: { color: darkTheme.colors.brand.lighter },
  saveBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveBtnText: { color: '#111113', fontSize: 14, fontWeight: '700' },
});
