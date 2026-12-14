import type { GraphEdge, GraphNode } from '@bms/shared';
import type { ThemeMode } from '../../store/workbench';

export type GraphLayoutMode = 'clustered' | 'radial' | 'force';
export type GraphLabelMode = 'smart' | 'all' | 'hover';

export interface GraphPalette {
  canvasBg: string;
  gridDot: string;
  edgeDefault: string;
  edgeUnresolved: string;
  edgeHighlight: string;
  edgeLabelBg: string;
  edgeLabelBorder: string;
  edgeLabelText: string;
  nodeLabelText: string;
  nodeLabelBg: string;
  nodeLabelBorder: string;
  nodeLabelHalo: string;
  nodeStroke: string;
  nodeUnresolvedStroke: string;
  centerHalo: string;
  centerGlow: string;
  selectedRing: string;
  matchRing: string;
  clusterLabelText: string;
  radialGuide: string;
  clusterColors: string[];
  noteTypes: {
    concept: string;
    decision: string;
    schema: string;
    task: string;
    project: string;
    note: string;
    fallback: string;
  };
}

const LIGHT_PALETTE: GraphPalette = {
  canvasBg: '#fafbfc',
  gridDot: 'rgba(15, 23, 42, 0.11)',
  edgeDefault: '#64748B',
  edgeUnresolved: '#94A3B8',
  edgeHighlight: '#4F46E5',
  edgeLabelBg: 'rgba(255, 255, 255, 0.92)',
  edgeLabelBorder: 'rgba(15, 23, 42, 0.11)',
  edgeLabelText: '#475061',
  nodeLabelText: '#111318',
  nodeLabelBg: 'rgba(255, 255, 255, 0.88)',
  nodeLabelBorder: 'rgba(15, 23, 42, 0.10)',
  nodeLabelHalo: 'rgba(255, 255, 255, 0.88)',
  nodeStroke: '#fafbfc',
  nodeUnresolvedStroke: '#94A3B8',
  centerHalo: '#4F46E5',
  centerGlow: 'rgba(79, 70, 229, 0.22)',
  selectedRing: '#111318',
  matchRing: '#D97706',
  clusterLabelText: 'rgba(71, 80, 97, 0.78)',
  radialGuide: 'rgba(15, 23, 42, 0.065)',
  clusterColors: [
    '#4F46E5', // Indigo
    '#059669', // Emerald
    '#D97706', // Amber
    '#7C3AED', // Violet
    '#0284C7', // Sky
    '#E11D48', // Rose
    '#64748B', // Slate
  ],
  noteTypes: {
    concept: '#4F46E5', // Indigo
    decision: '#E11D48', // Rose
    schema: '#7C3AED', // Violet
    task: '#D97706', // Amber
    project: '#059669', // Emerald
    note: '#0284C7', // Sky
    fallback: '#64748B', // Slate
  },
};

const DARK_PALETTE: GraphPalette = {
  canvasBg: '#0c0d10',
  gridDot: 'rgba(243, 244, 246, 0.095)',
  edgeDefault: '#94A3B8',
  edgeUnresolved: '#64748B',
  edgeHighlight: '#818CF8',
  edgeLabelBg: 'rgba(18, 20, 26, 0.90)',
  edgeLabelBorder: 'rgba(255, 255, 255, 0.12)',
  edgeLabelText: '#b4bcc9',
  nodeLabelText: '#f3f4f6',
  nodeLabelBg: 'rgba(18, 20, 26, 0.88)',
  nodeLabelBorder: 'rgba(255, 255, 255, 0.11)',
  nodeLabelHalo: 'rgba(18, 20, 26, 0.88)',
  nodeStroke: '#0c0d10',
  nodeUnresolvedStroke: '#64748B',
  centerHalo: '#818CF8',
  centerGlow: 'rgba(129, 140, 248, 0.26)',
  selectedRing: '#f3f4f6',
  matchRing: '#FBBF24',
  clusterLabelText: 'rgba(180, 188, 201, 0.72)',
  radialGuide: 'rgba(255, 255, 255, 0.06)',
  clusterColors: [
    '#818CF8', // Indigo
    '#34D399', // Emerald
    '#FBBF24', // Amber
    '#A78BFA', // Violet
    '#38BDF8', // Sky
    '#FB7185', // Rose
    '#94A3B8', // Slate
  ],
  noteTypes: {
    concept: '#818CF8', // Indigo
    decision: '#FB7185', // Rose
    schema: '#A78BFA', // Violet
    task: '#FBBF24', // Amber
    project: '#34D399', // Emerald
    note: '#38BDF8', // Sky
    fallback: '#94A3B8', // Slate
  },
};

export function getGraphPalette(theme: ThemeMode): GraphPalette {
  return theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function normalizeNoteType(noteType: string | null | undefined): string {
  const cleaned = (noteType ?? 'note').trim().toLowerCase();
  return cleaned || 'note';
}

export function getNoteTypeColor(
  noteType: string | null | undefined,
  resolved: boolean,
  palette: GraphPalette,
): string {
  if (!resolved) return palette.nodeUnresolvedStroke;
  const key = normalizeNoteType(noteType);
  switch (key) {
    case 'concept':
    case 'topic':
    case 'architecture':
      return palette.noteTypes.concept;
    case 'decision':
    case 'adr':
    case 'rfc':
      return palette.noteTypes.decision;
    case 'schema':
    case 'spec':
    case 'template':
      return palette.noteTypes.schema;
    case 'task':
    case 'todo':
    case 'issue':
      return palette.noteTypes.task;
    case 'project':
    case 'milestone':
    case 'guide':
      return palette.noteTypes.project;
    case 'note':
    case 'entity':
    case 'reference':
      return palette.noteTypes.note;
    default: {
      // Deterministic crisp hue from palette for custom user note types
      const idx = stableHash(key) % Math.max(1, palette.clusterColors.length - 1);
      return palette.clusterColors[idx] ?? palette.noteTypes.fallback;
    }
  }
}

/**
 * Extracts a clean grouping key for cluster layout:
 * top-level directory from `node.filePath` if nested, else `node.noteType || 'note'`.
 */
export function getNodeClusterKey(node: GraphNode): string {
  const rawPath = node.filePath?.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (rawPath) {
    const segments = rawPath.split('/').filter(Boolean);
    if (segments.length >= 2 && segments[0]) {
      return segments[0].toLowerCase();
    }
  }
  return normalizeNoteType(node.noteType);
}

export function getClusterColor(clusterKey: string, palette: GraphPalette): string {
  const key = clusterKey.trim().toLowerCase();
  if (!key || key === 'unresolved') return palette.nodeUnresolvedStroke;
  switch (key) {
    case 'concept':
    case 'concepts':
      return palette.noteTypes.concept;
    case 'decision':
    case 'decisions':
    case 'adr':
    case 'adrs':
      return palette.noteTypes.decision;
    case 'schema':
    case 'schemas':
    case 'specs':
      return palette.noteTypes.schema;
    case 'task':
    case 'tasks':
      return palette.noteTypes.task;
    case 'project':
    case 'projects':
      return palette.noteTypes.project;
    case 'note':
    case 'notes':
      return palette.noteTypes.note;
    default: {
      const idx = stableHash(key) % Math.max(1, palette.clusterColors.length - 1);
      return palette.clusterColors[idx] ?? palette.noteTypes.fallback;
    }
  }
}

export function prettyNodeTitle(raw: string): string {
  const withoutPrefix = raw.replace(/^unresolved:/i, '').replace(/^memory:\/\//i, '');
  const trimmed = withoutPrefix.trim();
  if (!trimmed) return raw;
  return trimmed;
}

export function resolveNodeIdentifier(node: GraphNode): string | null {
  if (!node.resolved) return null;
  if (node.filePath && node.filePath.trim()) return node.filePath.trim();
  if (node.permalink && node.permalink.trim()) return node.permalink.trim();
  if (node.id && !node.id.startsWith('unresolved:') && !node.id.startsWith('entity:')) {
    return node.id;
  }
  return node.title || null;
}

export function formatRelationLabel(relationType: string): string {
  return relationType.replace(/_/g, ' ').trim() || 'links to';
}

export interface MergedGraphState {
  nodes: GraphNode[];
  edges: GraphEdge[];
  addedNodes: number;
  addedEdges: number;
}

function makeUnresolvedStubNode(endpointId: string): GraphNode {
  const cleanTitle = prettyNodeTitle(endpointId);
  return {
    id: endpointId,
    title: cleanTitle,
    permalink: '',
    filePath: null,
    noteType: 'unresolved',
    externalId: null,
    entityId: null,
    updatedAt: null,
    resolved: false,
  };
}

/**
 * Merges incoming Basic Memory nodes and edges into an existing graph without
 * inventing edges. Unresolved stub nodes (`resolved: false`) are created ONLY
 * when an actual Basic Memory edge references an endpoint absent from the
 * loaded nodes map.
 */
export function mergeGraphData(
  existingNodes: GraphNode[],
  existingEdges: GraphEdge[],
  incomingNodes: GraphNode[],
  incomingEdges: GraphEdge[],
): MergedGraphState {
  const nodesById = new Map<string, GraphNode>();

  const upsertNode = (node: GraphNode): boolean => {
    const existing = nodesById.get(node.id);
    if (!existing) {
      nodesById.set(node.id, node);
      return true;
    }
    if (!existing.resolved && node.resolved) {
      nodesById.set(node.id, {
        ...existing,
        ...node,
        depth: existing.depth ?? node.depth,
      });
      return false;
    }
    // Preserve resolved data while filling any missing metadata fields
    nodesById.set(node.id, {
      ...existing,
      title: existing.title || node.title,
      permalink: existing.permalink || node.permalink,
      filePath: existing.filePath ?? node.filePath,
      noteType:
        existing.noteType === 'note' && node.noteType && node.noteType !== 'note'
          ? node.noteType
          : existing.noteType,
      externalId: existing.externalId ?? node.externalId,
      entityId: existing.entityId ?? node.entityId,
      updatedAt: existing.updatedAt ?? node.updatedAt,
      depth:
        existing.depth !== undefined && node.depth !== undefined
          ? Math.min(existing.depth, node.depth)
          : (existing.depth ?? node.depth),
    });
    return false;
  };

  for (const n of existingNodes) {
    if (n.id) upsertNode(n);
  }

  let addedNodes = 0;
  for (const n of incomingNodes) {
    if (!n.id) continue;
    const existedBefore = nodesById.has(n.id);
    upsertNode(n);
    if (!existedBefore) addedNodes += 1;
  }

  // Secondary lookups to match edge endpoints that arrive as permalink or title
  const idByPermalink = new Map<string, string>();
  const idByTitle = new Map<string, string>();
  const idByLowerTitle = new Map<string, string>();
  for (const node of nodesById.values()) {
    if (node.permalink) {
      idByPermalink.set(node.permalink, node.id);
    }
    if (node.resolved && node.title) {
      if (!idByTitle.has(node.title)) idByTitle.set(node.title, node.id);
      const lower = node.title.toLowerCase();
      if (!idByLowerTitle.has(lower)) idByLowerTitle.set(lower, node.id);
    }
  }

  const resolveEndpointId = (rawEndpoint: string): string => {
    const existingDirect = nodesById.get(rawEndpoint);
    if (existingDirect && existingDirect.resolved) return existingDirect.id;

    const byPermalink = idByPermalink.get(rawEndpoint);
    if (byPermalink) return byPermalink;

    const cleanName = prettyNodeTitle(rawEndpoint);
    const byTitle = idByTitle.get(cleanName) ?? idByLowerTitle.get(cleanName.toLowerCase());
    if (byTitle) return byTitle;

    if (existingDirect) return existingDirect.id;
    return rawEndpoint;
  };

  // Deduplicate edges strictly from existing + incoming Basic Memory edges
  const edgesByKey = new Map<string, GraphEdge>();
  const existingEdgeKeys = new Set<string>();

  const addEdge = (edge: GraphEdge, isIncoming: boolean) => {
    if (!edge.source || !edge.target) return;
    const sourceId = resolveEndpointId(edge.source);
    const targetId = resolveEndpointId(edge.target);

    if (!nodesById.has(sourceId)) {
      nodesById.set(sourceId, makeUnresolvedStubNode(sourceId));
      if (isIncoming) addedNodes += 1;
    }
    if (!nodesById.has(targetId)) {
      nodesById.set(targetId, makeUnresolvedStubNode(targetId));
      if (isIncoming) addedNodes += 1;
    }

    const relationType = edge.relationType || 'links_to';
    const key = `${sourceId}->${relationType}->${targetId}`;
    const targetNode = nodesById.get(targetId);
    const resolved = Boolean(edge.resolved && targetNode?.resolved);

    if (!isIncoming) {
      existingEdgeKeys.add(key);
    }

    const prev = edgesByKey.get(key);
    if (!prev || (!prev.resolved && resolved)) {
      edgesByKey.set(key, {
        id: key,
        source: sourceId,
        target: targetId,
        relationType,
        resolved,
      });
    }
  };

  for (const e of existingEdges) {
    addEdge(e, false);
  }
  for (const e of incomingEdges) {
    addEdge(e, true);
  }

  // Drop stale unresolved stubs that were superseded when their real node arrived
  const referencedIds = new Set<string>();
  for (const e of edgesByKey.values()) {
    referencedIds.add(e.source);
    referencedIds.add(e.target);
  }

  const finalNodes: GraphNode[] = [];
  for (const node of nodesById.values()) {
    if (!node.resolved && !referencedIds.has(node.id)) {
      continue;
    }
    finalNodes.push(node);
  }

  let addedEdges = 0;
  for (const key of edgesByKey.keys()) {
    if (!existingEdgeKeys.has(key)) {
      addedEdges += 1;
    }
  }

  return {
    nodes: finalNodes,
    edges: Array.from(edgesByKey.values()),
    addedNodes,
    addedEdges,
  };
}
