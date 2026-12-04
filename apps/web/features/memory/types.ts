export interface MemoryItem {
  memoryId: string;
  userId?: string;
  content: string;
  summary?: string;
  domain: string;
  memoryType: string;
  epistemicKind?: string;
  epistemicSource?: string;
  lifecycleStatus?: string;
  sourceRecordId?: string;
  sourceQuote?: string;
  entityIds?: string[];
  relatedEntityIds?: string[];
  validFrom?: string | number | null;
  validTo?: string | number | null;
  firstObservedAt?: string | number;
  lastObservedAt?: string | number;
  isArchived?: boolean;
  privacyTier?: string;
  searchScore?: number;
  explanation?: string;
}

export interface MemorySourceDetail {
  sourceRecordId: string;
  sourceKind: string;
  sourceRefId?: string;
  conversationId?: string;
  excerpt: string;
  occurredAt: string | number;
  learnedAt: string | number;
  privacyTier?: string;
}

export interface CoreMemoryBlockItem {
  blockId: string;
  blockKey: string;
  title: string;
  content: string;
  updatedAt?: string;
}

export interface MemoryEntitySummary {
  entityId: string;
  kind: string;
  displayName: string;
  summary?: string;
  mentionCount: number;
  lastSeenAt?: string | number;
}

export interface MemoryOverviewPayload {
  stats: {
    activeMemories: number;
    supersededMemories: number;
    quarantinedMemories: number;
    archivedMemories: number;
    totalMemories: number;
    sourceRecords: number;
    entities: number;
    edges: number;
    coreBlocks: number;
  };
  coreBlocks: CoreMemoryBlockItem[];
  reviewCount: number;
  quarantinedCount: number;
  ambiguousEntityCount: number;
  recentHighlights: MemoryItem[];
  topPeople: MemoryEntitySummary[];
  topProjects: MemoryEntitySummary[];
}

export interface MemoryTimelineEntry {
  id: string;
  kind: "memory" | "life_era" | "relationship_transition";
  timestamp: number;
  title: string;
  description: string;
  domain?: string;
  epistemicKind?: string;
  lifecycleStatus?: string;
  sourceRecordId?: string;
  entityIds?: string[];
}

export interface GraphNodeItem {
  entityId: string;
  kind: string;
  displayName: string;
  summary?: string;
  mentionCount: number;
}

export interface GraphEdgeItem {
  edgeId: string;
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  label?: string;
  validFrom: number;
  validTo: number | null;
  lifecycleStatus: string;
}

export interface MemoryGraphPayload {
  focalEntityId: string | null;
  hops: 1 | 2;
  asOfMs: number;
  includePast: boolean;
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  availableEntities: MemoryEntitySummary[];
}

export interface EntityRelationshipRow {
  edgeId: string;
  direction: "outgoing" | "incoming";
  relationType: string;
  label?: string;
  lifecycleStatus: string;
  validFrom: string | number;
  validTo: string | number | null;
  counterpartId: string;
  counterpartName: string;
  counterpartKind: string;
}

export interface EntityDossierPayload {
  entity: MemoryEntitySummary & {
    aliases: string[];
    pendingReview: boolean;
    redirectToEntityId: string | null;
    firstSeenAt?: string | number;
  };
  relationships: EntityRelationshipRow[];
  memories: MemoryItem[];
}

export interface ReviewInboxPayload {
  pendingMemories: MemoryItem[];
  ambiguousEntities: Array<{
    entityId: string;
    kind: string;
    displayName: string;
    summary?: string;
    mentionCount: number;
    candidates: Array<{
      entityId: string;
      displayName: string;
      summary?: string;
      mentionCount: number;
    }>;
  }>;
}

export function formatHumanDate(value?: string | number | null): string {
  if (!value) return "Unknown date";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "Unknown date";
  return dt.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDomainLabel(domain?: string): string {
  switch (domain) {
    case "productivity":
      return "Work & Focus";
    case "health":
      return "Health";
    case "wellness":
      return "Wellbeing";
    case "identity":
      return "Personal";
    default:
      return "General";
  }
}

export function formatStatusLabel(status?: string, isArchived?: boolean): string {
  if (isArchived || status === "archived") return "Hidden";
  if (status === "superseded") return "Updated / Past";
  if (status === "quarantined") return "Needs your check";
  return "Active";
}

export function formatOriginLabel(source?: string): string {
  if (source === "explicit_user_statement" || source === "explicit_api") {
    return "You shared";
  }
  return "LifeOS noticed";
}

export function formatSourceKindLabel(kind?: string): string {
  switch (kind) {
    case "conversation_turn":
      return "Conversation with Aven";
    case "daily_log":
      return "Daily check-in";
    case "life_era":
      return "Life chapter";
    case "goal_event":
      return "Goal milestone";
    case "chronicle_event":
      return "Activity milestone";
    case "explicit_api":
      return "Saved directly by you";
    default:
      return "Earlier LifeOS note";
  }
}
