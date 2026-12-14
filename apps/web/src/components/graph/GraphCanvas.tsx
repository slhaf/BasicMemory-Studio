import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { select } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import {
  Maximize2,
  Minus,
  Pause,
  PinOff,
  Play,
  Plus,
  Share2,
} from 'lucide-react';
import type { GraphEdge, GraphNode } from '@bms/shared';
import { useI18n } from '../../i18n';
import type { ThemeMode } from '../../store/workbench';
import {
  formatRelationLabel,
  getClusterColor,
  getGraphPalette,
  getNodeClusterKey,
  getNoteTypeColor,
  hexToRgba,
  normalizeNoteType,
  prettyNodeTitle,
  type GraphLabelMode,
  type GraphLayoutMode,
} from './graphUtils';

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  centerId?: string;
  selectedId?: string | null;
  highlightQuery?: string;
  height?: number | string;
  compact?: boolean;
  theme: ThemeMode;
  layoutMode?: GraphLayoutMode;
  labelMode?: GraphLabelMode;
  repulsion?: number;
  showClusterHulls?: boolean;
  onSelectNode?: (node: GraphNode | null) => void;
  onOpenNode?: (node: GraphNode) => void;
  onExpandNode?: (node: GraphNode) => void;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  data: GraphNode;
  clusterKey: string;
  degree: number;
  radius: number;
  x: number;
  y: number;
  radialX: number;
  radialY: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  id: string;
  edge: GraphEdge;
  source: SimNode;
  target: SimNode;
  curveOffset: number;
  isSelfLoop: boolean;
  canonicalReverse: boolean;
}

interface ClusterAnchor {
  key: string;
  x: number;
  y: number;
  count: number;
}

interface ScreenBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface TooltipInfo {
  node: GraphNode;
  degree: number;
  x: number;
  y: number;
  pinned: boolean;
}

interface Point2D {
  x: number;
  y: number;
}

function deterministicAngle(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 3600) * ((Math.PI * 2) / 3600);
}

function computeNodeRadius(
  degree: number,
  isCenter: boolean,
  compact: boolean,
): number {
  if (compact) {
    const base = 5.2;
    const extra = Math.min(4.6, Math.sqrt(Math.max(0, degree)) * 1.15);
    return base + extra + (isCenter ? 2.2 : 0);
  }
  // Full mode: crisp degree-scaled radius 6px..14px
  const base = 6;
  const extra = Math.min(8, Math.sqrt(Math.max(0, degree)) * 1.9);
  return Math.min(14, base + extra) + (isCenter ? 2 : 0);
}

function matchesHighlightQuery(node: GraphNode, query: string): boolean {
  if (!query) return false;
  const q = query.toLowerCase();
  return (
    node.title.toLowerCase().includes(q) ||
    node.permalink.toLowerCase().includes(q) ||
    (node.filePath !== null && node.filePath.toLowerCase().includes(q)) ||
    node.noteType.toLowerCase().includes(q)
  );
}

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function boxesOverlap(a: ScreenBox, b: ScreenBox): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/**
 * Andrew's monotone chain 2D convex hull in counter-clockwise order.
 */
function computeConvexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 2) return points;
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Draws a smooth closed padded hull polygon using quadratic midpoint splines.
 */
function traceSmoothHullPath(ctx: CanvasRenderingContext2D, pts: Point2D[]): void {
  const n = pts.length;
  if (n < 3) return;
  const startMidX = (pts[n - 1]!.x + pts[0]!.x) * 0.5;
  const startMidY = (pts[n - 1]!.y + pts[0]!.y) * 0.5;
  ctx.beginPath();
  ctx.moveTo(startMidX, startMidY);
  for (let i = 0; i < n; i += 1) {
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  ctx.closePath();
}

export function GraphCanvas({
  nodes,
  edges,
  centerId,
  selectedId = null,
  highlightQuery = '',
  height = '100%',
  compact = false,
  theme,
  layoutMode,
  labelMode = 'smart',
  repulsion = 1,
  showClusterHulls,
  onSelectNode,
  onOpenNode,
  onExpandNode,
}: GraphCanvasProps) {
  const { pick } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const effectiveLayoutMode: GraphLayoutMode = layoutMode ?? (compact ? 'force' : 'clustered');
  const effectiveLabelMode: GraphLabelMode = labelMode;
  const effectiveRepulsion = Math.max(0.6, Math.min(1.8, repulsion));
  const effectiveShowHulls =
    showClusterHulls ?? (effectiveLayoutMode === 'clustered' && !compact);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 320,
    height: 240,
  });
  const [paused, setPaused] = useState(false);
  const [pinnedCount, setPinnedCount] = useState(0);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);

  // Mutable refs for 60fps Canvas loop without React re-render overhead
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const simNodesMapRef = useRef<Map<string, SimNode>>(new Map());
  const simNodesRef = useRef<SimNode[]>([]);
  const simLinksRef = useRef<SimLink[]>([]);
  const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());
  const clusterAnchorsRef = useRef<Map<string, ClusterAnchor>>(new Map());
  const radialGuideRingsRef = useRef<{ cx: number; cy: number; radii: number[] }>({
    cx: 0,
    cy: 0,
    radii: [],
  });
  const transformRef = useRef<ZoomTransform>(zoomIdentity);
  const zoomPercentRef = useRef(100);
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const fitAnimRafRef = useRef<number | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const pausedRef = useRef(paused);
  const hasAutoFittedRef = useRef(false);
  const lastCenterIdRef = useRef<string | undefined>(centerId);
  const lastLayoutModeRef = useRef<GraphLayoutMode>(effectiveLayoutMode);

  const dragRef = useRef<{
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
    pointerId: number | null;
    backgroundDown: boolean;
  }>({
    node: null,
    startX: 0,
    startY: 0,
    moved: false,
    pointerId: null,
    backgroundDown: false,
  });

  // Latest props accessible inside imperative canvas handlers
  const propsRef = useRef({
    centerId,
    selectedId,
    highlightQuery: highlightQuery.trim(),
    compact,
    theme,
    layoutMode: effectiveLayoutMode,
    labelMode: effectiveLabelMode,
    showClusterHulls: effectiveShowHulls,
    onSelectNode,
    onOpenNode,
    onExpandNode,
  });
  propsRef.current = {
    centerId,
    selectedId,
    highlightQuery: highlightQuery.trim(),
    compact,
    theme,
    layoutMode: effectiveLayoutMode,
    labelMode: effectiveLabelMode,
    showClusterHulls: effectiveShowHulls,
    onSelectNode,
    onOpenNode,
    onExpandNode,
  };
  pausedRef.current = paused;

  const selectedNodeObj = useMemo(() => {
    if (!selectedId) return null;
    return nodes.find((n) => n.id === selectedId) ?? null;
  }, [nodes, selectedId]);

  // Measure container via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(120, Math.floor(rect.width));
      const nextH = Math.max(120, Math.floor(rect.height));
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH },
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Core Canvas 2D draw routine
  const draw = useCallback(() => {
    rafRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height: h } = sizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const backingW = Math.round(width * dpr);
    const backingH = Math.round(h * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    const {
      centerId: activeCenterId,
      selectedId: activeSelectedId,
      highlightQuery: query,
      compact: isCompact,
      theme: activeTheme,
      layoutMode: activeLayoutMode,
      labelMode: activeLabelMode,
      showClusterHulls: activeShowHulls,
    } = propsRef.current;

    const palette = getGraphPalette(activeTheme);
    const transform = transformRef.current;
    const scale = transform.k;
    const isDark = activeTheme === 'dark';

    const simNodes = simNodesRef.current;
    const simLinks = simLinksRef.current;
    const adjacency = adjacencyRef.current;
    const hoveredId = hoveredIdRef.current;

    const focusId = hoveredId ?? activeSelectedId ?? null;
    const focusNeighbors = focusId ? adjacency.get(focusId) : undefined;

    const matchedIds = new Set<string>();
    if (query) {
      for (const sn of simNodes) {
        if (matchesHighlightQuery(sn.data, query)) {
          matchedIds.add(sn.id);
        }
      }
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Studio canvas background
    ctx.fillStyle = palette.canvasBg;
    ctx.fillRect(0, 0, width, h);

    // 2. Architectural world-space dot grid (auto-scales smoothly across zoom levels)
    let gridSpacing = isCompact ? 26 : 32;
    while (gridSpacing * scale < 14 && gridSpacing < 256) {
      gridSpacing *= 2;
    }
    const screenSpacing = gridSpacing * scale;
    if (screenSpacing >= 10) {
      const startWorldX = Math.floor(-transform.x / scale / gridSpacing) * gridSpacing;
      const endWorldX = (width - transform.x) / scale;
      const startWorldY = Math.floor(-transform.y / scale / gridSpacing) * gridSpacing;
      const endWorldY = (h - transform.y) / scale;
      const dotR = Math.min(1.4, Math.max(0.75, 0.95 * Math.sqrt(scale)));
      ctx.fillStyle = palette.gridDot;
      for (let gx = startWorldX; gx <= endWorldX; gx += gridSpacing) {
        const sx = gx * scale + transform.x;
        for (let gy = startWorldY; gy <= endWorldY; gy += gridSpacing) {
          const sy = gy * scale + transform.y;
          ctx.beginPath();
          ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Collect screen-space labels to render cleanly after restoring world transform
    const clusterLabelsToDraw: Array<{
      sx: number;
      sy: number;
      text: string;
      color: string;
      alpha: number;
    }> = [];
    const edgeLabelsToDraw: Array<{
      sx: number;
      sy: number;
      label: string;
      highlighted: boolean;
      alpha: number;
    }> = [];

    // Apply world camera transform
    ctx.save();
    ctx.translate(transform.x, transform.y);
    ctx.scale(scale, scale);

    // 3A. Concentric guide rings for radial layout
    if (activeLayoutMode === 'radial' && !isCompact && simNodes.length > 1) {
      const guides = radialGuideRingsRef.current;
      if (guides.radii.length > 0) {
        ctx.save();
        ctx.strokeStyle = palette.radialGuide;
        ctx.lineWidth = 1 / Math.max(0.5, scale);
        ctx.setLineDash([5 / Math.max(0.5, scale), 5 / Math.max(0.5, scale)]);
        for (const r of guides.radii) {
          if (r < 20) continue;
          ctx.beginPath();
          ctx.arc(guides.cx, guides.cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 3B. Soft translucent cluster hulls for clustered layout
    if (activeLayoutMode === 'clustered' && activeShowHulls && !isCompact && simNodes.length > 0) {
      const groups = new Map<string, SimNode[]>();
      for (const sn of simNodes) {
        let list = groups.get(sn.clusterKey);
        if (!list) {
          list = [];
          groups.set(sn.clusterKey, list);
        }
        list.push(sn);
      }

      if (groups.size > 1 || simNodes.length >= 4) {
        for (const [clusterKey, members] of groups.entries()) {
          const color = getClusterColor(clusterKey, palette);
          const hasFocusMember =
            focusId !== null &&
            members.some((m) => m.id === focusId || (focusNeighbors?.has(m.id) ?? false));
          const hullOpacityScale = focusId !== null ? (hasFocusMember ? 1 : 0.28) : 1;

          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const m of members) {
            if (m.x < minX) minX = m.x;
            if (m.x > maxX) maxX = m.x;
            if (m.y < minY) minY = m.y;
            if (m.y > maxY) maxY = m.y;
          }

          ctx.save();
          ctx.globalAlpha = hullOpacityScale;
          ctx.fillStyle = hexToRgba(color, isDark ? 0.065 : 0.045);
          ctx.strokeStyle = hexToRgba(color, isDark ? 0.24 : 0.18);
          ctx.lineWidth = 1.15 / Math.max(0.55, Math.sqrt(scale));

          let labelAnchorX = (minX + maxX) * 0.5;
          let labelAnchorY = minY - 40;

          if (members.length === 1) {
            const m = members[0]!;
            const r = m.radius + 32;
            ctx.beginPath();
            ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            labelAnchorX = m.x;
            labelAnchorY = m.y - r - 10;
          } else if (members.length === 2) {
            const a = members[0]!;
            const b = members[1]!;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy) || 1;
            const ux = dx / dist;
            const uy = dy / dist;
            const nx = -uy;
            const ny = ux;
            const pad = 34;
            const poly: Point2D[] = [
              { x: a.x - ux * pad + nx * pad, y: a.y - uy * pad + ny * pad },
              { x: b.x + ux * pad + nx * pad, y: b.y + uy * pad + ny * pad },
              { x: b.x + ux * pad - nx * pad, y: b.y + uy * pad - ny * pad },
              { x: a.x - ux * pad - nx * pad, y: a.y - uy * pad - ny * pad },
            ];
            traceSmoothHullPath(ctx, poly);
            ctx.fill();
            ctx.stroke();
            labelAnchorY = minY - pad - 10;
          } else {
            const hull = computeConvexHull(members.map((m) => ({ x: m.x, y: m.y })));
            let hcx = 0;
            let hcy = 0;
            for (const p of hull) {
              hcx += p.x;
              hcy += p.y;
            }
            hcx /= hull.length;
            hcy /= hull.length;
            const pad = 38;
            const expanded: Point2D[] = hull.map((p) => {
              const vx = p.x - hcx;
              const vy = p.y - hcy;
              const vLen = Math.hypot(vx, vy) || 1;
              return { x: p.x + (vx / vLen) * pad, y: p.y + (vy / vLen) * pad };
            });

            if (expanded.length >= 3) {
              traceSmoothHullPath(ctx, expanded);
              ctx.fill();
              ctx.stroke();
              let topY = Infinity;
              for (const p of expanded) {
                if (p.y < topY) topY = p.y;
              }
              labelAnchorX = hcx;
              labelAnchorY = topY - 10;
            } else {
              const r = Math.max(40, Math.hypot(maxX - minX, maxY - minY) * 0.5 + 34);
              ctx.beginPath();
              ctx.arc(hcx, hcy, r, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              labelAnchorX = hcx;
              labelAnchorY = hcy - r - 10;
            }
          }
          ctx.restore();

          // Only queue cluster heading if hull spans a reasonable screen size
          const screenSpan = Math.max((maxX - minX + 68) * scale, 36);
          if (screenSpan >= 42) {
            clusterLabelsToDraw.push({
              sx: labelAnchorX * scale + transform.x,
              sy: labelAnchorY * scale + transform.y,
              text: `${clusterKey.toUpperCase()} · ${members.length}`,
              color,
              alpha: hullOpacityScale,
            });
          }
        }
      }
    }

    // 4. Draw directed curved edges
    // Draw dimmed edges first, highlighted edges second so active pathways sit cleanly on top
    const orderedLinks =
      focusId !== null
        ? [...simLinks].sort((a, b) => {
            const aHit = a.source.id === focusId || a.target.id === focusId ? 1 : 0;
            const bHit = b.source.id === focusId || b.target.id === focusId ? 1 : 0;
            return aHit - bHit;
          })
        : simLinks;

    const showZoomEdgeLabels = focusId === null && scale >= 1.65 && !isCompact;

    for (const link of orderedLinks) {
      const src = link.source;
      const tgt = link.target;
      const isIncidentToFocus =
        focusId !== null && (src.id === focusId || tgt.id === focusId);
      const isIncidentToQuery =
        query.length > 0 &&
        matchedIds.size > 0 &&
        (matchedIds.has(src.id) || matchedIds.has(tgt.id));

      let edgeAlpha = 0.28;
      if (focusId !== null) {
        edgeAlpha = isIncidentToFocus ? 0.85 : 0.1;
      } else if (query.length > 0 && matchedIds.size > 0) {
        edgeAlpha = isIncidentToQuery ? 0.78 : 0.1;
      }

      const isResolvedEdge = link.edge.resolved && tgt.data.resolved;
      const strokeColor = isIncidentToFocus
        ? palette.edgeHighlight
        : isResolvedEdge
          ? palette.edgeDefault
          : palette.edgeUnresolved;

      ctx.save();
      ctx.globalAlpha = edgeAlpha;
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = strokeColor;
      ctx.lineWidth = (isIncidentToFocus ? 1.8 : 1.05) / Math.max(0.65, Math.sqrt(scale));
      ctx.lineCap = 'round';
      if (!isResolvedEdge) {
        ctx.setLineDash([4.5 / Math.sqrt(scale), 3.5 / Math.sqrt(scale)]);
      }

      if (link.isSelfLoop) {
        const loopR = src.radius + 11;
        const cx = src.x + loopR;
        const cy = src.y - loopR * 0.45;
        ctx.beginPath();
        ctx.arc(cx, cy, loopR * 0.72, 0, Math.PI * 2);
        ctx.stroke();

        if (isIncidentToFocus || showZoomEdgeLabels) {
          edgeLabelsToDraw.push({
            sx: (cx + loopR * 0.4) * scale + transform.x,
            sy: (cy - loopR * 0.55) * scale + transform.y,
            label: formatRelationLabel(link.edge.relationType),
            highlighted: isIncidentToFocus,
            alpha: isIncidentToFocus ? 1 : 0.8,
          });
        }
        ctx.restore();
        continue;
      }

      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) {
        ctx.restore();
        continue;
      }

      const ux = dx / dist;
      const uy = dy / dist;
      const arrowLen = (isCompact ? 5.2 : 6.4) / Math.max(0.75, Math.sqrt(scale));
      const arrowHalfW = arrowLen * 0.42;

      // Compute perpendicular normal in canonical pair orientation for clean organic arcs
      const canonUx = link.canonicalReverse ? -ux : ux;
      const canonUy = link.canonicalReverse ? -uy : uy;
      const nx = -canonUy;
      const ny = canonUx;
      const offsetPx = link.curveOffset * Math.min(42, Math.max(12, dist * 0.18));
      const ctrlX = (src.x + tgt.x) * 0.5 + nx * offsetPx;
      const ctrlY = (src.y + tgt.y) * 0.5 + ny * offsetPx;

      const sdx = ctrlX - src.x;
      const sdy = ctrlY - src.y;
      const sDist = Math.hypot(sdx, sdy) || 1;
      const startPad = src.radius + 2.2;
      const endPad = tgt.radius + 3.0;
      if (dist <= startPad + endPad + 2) {
        ctx.restore();
        continue;
      }

      const startX = src.x + (sdx / sDist) * startPad;
      const startY = src.y + (sdy / sDist) * startPad;

      const tdx = tgt.x - ctrlX;
      const tdy = tgt.y - ctrlY;
      const tDist = Math.hypot(tdx, tdy) || 1;
      const tux = tdx / tDist;
      const tuy = tdy / tDist;

      const tipX = tgt.x - tux * endPad;
      const tipY = tgt.y - tuy * endPad;
      const curveEndX = tipX - tux * (arrowLen * 0.6);
      const curveEndY = tipY - tuy * (arrowLen * 0.6);

      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curveEndX, curveEndY);
      ctx.stroke();

      // Sleek tapered arrowhead aligned to curve tangent
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(
        tipX - tux * arrowLen + tuy * arrowHalfW,
        tipY - tuy * arrowLen - tux * arrowHalfW,
      );
      ctx.lineTo(
        tipX - tux * (arrowLen * 0.78),
        tipY - tuy * (arrowLen * 0.78),
      );
      ctx.lineTo(
        tipX - tux * arrowLen - tuy * arrowHalfW,
        tipY - tuy * arrowLen + tux * arrowHalfW,
      );
      ctx.closePath();
      ctx.fill();

      if (isIncidentToFocus || showZoomEdgeLabels) {
        const midX = 0.25 * startX + 0.5 * ctrlX + 0.25 * tipX;
        const midY = 0.25 * startY + 0.5 * ctrlY + 0.25 * tipY;
        edgeLabelsToDraw.push({
          sx: midX * scale + transform.x,
          sy: midY * scale + transform.y,
          label: formatRelationLabel(link.edge.relationType),
          highlighted: isIncidentToFocus,
          alpha: isIncidentToFocus ? 1 : 0.85,
        });
      }
      ctx.restore();
    }

    // 5. Draw nodes (sorted so focused / high-degree nodes render crisply on top)
    const orderedNodes = [...simNodes].sort((a, b) => {
      const aPri =
        (hoveredId === a.id ? 4 : 0) +
        (activeSelectedId === a.id ? 3 : 0) +
        (activeCenterId === a.id ? 2 : 0);
      const bPri =
        (hoveredId === b.id ? 4 : 0) +
        (activeSelectedId === b.id ? 3 : 0) +
        (activeCenterId === b.id ? 2 : 0);
      if (aPri !== bPri) return aPri - bPri;
      return a.degree - b.degree;
    });

    for (const sn of orderedNodes) {
      const isCenter = activeCenterId !== undefined && sn.id === activeCenterId;
      const isSelected = activeSelectedId !== null && sn.id === activeSelectedId;
      const isHovered = hoveredId === sn.id;
      const isNeighbor = focusNeighbors?.has(sn.id) ?? false;
      const isQueryMatch = matchedIds.has(sn.id);
      const isHub = sn.degree >= 4;

      let nodeAlpha = 1;
      if (focusId !== null) {
        nodeAlpha = sn.id === focusId || isNeighbor ? 1 : 0.12;
      } else if (query.length > 0 && matchedIds.size > 0) {
        nodeAlpha = isQueryMatch ? 1 : 0.16;
      }

      const color = getNoteTypeColor(sn.data.noteType, sn.data.resolved, palette);

      ctx.save();
      ctx.globalAlpha = nodeAlpha;

      // Subtle soft glow on hubs / center / selected / hovered
      if ((isHub || isCenter || isSelected || isHovered) && sn.data.resolved) {
        const glowRadius = sn.radius + (isHovered || isSelected || isCenter ? 8.5 : 5.5);
        const glowColor = isCenter ? palette.centerHalo : color;
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, glowRadius, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(
          glowColor,
          isHovered || isSelected || isCenter ? (isDark ? 0.24 : 0.17) : isDark ? 0.13 : 0.09,
        );
        ctx.fill();
      }

      // Center node accent ring
      if (isCenter) {
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, sn.radius + 3.6, 0, Math.PI * 2);
        ctx.strokeStyle = palette.centerHalo;
        ctx.lineWidth = 1.9 / Math.max(0.75, Math.sqrt(scale));
        ctx.stroke();
      }

      // Search query match ring
      if (isQueryMatch && !isCenter) {
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, sn.radius + 3.6, 0, Math.PI * 2);
        ctx.strokeStyle = palette.matchRing;
        ctx.lineWidth = 1.8 / Math.max(0.75, Math.sqrt(scale));
        ctx.stroke();
      }

      // Selected / hovered crisp halo ring
      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, sn.radius + (isCenter ? 6 : 3.4), 0, Math.PI * 2);
        ctx.strokeStyle = isSelected ? palette.selectedRing : palette.centerHalo;
        ctx.lineWidth = (isSelected ? 1.85 : 1.55) / Math.max(0.75, Math.sqrt(scale));
        ctx.stroke();
      }

      // Node body: dashed hollow ring for unresolved, crisp filled disc with 2px canvas separator for resolved
      ctx.beginPath();
      ctx.arc(sn.x, sn.y, sn.radius, 0, Math.PI * 2);
      if (!sn.data.resolved) {
        ctx.fillStyle = palette.canvasBg;
        ctx.fill();
        ctx.setLineDash([3, 2.5]);
        ctx.strokeStyle = palette.nodeUnresolvedStroke;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = palette.nodeStroke;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Subtle inner pin indicator when dragged & pinned
      if (sn.fx != null && sn.fy != null && sn.data.resolved) {
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, Math.max(1.5, sn.radius * 0.25), 0, Math.PI * 2);
        ctx.fillStyle = palette.canvasBg;
        ctx.fill();
      }

      ctx.restore();
    }

    // Restore back to crisp CSS screen-pixel coordinates for all text overlays
    ctx.restore();

    // 6. Screen-space Cluster Hull Titles
    if (clusterLabelsToDraw.length > 0) {
      ctx.save();
      ctx.font = '600 10px "Inter", "IBM Plex Sans", -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const cl of clusterLabelsToDraw) {
        if (cl.sx < -120 || cl.sx > width + 120 || cl.sy < -40 || cl.sy > h + 40) {
          continue;
        }
        const textW = ctx.measureText(cl.text).width;
        const padX = 7;
        const pillH = 18;
        const pillW = textW + padX * 2;
        const px = cl.sx - pillW * 0.5;
        const py = cl.sy - pillH * 0.5;

        ctx.save();
        ctx.globalAlpha = cl.alpha * 0.92;
        ctx.fillStyle = isDark ? 'rgba(18, 20, 26, 0.72)' : 'rgba(255, 255, 255, 0.76)';
        ctx.strokeStyle = hexToRgba(cl.color, isDark ? 0.28 : 0.22);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, 999);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = hexToRgba(cl.color, isDark ? 0.92 : 0.88);
        ctx.fillText(cl.text, cl.sx, cl.sy + 0.4);
        ctx.restore();
      }
      ctx.restore();
    }

    // 7. Screen-space Relation Badges (collision-culled)
    if (edgeLabelsToDraw.length > 0) {
      const placedEdgeBoxes: ScreenBox[] = [];
      ctx.save();
      ctx.font = '500 9.5px "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const item of edgeLabelsToDraw) {
        if (item.sx < -80 || item.sx > width + 80 || item.sy < -30 || item.sy > h + 30) {
          continue;
        }
        const label = truncateLabel(item.label, 20);
        const textW = ctx.measureText(label).width;
        const padX = 5.5;
        const pillW = textW + padX * 2;
        const pillH = 16;
        const px = item.sx - pillW * 0.5;
        const py = item.sy - pillH * 0.5;

        const box: ScreenBox = {
          x1: px - 3,
          y1: py - 3,
          x2: px + pillW + 3,
          y2: py + pillH + 3,
        };
        if (placedEdgeBoxes.some((existing) => boxesOverlap(existing, box))) {
          continue;
        }
        placedEdgeBoxes.push(box);

        ctx.save();
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = palette.edgeLabelBg;
        ctx.strokeStyle = item.highlighted
          ? hexToRgba(palette.edgeHighlight, 0.38)
          : palette.edgeLabelBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = item.highlighted ? palette.edgeHighlight : palette.edgeLabelText;
        ctx.fillText(label, item.sx, item.sy + 0.3);
        ctx.restore();
      }
      ctx.restore();
    }

    // 8. Screen-space Node Labels with Priority-Ordered AABB Collision Culling
    interface LabelCandidate {
      node: SimNode;
      priority: number;
      forced: boolean;
      emphasized: boolean;
      alpha: number;
      isCenter: boolean;
      isSelected: boolean;
      isHovered: boolean;
      isQueryMatch: boolean;
    }

    const candidates: LabelCandidate[] = [];
    for (const sn of simNodes) {
      const isCenter = activeCenterId !== undefined && sn.id === activeCenterId;
      const isSelected = activeSelectedId !== null && sn.id === activeSelectedId;
      const isHovered = hoveredId === sn.id;
      const isNeighbor = focusNeighbors?.has(sn.id) ?? false;
      const isQueryMatch = matchedIds.has(sn.id);

      const isFocusGroup = isHovered || isSelected || isCenter || isQueryMatch || (focusId !== null && isNeighbor);

      if (activeLabelMode === 'hover' && !isFocusGroup) {
        continue;
      }

      let alpha = 1;
      if (focusId !== null) {
        alpha = sn.id === focusId || isNeighbor ? 1 : 0.14;
      } else if (query.length > 0 && matchedIds.size > 0) {
        alpha = isQueryMatch ? 1 : 0.16;
      }

      // Skip heavily dimmed labels during focus in smart mode so spotlight is effortless
      if (activeLabelMode === 'smart' && focusId !== null && alpha < 0.2) {
        continue;
      }

      let priority = sn.degree * 10 + (sn.data.resolved ? 4 : 0);
      if (isHovered) priority = 5000;
      else if (isSelected) priority = 4500;
      else if (isCenter) priority = 4200;
      else if (isQueryMatch) priority = 3600;
      else if (focusId !== null && isNeighbor) priority = 2000 + sn.degree * 10;

      candidates.push({
        node: sn,
        priority,
        forced: isHovered || isSelected || isCenter,
        emphasized: isHovered || isSelected || isCenter || isQueryMatch,
        alpha,
        isCenter,
        isSelected,
        isHovered,
        isQueryMatch,
      });
    }

    candidates.sort((a, b) => b.priority - a.priority);

    const placedLabelBoxes: ScreenBox[] = [];
    const acceptedLabels: Array<{
      cand: LabelCandidate;
      label: string;
      sx: number;
      pillX: number;
      pillY: number;
      pillW: number;
      pillH: number;
      fontSize: number;
    }> = [];

    const baseFontSize = isCompact ? 10.5 : 11.2;
    const collisionPad = 6;

    for (const cand of candidates) {
      const sn = cand.node;
      const sx = sn.x * scale + transform.x;
      const sy = sn.y * scale + transform.y;
      if (sx < -140 || sx > width + 140 || sy < -60 || sy > h + 60) {
        continue;
      }

      const fontSize = cand.emphasized ? baseFontSize + 0.5 : baseFontSize;
      ctx.font = `${cand.emphasized ? 600 : 500} ${fontSize}px "Inter", "IBM Plex Sans", "Noto Sans SC", -apple-system, sans-serif`;

      const label = truncateLabel(prettyNodeTitle(sn.data.title || sn.id), 22);
      const textW = ctx.measureText(label).width;
      const padX = isCompact ? 5.5 : 7;
      const padY = isCompact ? 2.5 : 3;
      const pillW = textW + padX * 2;
      const pillH = fontSize + padY * 2;

      const screenR = sn.radius * scale;
      const offsetBelow = Math.max(4, screenR) + (cand.emphasized ? 7 : 5);
      const pillX = sx - pillW * 0.5;
      const pillY = sy + offsetBelow;

      const testBox: ScreenBox = {
        x1: pillX - collisionPad,
        y1: pillY - collisionPad,
        x2: pillX + pillW + collisionPad,
        y2: pillY + pillH + collisionPad,
      };

      if (activeLabelMode === 'smart' && !cand.forced) {
        if (placedLabelBoxes.some((b) => boxesOverlap(b, testBox))) {
          continue;
        }
      }

      placedLabelBoxes.push(testBox);
      acceptedLabels.push({
        cand,
        label,
        sx,
        pillX,
        pillY,
        pillW,
        pillH,
        fontSize,
      });
    }

    // Render from lowest priority to highest so hovered/selected/center pills always sit on top
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = acceptedLabels.length - 1; i >= 0; i -= 1) {
      const item = acceptedLabels[i]!;
      const { cand, label, sx, pillX, pillY, pillW, pillH, fontSize } = item;

      ctx.save();
      ctx.globalAlpha = cand.alpha;

      // Crisp frosted pill
      if (cand.emphasized) {
        ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(15, 23, 42, 0.12)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
      }

      ctx.fillStyle = cand.emphasized
        ? isDark
          ? 'rgba(24, 27, 35, 0.96)'
          : 'rgba(255, 255, 255, 0.96)'
        : palette.nodeLabelBg;
      ctx.strokeStyle =
        cand.isHovered || cand.isCenter
          ? hexToRgba(palette.centerHalo, 0.55)
          : cand.isSelected
            ? hexToRgba(palette.selectedRing, 0.45)
            : cand.isQueryMatch
              ? hexToRgba(palette.matchRing, 0.65)
              : palette.nodeLabelBorder;
      ctx.lineWidth = cand.emphasized ? 1.15 : 1;

      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();

      ctx.font = `${cand.emphasized ? 600 : 500} ${fontSize}px "Inter", "IBM Plex Sans", "Noto Sans SC", -apple-system, sans-serif`;
      ctx.fillStyle = palette.nodeLabelText;
      ctx.fillText(label, sx, pillY + pillH * 0.5 + 0.4);
      ctx.restore();
    }

    ctx.restore();
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(draw);
  }, [draw]);

  // Fit graph bounding box smoothly into viewport
  const fitView = useCallback(
    (animate = true) => {
      const canvas = canvasRef.current;
      const zb = zoomBehaviorRef.current;
      const simNodes = simNodesRef.current;
      if (!canvas || !zb || simNodes.length === 0) return;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of simNodes) {
        const pad = n.radius + (compact ? 18 : 48);
        if (n.x - pad < minX) minX = n.x - pad;
        if (n.x + pad > maxX) maxX = n.x + pad;
        if (n.y - pad < minY) minY = n.y - pad;
        if (n.y + pad > maxY) maxY = n.y + pad;
      }

      const { width: viewW, height: viewH } = sizeRef.current;
      const graphW = Math.max(80, maxX - minX);
      const graphH = Math.max(80, maxY - minY);
      // Reserve comfortable breathing room for floating top/bottom HUD in full mode
      const padX = compact ? 28 : 68;
      const padTop = compact ? 28 : 82;
      const padBottom = compact ? 28 : 74;
      const availW = Math.max(80, viewW - padX * 2);
      const availH = Math.max(80, viewH - padTop - padBottom);
      const targetScale = Math.min(
        compact ? 1.45 : 1.5,
        Math.max(0.2, Math.min(availW / graphW, availH / graphH)),
      );
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const centerScreenY = padTop + availH * 0.5;
      const tx = viewW * 0.5 - cx * targetScale;
      const ty = centerScreenY - cy * targetScale;
      const nextTransform = zoomIdentity.translate(tx, ty).scale(targetScale);

      if (fitAnimRafRef.current !== null) {
        window.cancelAnimationFrame(fitAnimRafRef.current);
        fitAnimRafRef.current = null;
      }

      const sel = select(canvas);
      if (animate) {
        const start = transformRef.current;
        const startTime = performance.now();
        const duration = 260;
        const step = (now: number) => {
          if (canvasRef.current !== canvas) {
            fitAnimRafRef.current = null;
            return;
          }
          const t = Math.min(1, (now - startTime) / duration);
          const ease = 1 - (1 - t) ** 3;
          const k = start.k + (nextTransform.k - start.k) * ease;
          const x = start.x + (nextTransform.x - start.x) * ease;
          const y = start.y + (nextTransform.y - start.y) * ease;
          zb.transform(sel, zoomIdentity.translate(x, y).scale(k));
          if (t < 1) {
            fitAnimRafRef.current = window.requestAnimationFrame(step);
          } else {
            fitAnimRafRef.current = null;
          }
        };
        fitAnimRafRef.current = window.requestAnimationFrame(step);
      } else {
        zb.transform(sel, nextTransform);
      }
    },
    [compact],
  );

  // Hit test a point in canvas CSS pixel coordinates
  const hitTestNode = useCallback((clientX: number, clientY: number): SimNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const [wx, wy] = transformRef.current.invert([mx, my]);
    const scale = transformRef.current.k;
    const hitSlop = Math.max(4.5, 5.5 / Math.max(0.6, scale));

    const simNodes = simNodesRef.current;
    for (let i = simNodes.length - 1; i >= 0; i -= 1) {
      const sn = simNodes[i];
      if (!sn) continue;
      const dx = wx - sn.x;
      const dy = wy - sn.y;
      const r = sn.radius + hitSlop;
      if (dx * dx + dy * dy <= r * r) {
        return sn;
      }
    }
    return null;
  }, []);

  // Build / update layout simulation when graph data, layoutMode, or repulsion changes
  useEffect(() => {
    const prevMap = simNodesMapRef.current;
    const nextMap = new Map<string, SimNode>();

    const layoutModeChanged = lastLayoutModeRef.current !== effectiveLayoutMode;
    lastLayoutModeRef.current = effectiveLayoutMode;

    if (nodes.length === 0 || lastCenterIdRef.current !== centerId) {
      hasAutoFittedRef.current = false;
      lastCenterIdRef.current = centerId;
    }

    // Count degrees & build adjacency strictly from supplied nodes & edges
    const validNodeIds = new Set(nodes.map((n) => n.id));
    const degreeById = new Map<string, number>();
    const adjacency = new Map<string, Set<string>>();
    const validEdges: GraphEdge[] = [];

    for (const edge of edges) {
      if (!validNodeIds.has(edge.source) || !validNodeIds.has(edge.target)) {
        continue;
      }
      validEdges.push(edge);
      degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1);
      degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1);
      let sSet = adjacency.get(edge.source);
      if (!sSet) {
        sSet = new Set();
        adjacency.set(edge.source, sSet);
      }
      sSet.add(edge.target);
      let tSet = adjacency.get(edge.target);
      if (!tSet) {
        tSet = new Set();
        adjacency.set(edge.target, tSet);
      }
      tSet.add(edge.source);
    }

    const cx = sizeRef.current.width * 0.5;
    const cy = sizeRef.current.height * 0.5;
    const nodeCount = nodes.length;

    // 1. Pre-compute cluster anchors arranged cleanly on a spacious circle
    const clusterGroups = new Map<string, GraphNode[]>();
    for (const n of nodes) {
      const key = getNodeClusterKey(n);
      let arr = clusterGroups.get(key);
      if (!arr) {
        arr = [];
        clusterGroups.set(key, arr);
      }
      arr.push(n);
    }
    const sortedClusters = Array.from(clusterGroups.entries()).sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    );
    const clusterAnchors = new Map<string, ClusterAnchor>();
    const clusterCount = sortedClusters.length;
    if (clusterCount === 1 && sortedClusters[0]) {
      const [key, list] = sortedClusters[0];
      clusterAnchors.set(key, { key, x: cx, y: cy, count: list.length });
    } else if (clusterCount > 1) {
      const orbitBase =
        Math.max(210, Math.sqrt(Math.max(1, nodeCount)) * 48, clusterCount * 58) *
        effectiveRepulsion;
      for (let i = 0; i < clusterCount; i += 1) {
        const [key, list] = sortedClusters[i]!;
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / clusterCount;
        // Slight horizontal aspect ratio to frame nicely in widescreen studio viewports
        const ax = cx + Math.cos(angle) * orbitBase * 1.15;
        const ay = cy + Math.sin(angle) * orbitBase * 0.9;
        clusterAnchors.set(key, { key, x: ax, y: ay, count: list.length });
      }
    }
    clusterAnchorsRef.current = clusterAnchors;

    // 2. Build or update SimNodes
    let addedNewNodes = 0;
    const clusterLocalIndex = new Map<string, number>();

    for (const node of nodes) {
      const degree = degreeById.get(node.id) ?? 0;
      const isCenter = centerId !== undefined && node.id === centerId;
      const radius = computeNodeRadius(degree, isCenter, compact);
      const clusterKey = getNodeClusterKey(node);
      const prev = prevMap.get(node.id);

      if (prev) {
        prev.data = node;
        prev.clusterKey = clusterKey;
        prev.degree = degree;
        prev.radius = radius;
        // Release pinned positions when user explicitly switches layout modes
        if (layoutModeChanged) {
          prev.fx = null;
          prev.fy = null;
        }
        nextMap.set(node.id, prev);
      } else {
        addedNewNodes += 1;
        let spawnX = cx;
        let spawnY = cy;

        if (effectiveLayoutMode === 'clustered' && !compact) {
          const anchor = clusterAnchors.get(clusterKey);
          const idx = clusterLocalIndex.get(clusterKey) ?? 0;
          clusterLocalIndex.set(clusterKey, idx + 1);
          const spiralAngle = idx * 2.39996; // Golden angle
          const spiralR = Math.sqrt(idx + 1) * 32 * effectiveRepulsion;
          spawnX = (anchor?.x ?? cx) + Math.cos(spiralAngle) * spiralR;
          spawnY = (anchor?.y ?? cy) + Math.sin(spiralAngle) * spiralR;
        } else {
          const neighbors = adjacency.get(node.id);
          let anchored = false;
          if (neighbors) {
            for (const nbId of neighbors) {
              const nb = prevMap.get(nbId);
              if (nb) {
                const angle = deterministicAngle(node.id);
                const dist = compact ? 54 : 96 * effectiveRepulsion;
                spawnX = nb.x + Math.cos(angle) * dist;
                spawnY = nb.y + Math.sin(angle) * dist;
                anchored = true;
                break;
              }
            }
          }
          if (!anchored && !isCenter) {
            const angle = deterministicAngle(node.id);
            const ring =
              (compact ? 48 : 110 * effectiveRepulsion) +
              (node.depth ?? 1) * (compact ? 26 : 52 * effectiveRepulsion);
            spawnX = cx + Math.cos(angle) * ring;
            spawnY = cy + Math.sin(angle) * ring;
          }
        }

        nextMap.set(node.id, {
          id: node.id,
          data: node,
          clusterKey,
          degree,
          radius,
          x: spawnX,
          y: spawnY,
          radialX: spawnX,
          radialY: spawnY,
        });
      }
    }

    const nextNodes = Array.from(nextMap.values());

    // 3. Compute deterministic concentric rings for Radial layout
    const guideRadii: number[] = [];
    if (effectiveLayoutMode === 'radial' && nextNodes.length > 0) {
      const sortedByImportance = [...nextNodes].sort((a, b) => {
        const aCenter = centerId !== undefined && a.id === centerId ? 1 : 0;
        const bCenter = centerId !== undefined && b.id === centerId ? 1 : 0;
        if (aCenter !== bCenter) return bCenter - aCenter;
        if (b.degree !== a.degree) return b.degree - a.degree;
        return a.clusterKey.localeCompare(b.clusterKey) || a.id.localeCompare(b.id);
      });

      const rings: SimNode[][] = [];
      if (sortedByImportance.length === 1) {
        rings.push(sortedByImportance);
      } else {
        const hubCount =
          centerId !== undefined
            ? 1
            : Math.min(6, Math.max(1, Math.round(sortedByImportance.length * 0.14)));
        const hubs = sortedByImportance.slice(0, hubCount);
        const hubIds = new Set(hubs.map((h) => h.id));
        const rest = sortedByImportance.slice(hubCount);

        const middle: SimNode[] = [];
        const outer: SimNode[] = [];
        for (const n of rest) {
          const nbs = adjacency.get(n.id);
          const touchesHub = nbs ? Array.from(nbs).some((id) => hubIds.has(id)) : false;
          if (touchesHub || n.degree >= 2) {
            middle.push(n);
          } else {
            outer.push(n);
          }
        }

        rings.push(hubs);
        if (middle.length > 26) {
          const splitAt = Math.ceil(middle.length * 0.45);
          rings.push(middle.slice(0, splitAt));
          rings.push(middle.slice(splitAt));
        } else if (middle.length > 0) {
          rings.push(middle);
        }
        if (outer.length > 0) {
          rings.push(outer);
        }
      }

      // Assign angles grouped by cluster so intra-cluster edges stay short and clean
      const nodeAngleMap = new Map<string, number>();
      let prevR = 0;

      for (let rIdx = 0; rIdx < rings.length; rIdx += 1) {
        const ringNodes = rings[rIdx]!;
        if (ringNodes.length === 0) continue;

        if (rIdx === 0 && ringNodes.length === 1) {
          const single = ringNodes[0]!;
          single.radialX = cx;
          single.radialY = cy;
          nodeAngleMap.set(single.id, 0);
          if (layoutModeChanged || !hasAutoFittedRef.current) {
            single.x = cx;
            single.y = cy;
          }
          prevR = 0;
          continue;
        }

        // Order nodes in ring by cluster key (and neighbor angle for outer rings to cut crossings)
        ringNodes.sort((a, b) => {
          const cCmp = a.clusterKey.localeCompare(b.clusterKey);
          if (cCmp !== 0) return cCmp;
          if (rIdx > 0) {
            const getAvgNbAngle = (node: SimNode): number => {
              const nbs = adjacency.get(node.id);
              if (!nbs) return deterministicAngle(node.id);
              let sum = 0;
              let cnt = 0;
              for (const nbId of nbs) {
                const ang = nodeAngleMap.get(nbId);
                if (ang !== undefined) {
                  sum += ang;
                  cnt += 1;
                }
              }
              return cnt > 0 ? sum / cnt : deterministicAngle(node.id);
            };
            const diff = getAvgNbAngle(a) - getAvgNbAngle(b);
            if (Math.abs(diff) > 0.001) return diff;
          }
          return b.degree - a.degree || a.id.localeCompare(b.id);
        });

        const minArcSpacing = (compact ? 42 : 76) * effectiveRepulsion;
        const minCircumferenceR = (ringNodes.length * minArcSpacing) / (Math.PI * 2);
        const stepR = (rIdx === 0 ? 96 : 148) * effectiveRepulsion;
        const ringR = Math.max(prevR + stepR, minCircumferenceR);
        prevR = ringR;
        guideRadii.push(ringR);

        const startAngle = -Math.PI / 2 + (rIdx % 2 === 1 ? Math.PI / Math.max(4, ringNodes.length) : 0);
        for (let i = 0; i < ringNodes.length; i += 1) {
          const n = ringNodes[i]!;
          const angle = startAngle + (i * Math.PI * 2) / ringNodes.length;
          nodeAngleMap.set(n.id, angle);
          n.radialX = cx + Math.cos(angle) * ringR;
          n.radialY = cy + Math.sin(angle) * ringR;
          if ((layoutModeChanged || !hasAutoFittedRef.current) && n.fx == null && n.fy == null) {
            n.x = n.radialX;
            n.y = n.radialY;
          }
        }
      }
    }
    radialGuideRingsRef.current = { cx, cy, radii: guideRadii };

    // If switching TO clustered mode, gently seed unpinned nodes near their cluster anchor
    if (layoutModeChanged && effectiveLayoutMode === 'clustered' && !compact) {
      const idxMap = new Map<string, number>();
      for (const n of nextNodes) {
        if (n.fx != null && n.fy != null) continue;
        const anchor = clusterAnchors.get(n.clusterKey);
        if (!anchor) continue;
        const idx = idxMap.get(n.clusterKey) ?? 0;
        idxMap.set(n.clusterKey, idx + 1);
        const a = idx * 2.39996;
        const r = Math.sqrt(idx + 1) * 30 * effectiveRepulsion;
        n.x = anchor.x + Math.cos(a) * r;
        n.y = anchor.y + Math.sin(a) * r;
      }
    }

    // 4. Group edges by undirected pair for graceful organic quadratic curves
    const pairGroups = new Map<string, GraphEdge[]>();
    for (const edge of validEdges) {
      const pairKey =
        edge.source < edge.target
          ? `${edge.source}|||${edge.target}`
          : `${edge.target}|||${edge.source}`;
      let group = pairGroups.get(pairKey);
      if (!group) {
        group = [];
        pairGroups.set(pairKey, group);
      }
      group.push(edge);
    }

    const simLinks: SimLink[] = [];
    for (const group of pairGroups.values()) {
      const count = group.length;
      for (let i = 0; i < count; i += 1) {
        const edge = group[i];
        if (!edge) continue;
        const src = nextMap.get(edge.source);
        const tgt = nextMap.get(edge.target);
        if (!src || !tgt) continue;
        const isSelfLoop = src.id === tgt.id;
        // Single edges get a gentle organic arc (0.2); parallel edges bow cleanly apart
        const curveOffset = isSelfLoop
          ? 0
          : count === 1
            ? 0.2
            : (i - (count - 1) * 0.5) * 1.05;
        simLinks.push({
          id: edge.id,
          edge,
          source: src,
          target: tgt,
          curveOffset,
          isSelfLoop,
          canonicalReverse: edge.source > edge.target,
        });
      }
    }

    simNodesMapRef.current = nextMap;
    simNodesRef.current = nextNodes;
    simLinksRef.current = simLinks;
    adjacencyRef.current = adjacency;

    let pinned = 0;
    for (const n of nextNodes) {
      if (n.fx != null && n.fy != null) pinned += 1;
    }
    setPinnedCount(pinned);

    if (simRef.current) {
      simRef.current.stop();
    }

    // 5. Configure physics simulation per layout mode
    const simulation = forceSimulation<SimNode, SimLink>(nextNodes)
      .alphaDecay(0.036)
      .velocityDecay(0.4);

    if (effectiveLayoutMode === 'radial') {
      // Calm deterministic rings with collision-only relaxation
      simulation
        .force('x', forceX<SimNode>((d) => d.radialX).strength(0.55))
        .force('y', forceY<SimNode>((d) => d.radialY).strength(0.55))
        .force(
          'collide',
          forceCollide<SimNode>((d) => d.radius + (compact ? 14 : 26 * Math.sqrt(effectiveRepulsion))).iterations(3),
        );
    } else if (effectiveLayoutMode === 'clustered' && !compact) {
      const baseLinkDist = 125 * effectiveRepulsion;
      simulation
        .force(
          'link',
          forceLink<SimNode, SimLink>(simLinks)
            .id((d) => d.id)
            .distance((l) => {
              if (l.isSelfLoop) return 28;
              const sameCluster = l.source.clusterKey === l.target.clusterKey;
              return sameCluster ? baseLinkDist * 0.82 : baseLinkDist * 1.45;
            })
            .strength((l) => {
              if (l.isSelfLoop) return 0.1;
              const sameCluster = l.source.clusterKey === l.target.clusterKey;
              if (!l.edge.resolved) return sameCluster ? 0.22 : 0.05;
              return sameCluster ? 0.38 : 0.08;
            }),
        )
        .force(
          'charge',
          forceManyBody<SimNode>()
            .strength(-480 * effectiveRepulsion)
            .distanceMax(680 * effectiveRepulsion),
        )
        .force(
          'clusterX',
          forceX<SimNode>((d) => clusterAnchors.get(d.clusterKey)?.x ?? cx).strength(0.22),
        )
        .force(
          'clusterY',
          forceY<SimNode>((d) => clusterAnchors.get(d.clusterKey)?.y ?? cy).strength(0.22),
        )
        .force(
          'collide',
          forceCollide<SimNode>((d) => d.radius + 32 * Math.sqrt(effectiveRepulsion)).iterations(3),
        );
    } else {
      // Spacious organic force layout (or tidy compact force layout for ContextInspector)
      const chargeStrength = compact ? -260 : -480 * effectiveRepulsion;
      const linkDist = compact ? 80 : 125 * effectiveRepulsion;
      const collidePad = compact ? 18 : 32 * Math.sqrt(effectiveRepulsion);

      simulation
        .force(
          'link',
          forceLink<SimNode, SimLink>(simLinks)
            .id((d) => d.id)
            .distance((l) => (l.isSelfLoop ? 26 : linkDist))
            .strength((l) => (l.edge.resolved ? (compact ? 0.45 : 0.34) : 0.18)),
        )
        .force(
          'charge',
          forceManyBody<SimNode>()
            .strength(chargeStrength)
            .distanceMax(compact ? 380 : 760 * effectiveRepulsion),
        )
        .force('center', forceCenter<SimNode>(cx, cy).strength(0.05))
        .force('x', forceX<SimNode>(cx).strength(compact ? 0.05 : 0.032))
        .force('y', forceY<SimNode>(cy).strength(compact ? 0.05 : 0.032))
        .force(
          'collide',
          forceCollide<SimNode>((d) => d.radius + collidePad).iterations(compact ? 2 : 3),
        );
    }

    // Pre-tick quietly on fresh load or layout mode switch so frame 1 is calm & legible
    const shouldPreTick = (!hasAutoFittedRef.current || layoutModeChanged) && nodeCount > 0;
    if (shouldPreTick) {
      const preTicks =
        effectiveLayoutMode === 'radial' ? 32 : nodeCount > 200 ? 55 : 90;
      simulation.stop();
      for (let i = 0; i < preTicks; i += 1) {
        simulation.tick();
      }
      const isInitialFit = !hasAutoFittedRef.current;
      hasAutoFittedRef.current = true;
      fitView(!isInitialFit);
    }

    simulation.on('tick', () => {
      scheduleDraw();
    });
    simulation.on('end', () => {
      scheduleDraw();
    });

    simRef.current = simulation;
    if (pausedRef.current || nodeCount === 0) {
      simulation.stop();
    } else if (effectiveLayoutMode === 'radial') {
      simulation.alpha(0.16).restart();
    } else if (layoutModeChanged) {
      simulation.alpha(0.32).restart();
    } else if (addedNewNodes > 0) {
      simulation.alpha(nodeCount > 200 ? 0.38 : 0.55).restart();
    } else {
      simulation.alpha(0.28).restart();
    }

    scheduleDraw();

    return () => {
      simulation.stop();
    };
  }, [
    nodes,
    edges,
    centerId,
    compact,
    effectiveLayoutMode,
    effectiveRepulsion,
    fitView,
    scheduleDraw,
  ]);

  // Redraw when visual-only props change
  useEffect(() => {
    scheduleDraw();
  }, [selectedId, highlightQuery, theme, size, effectiveLabelMode, effectiveShowHulls, scheduleDraw]);

  // Clean up animation frames on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (fitAnimRafRef.current !== null) {
        window.cancelAnimationFrame(fitAnimRafRef.current);
      }
    };
  }, []);

  // Configure d3-zoom pan/zoom behavior on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const zb = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.14, 4.5])
      .filter((event: Event) => {
        if (event.type === 'wheel') return true;
        if (event.type === 'dblclick') return false;
        if ('button' in event && typeof event.button === 'number' && event.button > 0) {
          return false;
        }
        if ('clientX' in event && 'clientY' in event) {
          const pe = event as MouseEvent;
          if (hitTestNode(pe.clientX, pe.clientY)) {
            return false;
          }
        }
        return true;
      })
      .on('zoom', (event) => {
        transformRef.current = event.transform;
        const pct = Math.round(event.transform.k * 100);
        if (pct !== zoomPercentRef.current) {
          zoomPercentRef.current = pct;
          setZoomPercent(pct);
        }
        scheduleDraw();
      });

    zoomBehaviorRef.current = zb;
    const sel = select(canvas);
    sel.call(zb).on('dblclick.zoom', null);

    return () => {
      sel.on('.zoom', null);
    };
  }, [hitTestNode, scheduleDraw]);

  // Pointer interactions: hover tooltip, drag-to-pin, click-to-select, dblclick-to-open
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return;
      const hit = hitTestNode(e.clientX, e.clientY);
      if (hit) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          node: hit,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          pointerId: e.pointerId,
          backgroundDown: false,
        };
      } else {
        dragRef.current = {
          node: null,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          pointerId: null,
          backgroundDown: true,
        };
      }
    },
    [hitTestNode],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      const canvas = canvasRef.current;
      if (!canvas) return;

      if (drag.node) {
        const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (dist > 4) {
          drag.moved = true;
        }
        if (drag.moved) {
          const rect = canvas.getBoundingClientRect();
          const [wx, wy] = transformRef.current.invert([
            e.clientX - rect.left,
            e.clientY - rect.top,
          ]);
          drag.node.fx = wx;
          drag.node.fy = wy;
          drag.node.x = wx;
          drag.node.y = wy;
          if (!pausedRef.current && simRef.current) {
            simRef.current.alphaTarget(0.22).restart();
          } else {
            scheduleDraw();
          }
          setTooltip(null);
        }
        return;
      }

      if (drag.backgroundDown) {
        const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (dist > 4) {
          drag.moved = true;
        }
        return;
      }

      const hit = hitTestNode(e.clientX, e.clientY);
      const nextHoverId = hit?.id ?? null;
      if (hoveredIdRef.current !== nextHoverId) {
        hoveredIdRef.current = nextHoverId;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
        scheduleDraw();
      }
      if (hit) {
        const rect = canvas.getBoundingClientRect();
        setTooltip({
          node: hit.data,
          degree: hit.degree,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          pinned: hit.fx != null && hit.fy != null,
        });
      } else {
        setTooltip(null);
      }
    },
    [hitTestNode, scheduleDraw],
  );

  const finishPointer = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
      const drag = dragRef.current;
      if (drag.node) {
        if (drag.pointerId !== null && e.currentTarget.hasPointerCapture(drag.pointerId)) {
          e.currentTarget.releasePointerCapture(drag.pointerId);
        }
        if (simRef.current && !pausedRef.current) {
          simRef.current.alphaTarget(0);
        }
        if (drag.moved) {
          let count = 0;
          for (const n of simNodesRef.current) {
            if (n.fx != null && n.fy != null) count += 1;
          }
          setPinnedCount(count);
          scheduleDraw();
        } else if (!cancelled) {
          propsRef.current.onSelectNode?.(drag.node.data);
        }
      } else if (drag.backgroundDown && !drag.moved && !cancelled) {
        propsRef.current.onSelectNode?.(null);
      }

      dragRef.current = {
        node: null,
        startX: 0,
        startY: 0,
        moved: false,
        pointerId: null,
        backgroundDown: false,
      };
    },
    [scheduleDraw],
  );

  const handlePointerLeave = useCallback(() => {
    if (!dragRef.current.node) {
      hoveredIdRef.current = null;
      setTooltip(null);
      scheduleDraw();
    }
  }, [scheduleDraw]);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const hit = hitTestNode(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      if (e.shiftKey && propsRef.current.onExpandNode) {
        propsRef.current.onExpandNode(hit.data);
      } else {
        propsRef.current.onOpenNode?.(hit.data);
      }
    },
    [hitTestNode],
  );

  const handleZoomBy = useCallback((factor: number) => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    if (!canvas || !zb) return;
    zb.scaleBy(select(canvas), factor);
  }, []);

  const handleTogglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      const sim = simRef.current;
      if (sim) {
        if (next) {
          sim.stop();
        } else {
          sim.alpha(0.32).restart();
        }
      }
      return next;
    });
  }, []);

  const handleUnpinAll = useCallback(() => {
    for (const n of simNodesRef.current) {
      n.fx = null;
      n.fy = null;
    }
    setPinnedCount(0);
    if (simRef.current && !pausedRef.current) {
      simRef.current.alpha(0.35).restart();
    }
    scheduleDraw();
  }, [scheduleDraw]);

  // Clamp hover tooltip inside canvas bounds
  const tooltipStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!tooltip) return undefined;
    const estW = 224;
    const estH = 78;
    const left =
      tooltip.x + 16 + estW > size.width
        ? Math.max(10, tooltip.x - estW - 12)
        : tooltip.x + 16;
    const top =
      tooltip.y + 14 + estH > size.height
        ? Math.max(10, tooltip.y - estH - 10)
        : tooltip.y + 14;
    return { left, top };
  }, [size.height, size.width, tooltip]);

  const palette = getGraphPalette(theme);

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className={`relative w-full overflow-hidden bg-[var(--parchment-canvas)] select-none ${
        compact ? 'rounded-lg border border-[var(--hairline)]' : ''
      }`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
        aria-label={pick('知识图谱画布', 'Knowledge graph canvas')}
      />

      {/* Sleek floating bottom-center dock for full graph mode */}
      {!compact ? (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-0.5 rounded-full border border-[var(--hairline-strong)] bg-[var(--glass-bg)] backdrop-blur-md px-1.5 py-1 shadow-[var(--shadow-popover)]"
          role="toolbar"
          aria-label={pick('画布缩放与布局控制', 'Canvas zoom and layout controls')}
        >
          <button
            type="button"
            onClick={() => handleZoomBy(1 / 1.25)}
            title={pick('缩小', 'Zoom out')}
            aria-label={pick('缩小', 'Zoom out')}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitView(true)}
            title={pick('点击适应画布', 'Click to fit view')}
            className="h-7 min-w-[46px] rounded-full px-1.5 text-center text-[11.5px] font-medium tabular-nums text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(1.25)}
            title={pick('放大', 'Zoom in')}
            aria-label={pick('放大', 'Zoom in')}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-[var(--hairline-strong)]" />

          <button
            type="button"
            onClick={() => fitView(true)}
            title={pick('适应画布', 'Fit graph to view')}
            aria-label={pick('适应画布', 'Fit graph to view')}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleTogglePause}
            title={
              paused
                ? pick('恢复布局模拟', 'Resume layout simulation')
                : pick('暂停布局模拟', 'Pause layout simulation')
            }
            aria-label={
              paused
                ? pick('恢复布局模拟', 'Resume layout simulation')
                : pick('暂停布局模拟', 'Pause layout simulation')
            }
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer ${
              paused
                ? 'bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          {pinnedCount > 0 && (
            <button
              type="button"
              onClick={handleUnpinAll}
              title={pick(
                `取消固定 ${pinnedCount} 个节点`,
                `Unpin ${pinnedCount} pinned node${pinnedCount === 1 ? '' : 's'}`,
              )}
              aria-label={pick('取消固定全部节点', 'Unpin all nodes')}
              className="flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-[var(--vermilion)] hover:bg-[var(--vermilion-soft)] transition-colors cursor-pointer tabular-nums"
            >
              <PinOff className="w-3.5 h-3.5" />
              <span>{pinnedCount}</span>
            </button>
          )}
        </div>
      ) : (
        /* Tidy compact toolbar for ContextInspector ego graph */
        <div className="absolute top-2 right-2 z-10 flex items-center gap-0.5 rounded-lg border border-[var(--hairline-strong)] bg-[var(--glass-bg)] backdrop-blur-md p-0.5 shadow-sm">
          <button
            type="button"
            onClick={() => handleZoomBy(1.28)}
            title={pick('放大', 'Zoom in')}
            aria-label={pick('放大', 'Zoom in')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(1 / 1.28)}
            title={pick('缩小', 'Zoom out')}
            aria-label={pick('缩小', 'Zoom out')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitView(true)}
            title={pick('适应画布', 'Fit graph to view')}
            aria-label={pick('适应画布', 'Fit graph to view')}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-[var(--hairline-strong)]" />
          <button
            type="button"
            onClick={handleTogglePause}
            title={
              paused
                ? pick('恢复力导向布局', 'Resume layout simulation')
                : pick('暂停力导向布局', 'Pause layout simulation')
            }
            aria-label={
              paused
                ? pick('恢复力导向布局', 'Resume layout simulation')
                : pick('暂停力导向布局', 'Pause layout simulation')
            }
            className={`flex h-6 w-6 items-center justify-center rounded-[5px] cursor-pointer ${
              paused
                ? 'bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          {pinnedCount > 0 && (
            <button
              type="button"
              onClick={handleUnpinAll}
              title={pick(
                `取消固定 ${pinnedCount} 个节点`,
                `Unpin ${pinnedCount} pinned node${pinnedCount === 1 ? '' : 's'}`,
              )}
              aria-label={pick('取消固定全部节点', 'Unpin all nodes')}
              className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <PinOff className="w-3.5 h-3.5" />
            </button>
          )}
          {selectedNodeObj && onExpandNode && selectedNodeObj.resolved && (
            <>
              <span className="mx-0.5 h-3.5 w-px bg-[var(--hairline-strong)]" />
              <button
                type="button"
                onClick={() => onExpandNode(selectedNodeObj)}
                title={pick(
                  `展开“${prettyNodeTitle(selectedNodeObj.title)}”的邻域`,
                  `Expand neighborhood of "${prettyNodeTitle(selectedNodeObj.title)}"`,
                )}
                aria-label={pick('展开所选节点邻域', 'Expand selected node neighborhood')}
                className="flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--vermilion)] hover:bg-[var(--vermilion-soft)] cursor-pointer"
              >
                <Share2 className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      )}

      {/* Refined Glass Hover Tooltip */}
      {tooltip && tooltipStyle && (
        <div
          style={tooltipStyle}
          className="pointer-events-none absolute z-30 w-[224px] rounded-xl border border-[var(--hairline-strong)] bg-[var(--glass-bg-strong)] backdrop-blur-md px-3 py-2 shadow-[var(--shadow-popover)]"
        >
          <div className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={
                tooltip.node.resolved
                  ? {
                      backgroundColor: getNoteTypeColor(
                        tooltip.node.noteType,
                        true,
                        palette,
                      ),
                    }
                  : {
                      border: `1.5px dashed ${palette.nodeUnresolvedStroke}`,
                    }
              }
            />
            <span className="truncate text-[12px] font-semibold text-[var(--ink-primary)]">
              {prettyNodeTitle(tooltip.node.title || tooltip.node.id)}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-[var(--ink-tertiary)]">
            <span className="rounded-md bg-[var(--parchment-inset)] px-1.5 py-0.5 font-mono-code">
              {tooltip.node.resolved
                ? normalizeNoteType(tooltip.node.noteType)
                : pick('未解析', 'unresolved')}
            </span>
            <span className="tabular-nums">
              {pick(
                `${tooltip.degree} 条关系`,
                `${tooltip.degree} ${tooltip.degree === 1 ? 'link' : 'links'}`,
              )}
            </span>
            {tooltip.pinned && (
              <span className="text-[var(--vermilion)] font-medium">
                {pick('已固定', 'pinned')}
              </span>
            )}
          </div>
          {(tooltip.node.permalink || tooltip.node.filePath) && (
            <div className="mt-1 truncate font-mono-code text-[10px] text-[var(--ink-muted)]">
              {tooltip.node.permalink || tooltip.node.filePath}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
