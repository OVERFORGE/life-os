"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import {
  Network,
  ArrowUpRight,
  Clock,
  Search,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  X,
  Tag,
  Crosshair,
  Trash2,
} from "lucide-react";
import {
  MemoryGraphPayload,
  GraphNodeItem,
  GraphEdgeItem,
  formatHumanDate,
} from "./types";
import {
  fetchGraph,
  fetchOverview,
  getGraphPositions,
  getMemoryCacheSnapshot,
  hydrateMemoryCacheFromStorage,
  makeGraphKey,
  optimisticRemoveEntity,
  prefetchDossier,
  saveGraphPositions,
  subscribeMemoryCache,
} from "./memoryClientCache";

type MapScope = "all" | "direct" | "extended";

interface SimBody {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number;
  fy?: number;
}

const KIND_STYLE: Record<string, { color: string; label: string }> = {
  person: { color: "#F5E6C8", label: "People" },
  project: { color: "#6B8E7B", label: "Projects" },
  place: { color: "#7AA2B8", label: "Places" },
  organization: { color: "#B59268", label: "Organizations" },
  org: { color: "#B59268", label: "Organizations" },
  goal: { color: "#8BB09B", label: "Goals" },
  topic: { color: "#C5C2BA", label: "Topics" },
  skill: { color: "#C5C2BA", label: "Skills" },
  habit: { color: "#6B8E7B", label: "Habits" },
  event: { color: "#7AA2B8", label: "Moments" },
  other: { color: "#9BA1A6", label: "Other" },
};

function getNodeColor(node: GraphNodeItem): string {
  if (node.displayName.trim().toLowerCase() === "me") {
    return "#D98B2B";
  }
  return getKindMeta(node.kind).color;
}

function getKindMeta(kind: string): { color: string; label: string } {
  const key = (kind || "other").toLowerCase();
  return KIND_STYLE[key] || { color: "#9BA1A6", label: key.charAt(0).toUpperCase() + key.slice(1) };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

interface FocalConnectionMapProps {
  topRightSlot?: React.ReactNode;
}

export default function FocalConnectionMap({ topRightSlot }: FocalConnectionMapProps = {}) {
  const [scope, setScope] = useState<MapScope>("all");
  const [focalId, setFocalId] = useState<string>("");
  const [includePast, setIncludePast] = useState(false);
  const initialKey = makeGraphKey("all", "", false);
  const [graph, setGraph] = useState<MemoryGraphPayload | null>(
    () => getMemoryCacheSnapshot().graphs[initialKey] || null
  );
  const [showLabels, setShowLabels] = useState(true);
  const [animateLayout, setAnimateLayout] = useState(true);
  const [showDisplayPanel, setShowDisplayPanel] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  const [hiddenKinds, setHiddenKinds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(() => !getMemoryCacheSnapshot().graphs[initialKey]);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Viewport transform (pan + zoom)
  const [zoom, setZoom] = useState(() => {
    const count = getMemoryCacheSnapshot().graphs[initialKey]?.nodes?.length || 0;
    return count > 18 ? 0.72 : count > 10 ? 0.85 : 1;
  });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(
    () => getGraphPositions(initialKey) || {}
  );

  const svgRef = useRef<SVGSVGElement | null>(null);
  const bodiesRef = useRef<Map<string, SimBody>>(new Map());
  const draggingNodeRef = useRef<string | null>(null);
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const energyRef = useRef<number>(1);
  const pointerMovedRef = useRef<boolean>(false);

  const VIEW_W = 1200;
  const VIEW_H = 740;
  const CENTER_X = VIEW_W / 2;
  const CENTER_Y = VIEW_H / 2;
  const currentGraphKey = makeGraphKey(scope, focalId, includePast);

  const loadGraph = useCallback(
    async (nextScope: MapScope, targetFocal?: string, past = includePast, force = false) => {
      const key = makeGraphKey(nextScope, targetFocal || "", past);
      const cached = getMemoryCacheSnapshot().graphs[key];
      if (cached) {
        setGraph(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      try {
        const nextGraph = await fetchGraph(nextScope, targetFocal || "", past, force);
        if (nextGraph) {
          setGraph(nextGraph);
          if (nextGraph.focalEntityId && !targetFocal) {
            setFocalId(nextGraph.focalEntityId);
          }
        }
      } catch {
        // Calm fallback
      } finally {
        setLoading(false);
      }
    },
    [includePast]
  );

  useEffect(() => {
    const unsub = subscribeMemoryCache(() => {
      const key = makeGraphKey(scope, focalId, includePast);
      const cached = getMemoryCacheSnapshot().graphs[key] || getMemoryCacheSnapshot().graphs[makeGraphKey(scope, "", includePast)];
      if (cached) setGraph(cached);
    });
    hydrateMemoryCacheFromStorage();
    void loadGraph(scope, focalId || undefined, includePast);
    return unsub;
  }, [scope, includePast, focalId, loadGraph]);

  const rawNodes = graph?.nodes || [];
  const rawEdges = graph?.edges || [];
  const available = graph?.availableEntities || [];

  const filteredNodes = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return rawNodes.filter((n) => {
      if (hiddenKinds.has((n.kind || "other").toLowerCase())) return false;
      if (q && !n.displayName.toLowerCase().includes(q) && !(n.summary || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [rawNodes, hiddenKinds, searchFilter]);

  const visibleNodeIds = useMemo(
    () => new Set(filteredNodes.map((n) => n.entityId)),
    [filteredNodes]
  );

  const filteredEdges = useMemo(() => {
    return rawEdges.filter(
      (e) => visibleNodeIds.has(e.fromEntityId) && visibleNodeIds.has(e.toEntityId)
    );
  }, [rawEdges, visibleNodeIds]);

  const bundledEdges = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        fromEntityId: string;
        toEntityId: string;
        isPast: boolean;
        labels: string[];
      }
    >();
    for (const edge of filteredEdges) {
      const a = edge.fromEntityId < edge.toEntityId ? edge.fromEntityId : edge.toEntityId;
      const b = edge.fromEntityId < edge.toEntityId ? edge.toEntityId : edge.fromEntityId;
      const isPast = Boolean(edge.validTo) || edge.lifecycleStatus === "superseded";
      const key = `${a}::${b}::${isPast ? "past" : "active"}`;
      const rawLabel = (edge.label || edge.relationType.replace(/_/g, " ")).trim();
      const existing = groups.get(key);
      if (existing) {
        if (
          rawLabel &&
          !existing.labels.some((l) => l.toLowerCase() === rawLabel.toLowerCase())
        ) {
          existing.labels.push(rawLabel);
        }
      } else {
        groups.set(key, {
          key,
          fromEntityId: a,
          toEntityId: b,
          isPast,
          labels: rawLabel ? [rawLabel] : [],
        });
      }
    }
    return Array.from(groups.values());
  }, [filteredEdges]);

  const degreeMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of filteredEdges) {
      counts.set(e.fromEntityId, (counts.get(e.fromEntityId) || 0) + 1);
      counts.set(e.toEntityId, (counts.get(e.toEntityId) || 0) + 1);
    }
    return counts;
  }, [filteredEdges]);

  const kindCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of rawNodes) {
      const k = (n.kind || "other").toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return Array.from(counts.entries());
  }, [rawNodes]);

  const stepBodies = useCallback(
    (list: SimBody[], bodies: Map<string, SimBody>, activeEnergy: number) => {
      const repulsion = 12500 + list.length * 280;
      const springLen = 210;
      const springK = 0.022;
      const gravity = 0.0075;
      const damping = 0.84;

      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = (hashSeed(a.id) - 0.5) * 2;
            dy = (hashSeed(b.id) - 0.5) * 2;
            distSq = dx * dx + dy * dy + 1;
          }
          const dist = Math.sqrt(distSq);
          const force = repulsion / Math.max(140, distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const e of filteredEdges) {
        const a = bodies.get(e.fromEntityId);
        const b = bodies.get(e.toEntityId);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const delta = (dist - springLen) * springK;
        const fx = (dx / dist) * delta;
        const fy = (dy / dist) * delta;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      for (const b of list) {
        if (b.fx !== undefined && b.fy !== undefined) {
          b.x = b.fx;
          b.y = b.fy;
          b.vx = 0;
          b.vy = 0;
          continue;
        }
        b.vx = (b.vx + (CENTER_X - b.x) * gravity) * damping;
        b.vy = (b.vy + (CENTER_Y - b.y) * gravity) * damping;
        b.x += b.vx * Math.min(1, activeEnergy + 0.25);
        b.y += b.vy * Math.min(1, activeEnergy + 0.25);
      }
    },
    [filteredEdges, CENTER_X, CENTER_Y]
  );

  // Seed & run Obsidian-style force-directed physics
  const resetLayoutPositions = useCallback(() => {
    const map = new Map<string, SimBody>();
    const count = Math.max(1, filteredNodes.length);
    filteredNodes.forEach((n, idx) => {
      const angle = (idx / count) * Math.PI * 2 + hashSeed(n.entityId) * 0.4;
      const dist = n.entityId === focalId && scope !== "all" ? 0 : 140 + hashSeed(n.displayName) * 140;
      map.set(n.entityId, {
        id: n.entityId,
        x: CENTER_X + Math.cos(angle) * dist,
        y: CENTER_Y + Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
      });
    });
    const list = Array.from(map.values());
    for (let step = 0; step < 45; step++) {
      stepBodies(list, map, 0.9);
    }
    bodiesRef.current = map;
    energyRef.current = 0.25;
    const snap: Record<string, { x: number; y: number }> = {};
    map.forEach((b, id) => {
      snap[id] = { x: b.x, y: b.y };
    });
    setPositions(snap);
    saveGraphPositions(currentGraphKey, snap);
  }, [filteredNodes, focalId, scope, CENTER_X, CENTER_Y, stepBodies, currentGraphKey]);

  useEffect(() => {
    const existing = bodiesRef.current;
    const cachedPos = getGraphPositions(currentGraphKey);
    const next = new Map<string, SimBody>();
    const count = Math.max(1, filteredNodes.length);
    let anyUnpositioned = false;
    filteredNodes.forEach((n, idx) => {
      const prev = existing.get(n.entityId);
      if (prev) {
        next.set(n.entityId, prev);
      } else if (cachedPos && cachedPos[n.entityId]) {
        next.set(n.entityId, {
          id: n.entityId,
          x: cachedPos[n.entityId].x,
          y: cachedPos[n.entityId].y,
          vx: 0,
          vy: 0,
        });
      } else {
        anyUnpositioned = true;
        const angle = (idx / count) * Math.PI * 2 + hashSeed(n.entityId) * 0.5;
        const dist = 140 + hashSeed(n.displayName) * 130;
        next.set(n.entityId, {
          id: n.entityId,
          x: CENTER_X + Math.cos(angle) * dist,
          y: CENTER_Y + Math.sin(angle) * dist,
          vx: 0,
          vy: 0,
        });
      }
    });
    if (anyUnpositioned && next.size > 0) {
      const list = Array.from(next.values());
      for (let step = 0; step < 45; step++) {
        stepBodies(list, next, 0.85);
      }
      if (count > 18) setZoom((z) => (z === 1 ? 0.72 : z));
      else if (count > 10) setZoom((z) => (z === 1 ? 0.85 : z));
    }
    bodiesRef.current = next;
    energyRef.current = anyUnpositioned ? 0.3 : 0.08;
    const snap: Record<string, { x: number; y: number }> = {};
    next.forEach((b, id) => {
      snap[id] = { x: b.x, y: b.y };
    });
    setPositions(snap);
    if (next.size > 0) {
      saveGraphPositions(currentGraphKey, snap);
    }
  }, [filteredNodes, CENTER_X, CENTER_Y, currentGraphKey, stepBodies]);

  useEffect(() => {
    if (filteredNodes.length === 0) return;
    let rafId = 0;

    const tick = () => {
      const bodies = bodiesRef.current;
      const list = Array.from(bodies.values());
      const activeEnergy = energyRef.current;

      if ((animateLayout && activeEnergy > 0.015) || draggingNodeRef.current) {
        stepBodies(list, bodies, activeEnergy);

        if (!draggingNodeRef.current) {
          energyRef.current = Math.max(0, activeEnergy * 0.98);
        }

        const snap: Record<string, { x: number; y: number }> = {};
        for (const b of list) {
          snap[b.id] = { x: b.x, y: b.y };
        }
        setPositions(snap);
        if (energyRef.current <= 0.02) {
          saveGraphPositions(currentGraphKey, snap);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [filteredNodes, animateLayout, stepBodies, currentGraphKey]);

  const activeFocusId = hoveredId || selectedId;
  const connectedToFocus = useMemo(() => {
    if (!activeFocusId) return new Set<string>();
    const set = new Set<string>([activeFocusId]);
    for (const e of filteredEdges) {
      if (e.fromEntityId === activeFocusId) set.add(e.toEntityId);
      if (e.toEntityId === activeFocusId) set.add(e.fromEntityId);
    }
    return set;
  }, [activeFocusId, filteredEdges]);

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: CENTER_X, y: CENTER_Y };
    const rect = svg.getBoundingClientRect();
    const normX = ((clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W;
    const normY = ((clientY - rect.top) / Math.max(1, rect.height)) * VIEW_H;
    return {
      x: (normX - CENTER_X - pan.x) / zoom + CENTER_X,
      y: (normY - CENTER_Y - pan.y) / zoom + CENTER_Y,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest("[data-map-item]")) return;
    pointerMovedRef.current = false;
    panningRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingNodeRef.current) {
      pointerMovedRef.current = true;
      const pt = toCanvasCoords(e.clientX, e.clientY);
      const body = bodiesRef.current.get(draggingNodeRef.current);
      if (body) {
        body.fx = pt.x;
        body.fy = pt.y;
        body.x = pt.x;
        body.y = pt.y;
        energyRef.current = 0.65;
      }
      return;
    }
    if (panningRef.current) {
      const dx = e.clientX - panningRef.current.startX;
      const dy = e.clientY - panningRef.current.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        pointerMovedRef.current = true;
      }
      const svg = svgRef.current;
      const scaleX = svg ? VIEW_W / Math.max(1, svg.getBoundingClientRect().width) : 1;
      const scaleY = svg ? VIEW_H / Math.max(1, svg.getBoundingClientRect().height) : 1;
      setPan({
        x: panningRef.current.origX + dx * scaleX,
        y: panningRef.current.origY + dy * scaleY,
      });
    }
  };

  const handleCanvasPointerUp = () => {
    if (draggingNodeRef.current) {
      const body = bodiesRef.current.get(draggingNodeRef.current);
      if (body) {
        body.fx = undefined;
        body.fy = undefined;
      }
      draggingNodeRef.current = null;
    }
    if (panningRef.current && !pointerMovedRef.current) {
      setSelectedId(null);
    }
    panningRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((z) => Math.min(2.6, Math.max(0.45, Number((z * factor).toFixed(2)))));
  };

  const selectedNode: GraphNodeItem | null = useMemo(
    () => filteredNodes.find((n) => n.entityId === selectedId) || null,
    [filteredNodes, selectedId]
  );

  const selectedEdges: GraphEdgeItem[] = useMemo(() => {
    if (!selectedNode) return [];
    return filteredEdges.filter(
      (e) =>
        e.fromEntityId === selectedNode.entityId ||
        e.toEntityId === selectedNode.entityId
    );
  }, [selectedNode, filteredEdges]);

  const dossierHref = (node: GraphNodeItem) =>
    node.kind === "project" || node.kind === "goal"
      ? `/memory/projects/${encodeURIComponent(node.entityId)}`
      : `/memory/people/${encodeURIComponent(node.entityId)}`;

  if (loading && !graph) {
    return (
      <div className="h-[calc(100vh-138px)] min-h-[640px] max-h-[900px] rounded-2xl bg-[#0B0B0C] border border-[#23242A] p-6 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="h-9 w-72 rounded-full bg-[#17171A] animate-pulse" />
          <div className="h-9 w-36 rounded-full bg-[#17171A] animate-pulse" />
        </div>
        <div className="flex-1 my-6 rounded-xl bg-[#111113]/60 animate-pulse" />
      </div>
    );
  }

  if (available.length === 0) {
    return (
      <div className="p-12 rounded-2xl bg-[#17171A] border border-[#23242A] text-center space-y-2.5 shadow-lg">
        <div className="w-11 h-11 rounded-2xl bg-[#23242A]/60 text-[#D98B2B] flex items-center justify-center mx-auto">
          <Network size={20} />
        </div>
        <h3 className="text-sm font-semibold text-[#F7F5F0]">
          No connections mapped yet
        </h3>
        <p className="text-xs text-[#9BA1A6] max-w-md mx-auto leading-relaxed">
          As you talk with Aven about people, projects, places, and goals, your interactive connection map will grow here.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-[calc(100vh-138px)] min-h-[640px] max-h-[900px] rounded-2xl bg-[#0B0B0C] border border-[#23242A] shadow-2xl select-none">
      {/* Top-Right Notched Cutout for External Stats Card (Desktop) */}
      {topRightSlot && (
        <div className="hidden md:block absolute -top-px -right-px z-20 bg-[#111113] pl-3.5 pb-3.5 rounded-bl-2xl border-l border-b border-[#23242A]">
          {/* Smooth convex outer curve at top-left of cutout */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 -left-4 w-4 h-4 rounded-tr-2xl border-t border-r border-[#23242A] shadow-[5px_-5px_0_4px_#111113]"
          />
          {/* Smooth convex outer curve at bottom-right of cutout */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-4 right-0 w-4 h-4 rounded-tr-2xl border-t border-r border-[#23242A] shadow-[5px_-5px_0_4px_#111113]"
          />
          {topRightSlot}
        </div>
      )}

      {/* Inner clipped canvas for dot-grid, ambient glow, and SVG */}
      <div className="relative w-full h-full rounded-2xl overflow-hidden">
      {/* Subtle Obsidian dot-grid & warm ambient depth */}
      <div
        className="absolute inset-0 pointer-events-none opacity-35"
        style={{
          backgroundImage: `radial-gradient(circle at 1px 1px, rgba(197, 194, 186, 0.12) 1px, transparent 0)`,
          backgroundSize: "24px 24px",
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgba(217, 139, 43, 0.03) 0%, transparent 65%)",
        }}
      />

      {/* Interactive Graph Canvas */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
        role="img"
        aria-label="Interactive personal connections map"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerLeave={handleCanvasPointerUp}
        onWheel={handleWheel}
      >
        <g
          transform={`translate(${CENTER_X + pan.x}, ${CENTER_Y + pan.y}) scale(${zoom}) translate(${-CENTER_X}, ${-CENTER_Y})`}
        >
          {/* Connection Lines (Bundled & Deduplicated) */}
          {bundledEdges.map((bundle) => {
            const fromPos = positions[bundle.fromEntityId];
            const toPos = positions[bundle.toEntityId];
            if (!fromPos || !toPos) return null;
            const isHighlighted =
              !activeFocusId ||
              bundle.fromEntityId === activeFocusId ||
              bundle.toEntityId === activeFocusId;
            const showEdgeLabel =
              Boolean(activeFocusId) &&
              (bundle.fromEntityId === activeFocusId ||
                bundle.toEntityId === activeFocusId);
            const labelText = bundle.labels.join(" · ").slice(0, 28);
            const midX = (fromPos.x + toPos.x) / 2;
            const midY = (fromPos.y + toPos.y) / 2;
            const pillW = Math.max(44, labelText.length * 5.6 + 14) / zoom;
            const pillH = 16 / zoom;

            return (
              <g key={bundle.key}>
                <line
                  x1={fromPos.x}
                  y1={fromPos.y}
                  x2={toPos.x}
                  y2={toPos.y}
                  stroke={
                    showEdgeLabel
                      ? bundle.isPast
                        ? "#85827A"
                        : "#D98B2B"
                      : bundle.isPast
                        ? "#32343D"
                        : "#4A4D58"
                  }
                  strokeOpacity={isHighlighted ? (showEdgeLabel ? 0.85 : 0.45) : 0.1}
                  strokeWidth={showEdgeLabel ? 1.8 / zoom : 1.15 / zoom}
                  strokeDasharray={bundle.isPast ? "4 4" : undefined}
                />
                {showEdgeLabel && labelText && (
                  <g className="pointer-events-none">
                    <rect
                      x={midX - pillW / 2}
                      y={midY - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={8 / zoom}
                      fill="#111113"
                      fillOpacity={0.92}
                      stroke="#23242A"
                      strokeWidth={0.8 / zoom}
                    />
                    <text
                      x={midX}
                      y={midY + 3 / zoom}
                      textAnchor="middle"
                      fill="#F5E6C8"
                      fontSize={9 / zoom}
                    >
                      {labelText}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Connection Dots */}
          {filteredNodes.map((node) => {
            const pos = positions[node.entityId];
            if (!pos) return null;
            const degree = degreeMap.get(node.entityId) || 0;
            const radius = Math.min(14, 6.5 + Math.sqrt(degree + (node.mentionCount || 1) * 0.4) * 2.1);
            const nodeColor = getNodeColor(node);
            const isSelected = selectedId === node.entityId;
            const isHovered = hoveredId === node.entityId;
            const isNeighbor = !activeFocusId || connectedToFocus.has(node.entityId);
            const showText =
              showLabels || isSelected || isHovered || zoom >= 1.25 || degree >= 2;

            return (
              <g
                key={node.entityId}
                data-map-item="true"
                transform={`translate(${pos.x}, ${pos.y})`}
                className="cursor-pointer"
                style={{ opacity: isNeighbor ? 1 : 0.18, transition: "opacity 150ms ease" }}
                onPointerEnter={() => {
                  setHoveredId(node.entityId);
                  prefetchDossier(node.entityId);
                }}
                onPointerLeave={() => setHoveredId((prev) => (prev === node.entityId ? null : prev))}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  pointerMovedRef.current = false;
                  draggingNodeRef.current = node.entityId;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!pointerMovedRef.current) {
                    setSelectedId(node.entityId);
                    prefetchDossier(node.entityId);
                  }
                }}
              >
                {(isSelected || isHovered) && (
                  <circle
                    r={radius + 6 / zoom}
                    fill={nodeColor}
                    fillOpacity={0.18}
                    stroke={nodeColor}
                    strokeOpacity={0.55}
                    strokeWidth={1 / zoom}
                  />
                )}
                <circle
                  r={radius}
                  fill={nodeColor}
                  fillOpacity={isSelected || isHovered ? 1 : 0.9}
                  stroke="#0B0B0C"
                  strokeWidth={1.6 / zoom}
                />
                {showText && (
                  <text
                    y={radius + 14 / zoom}
                    textAnchor="middle"
                    fill={isSelected || isHovered ? "#F7F5F0" : "#C5C2BA"}
                    fontSize={11 / zoom}
                    fontWeight={isSelected || isHovered ? "600" : "500"}
                    className="pointer-events-none"
                  >
                    {node.displayName.length > 20
                      ? `${node.displayName.slice(0, 18)}…`
                      : node.displayName}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Top-Left HUD: Search + Scope + Focus Picker */}
      <div className="absolute top-3.5 left-3.5 right-16 flex flex-wrap items-center gap-2 pointer-events-none">
        <div className="pointer-events-auto relative flex items-center bg-[#17171A]/90 backdrop-blur-md border border-[#23242A] rounded-full px-3 py-1.5 shadow-lg">
          <Search size={13} className="text-[#85827A] mr-2 shrink-0" />
          <input
            type="search"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Find person, project, or place..."
            aria-label="Filter connections map"
            className="bg-transparent text-xs text-[#F7F5F0] placeholder:text-[#85827A] outline-none w-44 sm:w-52"
          />
        </div>

        <div className="pointer-events-auto inline-flex items-center bg-[#17171A]/90 backdrop-blur-md border border-[#23242A] p-1 rounded-full text-xs shadow-lg">
          {(
            [
              { id: "all", label: "All" },
              { id: "direct", label: "Direct" },
              { id: "extended", label: "Extended" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setScope(opt.id)}
              className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                scope === opt.id
                  ? "bg-[#23242A] text-[#F7F5F0] font-semibold"
                  : "text-[#85827A] hover:text-[#F7F5F0]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {scope !== "all" && (
          <div className="pointer-events-auto flex items-center gap-1.5 bg-[#17171A]/90 backdrop-blur-md border border-[#23242A] rounded-full px-3 py-1 shadow-lg">
            <Crosshair size={12} className="text-[#D98B2B]" />
            <select
              aria-label="Focused entity"
              value={focalId}
              onChange={(e) => {
                const nextId = e.target.value;
                setFocalId(nextId);
                void loadGraph(scope, nextId, includePast);
              }}
              className="bg-transparent text-xs text-[#F7F5F0] outline-none cursor-pointer"
            >
              {available.map((item) => (
                <option key={item.entityId} value={item.entityId} className="bg-[#17171A]">
                  {item.displayName} ({item.kind})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Top-Right HUD: Display & Filters Toggle (sits cleanly below the Stats cutout on md+) */}
      <div
        className={`absolute right-3.5 z-20 flex flex-col items-end gap-2 pointer-events-none ${
          topRightSlot ? "top-3.5 md:top-[96px]" : "top-3.5"
        }`}
      >
        <button
          type="button"
          onClick={() => setShowDisplayPanel((v) => !v)}
          aria-label="Display and filters"
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-medium backdrop-blur-md shadow-lg transition-colors cursor-pointer ${
            showDisplayPanel
              ? "bg-[#23242A] border-[#32343D] text-[#F7F5F0]"
              : "bg-[#17171A]/90 border-[#23242A] text-[#C5C2BA] hover:text-[#F7F5F0]"
          }`}
        >
          <SlidersHorizontal size={13} />
          <span className="hidden sm:inline">Display</span>
        </button>

        {showDisplayPanel && (
          <div className="pointer-events-auto w-64 rounded-2xl bg-[#17171A]/95 backdrop-blur-xl border border-[#23242A] p-4 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase tracking-wider text-[11px] text-[#85827A] font-mono">
                DISPLAY &amp; FILTERS
              </span>
              <button
                type="button"
                onClick={() => setShowDisplayPanel(false)}
                className="text-[#85827A] hover:text-[#F7F5F0] cursor-pointer"
                aria-label="Close display panel"
              >
                <X size={13} />
              </button>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer text-[#C5C2BA]">
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={12} className="text-[#85827A]" />
                  Past connections
                </span>
                <input
                  type="checkbox"
                  checked={includePast}
                  onChange={(e) => setIncludePast(e.target.checked)}
                  className="accent-[#D98B2B]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer text-[#C5C2BA]">
                <span className="inline-flex items-center gap-1.5">
                  <Tag size={12} className="text-[#85827A]" />
                  Show labels
                </span>
                <input
                  type="checkbox"
                  checked={showLabels}
                  onChange={(e) => setShowLabels(e.target.checked)}
                  className="accent-[#D98B2B]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer text-[#C5C2BA]">
                <span>Animate layout</span>
                <input
                  type="checkbox"
                  checked={animateLayout}
                  onChange={(e) => {
                    setAnimateLayout(e.target.checked);
                    if (e.target.checked) energyRef.current = 0.8;
                  }}
                  className="accent-[#D98B2B]"
                />
              </label>
            </div>

            {kindCounts.length > 0 && (
              <div className="pt-3 border-t border-[#23242A] space-y-2">
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#85827A]">
                  CATEGORIES
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {kindCounts.map(([kindKey, cnt]) => {
                    const meta = getKindMeta(kindKey);
                    const isHidden = hiddenKinds.has(kindKey);
                    return (
                      <button
                        key={kindKey}
                        type="button"
                        onClick={() => {
                          setHiddenKinds((prev) => {
                            const next = new Set(prev);
                            if (next.has(kindKey)) next.delete(kindKey);
                            else next.add(kindKey);
                            return next;
                          });
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] transition-opacity cursor-pointer ${
                          isHidden
                            ? "bg-[#111113] border-[#23242A] text-[#66635B] opacity-55"
                            : "bg-[#111113] border-[#23242A] text-[#F7F5F0]"
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>{meta.label}</span>
                        <span className="text-[#85827A] tabular-nums">{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-Left HUD: Floating Inspector Card on Selection */}
      {selectedNode ? (
        <div className="absolute bottom-3.5 left-3.5 w-80 max-w-[calc(100%-6rem)] rounded-2xl bg-[#17171A]/95 backdrop-blur-xl border border-[#23242A] p-4 shadow-2xl space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: getKindMeta(selectedNode.kind).color }}
                />
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#85827A]">
                  {selectedNode.kind}
                </span>
              </div>
              <h3 className="text-sm font-bold text-[#F7F5F0] mt-0.5">
                {selectedNode.displayName}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Close inspector"
              className="p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A]/60 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>

          {selectedNode.summary && (
            <p className="text-xs text-[#C5C2BA] leading-relaxed line-clamp-2">
              {selectedNode.summary}
            </p>
          )}

          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {selectedEdges.length === 0 ? (
              <p className="text-[11px] text-[#85827A]">No direct links in this view.</p>
            ) : (
              selectedEdges.map((edge) => {
                const otherId =
                  edge.fromEntityId === selectedNode.entityId
                    ? edge.toEntityId
                    : edge.fromEntityId;
                const otherNode = rawNodes.find((n) => n.entityId === otherId);
                const isPast =
                  Boolean(edge.validTo) || edge.lifecycleStatus === "superseded";
                return (
                  <div
                    key={edge.edgeId}
                    className="p-2 rounded-xl bg-[#111113]/80 border border-[#23242A] text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#F7F5F0] truncate">
                        {otherNode?.displayName || otherId}
                      </p>
                      <p className="text-[#85827A] truncate">
                        {edge.label || edge.relationType.replace(/_/g, " ")} ·{" "}
                        {formatHumanDate(edge.validFrom)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full ${
                        isPast
                          ? "bg-[#23242A] text-[#85827A]"
                          : "bg-[#D98B2B]/15 text-[#D98B2B]"
                      }`}
                    >
                      {isPast ? "Past" : "Current"}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#23242A]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setFocalId(selectedNode.entityId);
                  setScope("direct");
                  void loadGraph("direct", selectedNode.entityId, includePast);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#23242A]/70 hover:bg-[#23242A] text-[11px] text-[#F7F5F0] transition-colors cursor-pointer"
              >
                <Crosshair size={11} />
                <span>Focus here</span>
              </button>
              {selectedNode.displayName.trim().toLowerCase() !== "me" && (
                <button
                  type="button"
                  onClick={async () => {
                    const targetId = selectedNode.entityId;
                    const rollback = optimisticRemoveEntity(targetId);
                    setSelectedId(null);
                    try {
                      const res = await fetch(
                        `/api/memory/entities/${encodeURIComponent(targetId)}`,
                        { method: "DELETE" }
                      );
                      if (!res.ok) {
                        rollback();
                        return;
                      }
                      void fetchOverview(true);
                    } catch {
                      rollback();
                    }
                  }}
                  aria-label={`Remove ${selectedNode.displayName}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-[11px] text-[#9BA1A6] hover:text-[#E85656] transition-colors cursor-pointer"
                >
                  <Trash2 size={11} />
                  <span>Remove</span>
                </button>
              )}
            </div>

            <Link
              href={dossierHref(selectedNode)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#D98B2B] hover:text-[#EAA13F] hover:underline"
            >
              <span>Open profile</span>
              <ArrowUpRight size={13} />
            </Link>
          </div>
        </div>
      ) : (
        <div className="absolute bottom-3.5 left-3.5 pointer-events-none bg-[#17171A]/85 backdrop-blur-md border border-[#23242A] rounded-full px-3.5 py-1.5 text-[11px] text-[#85827A]">
          {filteredNodes.length} items · {filteredEdges.length} links · Drag to explore, click any dot
        </div>
      )}

      {/* Bottom-Right HUD: Zoom & Reset Controls */}
      <div className="absolute bottom-3.5 right-3.5 flex items-center gap-1 bg-[#17171A]/90 backdrop-blur-md border border-[#23242A] rounded-full p-1 shadow-lg">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.15).toFixed(2))))}
          aria-label="Zoom in"
          className="p-1.5 rounded-full text-[#C5C2BA] hover:text-[#F7F5F0] hover:bg-[#23242A] cursor-pointer"
        >
          <ZoomIn size={14} />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.45, Number((z * 0.87).toFixed(2))))}
          aria-label="Zoom out"
          className="p-1.5 rounded-full text-[#C5C2BA] hover:text-[#F7F5F0] hover:bg-[#23242A] cursor-pointer"
        >
          <ZoomOut size={14} />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          aria-label="Fit view"
          className="p-1.5 rounded-full text-[#C5C2BA] hover:text-[#F7F5F0] hover:bg-[#23242A] cursor-pointer"
        >
          <Maximize2 size={14} />
        </button>
        <button
          type="button"
          onClick={resetLayoutPositions}
          aria-label="Reset layout"
          className="p-1.5 rounded-full text-[#C5C2BA] hover:text-[#F7F5F0] hover:bg-[#23242A] cursor-pointer"
        >
          <RotateCcw size={14} />
        </button>
      </div>
      </div>
    </div>
  );
}
