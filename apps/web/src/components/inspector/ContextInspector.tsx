import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  GitBranch,
  Hash,
  ListTree,
  Loader2,
  MessageSquareQuote,
  Network,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  ContextObservationItem,
  GraphEdge,
  GraphNode,
  HeadingItem,
  LocalGraphData,
  NoteDocument,
  SchemaEntityValidation,
  SchemaValidationReport,
} from '@bms/shared';
import { api, ApiClientError } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';
import { Badge, Button, EmptyState, Spinner } from '../ui/Primitives';
import { GraphCanvas } from '../graph/GraphCanvas';
import {
  getGraphPalette,
  getNoteTypeColor,
  mergeGraphData,
  normalizeNoteType,
  prettyNodeTitle,
  resolveNodeIdentifier,
} from '../graph/graphUtils';

export interface ContextInspectorProps {
  connectionId: string;
  project: string;
  identifier: string;
  note?: NoteDocument | null;
  onNavigateNote: (identifier: string) => void;
  onNavigateHeading?: (heading: HeadingItem) => void;
}

type InspectorTab = 'graph' | 'relations' | 'observations' | 'schema' | 'outline';

interface CombinedRelationRow {
  key: string;
  direction: 'outgoing' | 'incoming';
  relationType: string;
  peerTitle: string;
  peerIdentifier: string | null;
  resolved: boolean;
  context?: string | null;
}

interface CombinedObservationRow {
  key: string;
  category: string;
  content: string;
  tags: string[];
  context: string | null;
  effective: string | null;
  line: number | null;
  source: 'note' | 'context';
}

function classifyFieldStatus(status: string): 'pass' | 'warn' | 'error' {
  const s = status.toLowerCase();
  if (s.includes('error') || s.includes('fail') || s.includes('invalid') || s.includes('missing')) {
    return 'error';
  }
  if (s.includes('warn') || s.includes('optional')) {
    return 'warn';
  }
  return 'pass';
}

function formatSchemaValues(values: unknown[]): string {
  if (values.length === 0) return '';
  return values
    .map((v) => {
      if (v === null || v === undefined) return 'null';
      if (typeof v === 'string') return v;
      if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      try {
        return JSON.stringify(v);
      } catch {
        return '[value]';
      }
    })
    .join(', ');
}

export function ContextInspector({
  connectionId,
  project,
  identifier,
  note = null,
  onNavigateNote,
  onNavigateHeading,
}: ContextInspectorProps) {
  const { t, pick } = useI18n();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const theme = useWorkbenchStore((s) => s.theme);
  const setActiveView = useWorkbenchStore((s) => s.setActiveView);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [activeTab, setActiveTab] = useState<InspectorTab>('graph');
  const [depth, setDepth] = useState<1 | 2 | 3>(1);

  // Local graph state (supports incremental neighbor expansion)
  const [graphData, setGraphData] = useState<LocalGraphData | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [expandingNodeId, setExpandingNodeId] = useState<string | null>(null);
  const [expandedCount, setExpandedCount] = useState(0);
  const [activeRelFilters, setActiveRelFilters] = useState<Set<string>>(new Set());

  // Schema validation state
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [schemaReport, setSchemaReport] = useState<SchemaValidationReport | null>(null);

  const graphReqIdRef = useRef(0);
  const schemaReqIdRef = useRef(0);
  const graphDataRef = useRef<LocalGraphData | null>(null);
  graphDataRef.current = graphData;

  const palette = getGraphPalette(theme);

  const loadLocalGraph = useCallback(async () => {
    if (!connectionId || !project || !identifier) {
      setGraphData(null);
      return;
    }
    graphReqIdRef.current += 1;
    const reqId = graphReqIdRef.current;

    setGraphLoading(true);
    setGraphError(null);
    setSelectedNodeId(null);
    setExpandedCount(0);
    setActiveRelFilters(new Set());

    try {
      const data = await api.getLocalGraph(connectionId, project, {
        identifier,
        depth,
        since: '365d',
        maxRelated: 100,
      });
      if (graphReqIdRef.current !== reqId) return;
      setGraphData(data);
    } catch (err) {
      if (graphReqIdRef.current !== reqId) return;
      const msg =
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : pickRef.current('加载局部图谱失败', 'Failed to load local graph');
      setGraphError(msg);
      setGraphData(null);
    } finally {
      if (graphReqIdRef.current === reqId) {
        setGraphLoading(false);
      }
    }
  }, [connectionId, depth, identifier, project]);

  useEffect(() => {
    void loadLocalGraph();
  }, [loadLocalGraph]);

  // Reset schema validation report when note changes
  useEffect(() => {
    schemaReqIdRef.current += 1;
    setSchemaReport(null);
    setSchemaError(null);
    setSchemaLoading(false);
  }, [connectionId, project, identifier]);

  const handleExpandNeighbor = useCallback(
    async (node: GraphNode) => {
      const targetId = resolveNodeIdentifier(node);
      if (!targetId) {
        pushToast({
          kind: 'warning',
          title: pick('无法展开未解析链接', 'Cannot expand unresolved link'),
          detail: pick(
            `“${prettyNodeTitle(node.title)}”在 Basic Memory 中尚无已解析笔记。`,
            `"${prettyNodeTitle(node.title)}" has no resolved note in Basic Memory.`,
          ),
        });
        return;
      }

      const reqId = graphReqIdRef.current;
      setExpandingNodeId(node.id);
      try {
        const neighborGraph = await api.getLocalGraph(connectionId, project, {
          identifier: targetId,
          depth: 1,
          since: '365d',
          maxRelated: 100,
        });
        if (graphReqIdRef.current !== reqId) return;

        const current = graphDataRef.current;
        if (!current) {
          setGraphData(neighborGraph);
          return;
        }

        const merged = mergeGraphData(
          current.nodes,
          current.edges,
          neighborGraph.nodes,
          neighborGraph.edges,
        );

        setGraphData({
          ...current,
          nodes: merged.nodes,
          edges: merged.edges,
          metadata: {
            ...current.metadata,
            totalRelations: merged.edges.length,
            truncated: current.metadata.truncated || neighborGraph.metadata.truncated,
          },
        });
        setExpandedCount((c) => c + 1);
        pushToast({
          kind: 'success',
          title: pick(
            `已展开“${prettyNodeTitle(node.title)}”`,
            `Expanded "${prettyNodeTitle(node.title)}"`,
          ),
          detail:
            merged.addedNodes > 0 || merged.addedEdges > 0
              ? pick(
                  `新增 ${merged.addedNodes} 篇笔记、${merged.addedEdges} 条 Relations。`,
                  `Added +${merged.addedNodes} notes and +${merged.addedEdges} relations.`,
                )
              : pick(
                  '该相邻节点的所有关联均已显示。',
                  'All links for this neighbor are already visible.',
                ),
        });
      } catch (err) {
        if (graphReqIdRef.current !== reqId) return;
        const msg =
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : pick('展开节点失败', 'Failed to expand node');
        pushToast({ kind: 'error', title: pick('展开失败', 'Expand failed'), detail: msg });
      } finally {
        if (graphReqIdRef.current === reqId) {
          setExpandingNodeId(null);
        }
      }
    },
    [connectionId, pick, project, pushToast],
  );

  const handleOpenGraphNode = useCallback(
    (node: GraphNode) => {
      const targetId = resolveNodeIdentifier(node);
      if (!targetId) {
        pushToast({
          kind: 'warning',
          title: pick('未解析目标', 'Unresolved target'),
          detail: pick(
            `“${prettyNodeTitle(node.title)}”未指向已存在的笔记。`,
            `"${prettyNodeTitle(node.title)}" does not point to an existing note.`,
          ),
        });
        return;
      }
      onNavigateNote(targetId);
    },
    [onNavigateNote, pick, pushToast],
  );

  const handleValidateSchema = useCallback(async () => {
    schemaReqIdRef.current += 1;
    const reqId = schemaReqIdRef.current;
    setSchemaLoading(true);
    setSchemaError(null);
    try {
      const report = await api.validateSchema(connectionId, project, { identifier });
      if (schemaReqIdRef.current !== reqId) return;
      setSchemaReport(report);
    } catch (err) {
      if (schemaReqIdRef.current !== reqId) return;
      const msg =
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : pick('Schema 校验失败', 'Schema validation failed');
      setSchemaError(msg);
    } finally {
      if (schemaReqIdRef.current === reqId) {
        setSchemaLoading(false);
      }
    }
  }, [connectionId, identifier, pick, project]);

  // Relation type pills for Local Graph
  const graphRelationTypes = useMemo(() => {
    if (!graphData) return [] as Array<[string, number]>;
    const counts = new Map<string, number>();
    for (const e of graphData.edges) {
      const t = e.relationType || 'links_to';
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [graphData]);

  // Filtered edges & nodes for Local Graph canvas
  const { canvasNodes, canvasEdges } = useMemo(() => {
    if (!graphData) {
      return { canvasNodes: [] as GraphNode[], canvasEdges: [] as GraphEdge[] };
    }
    if (activeRelFilters.size === 0) {
      return { canvasNodes: graphData.nodes, canvasEdges: graphData.edges };
    }
    const filteredEdges = graphData.edges.filter((e) =>
      activeRelFilters.has(e.relationType || 'links_to'),
    );
    const keepIds = new Set<string>();
    if (graphData.centerId) keepIds.add(graphData.centerId);
    for (const e of filteredEdges) {
      keepIds.add(e.source);
      keepIds.add(e.target);
    }
    const filteredNodes = graphData.nodes.filter((n) => keepIds.has(n.id));
    return { canvasNodes: filteredNodes, canvasEdges: filteredEdges };
  }, [activeRelFilters, graphData]);

  const selectedGraphNode = useMemo(() => {
    if (!selectedNodeId || !graphData) return null;
    return graphData.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [graphData, selectedNodeId]);

  // Grouped Relations tab data (from local graph + parsed note relations)
  const groupedRelations = useMemo(() => {
    const rows: CombinedRelationRow[] = [];
    const seen = new Set<string>();

    if (graphData && graphData.centerId) {
      const byId = new Map<string, GraphNode>();
      for (const n of graphData.nodes) byId.set(n.id, n);

      for (const edge of graphData.edges) {
        if (edge.source === graphData.centerId) {
          const peer = byId.get(edge.target);
          const peerTitle = prettyNodeTitle(peer?.title ?? edge.target);
          const dedupeKey = `out|${edge.relationType.toLowerCase()}|${peerTitle.toLowerCase()}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          rows.push({
            key: `g-out-${edge.id}`,
            direction: 'outgoing',
            relationType: edge.relationType || 'links_to',
            peerTitle,
            peerIdentifier: peer ? resolveNodeIdentifier(peer) : null,
            resolved: Boolean(peer?.resolved && edge.resolved),
          });
        } else if (edge.target === graphData.centerId) {
          const peer = byId.get(edge.source);
          const peerTitle = prettyNodeTitle(peer?.title ?? edge.source);
          const dedupeKey = `in|${edge.relationType.toLowerCase()}|${peerTitle.toLowerCase()}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          rows.push({
            key: `g-in-${edge.id}`,
            direction: 'incoming',
            relationType: edge.relationType || 'links_to',
            peerTitle,
            peerIdentifier: peer ? resolveNodeIdentifier(peer) : null,
            resolved: Boolean(peer?.resolved),
          });
        }
      }
    }

    // Supplement with parsed markdown relations if not already covered by server edges
    if (note?.relations) {
      for (const rel of note.relations) {
        const relType = rel.relationType || 'links_to';
        const peerTitle = prettyNodeTitle(rel.alias || rel.target);
        const dedupeKey = `out|${relType.toLowerCase()}|${rel.target.toLowerCase()}`;
        const altDedupeKey = `out|${relType.toLowerCase()}|${peerTitle.toLowerCase()}`;
        if (seen.has(dedupeKey) || seen.has(altDedupeKey)) continue;
        seen.add(dedupeKey);
        rows.push({
          key: `n-out-${rel.line}-${relType}-${rel.target}`,
          direction: 'outgoing',
          relationType: relType,
          peerTitle,
          peerIdentifier: rel.target,
          resolved: true,
          context: rel.context,
        });
      }
    }

    const groups = new Map<string, CombinedRelationRow[]>();
    for (const row of rows) {
      const list = groups.get(row.relationType);
      if (list) list.push(row);
      else groups.set(row.relationType, [row]);
    }
    return {
      total: rows.length,
      groups: Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [graphData, note?.relations]);

  // Combined Observations tab data (local parsed note.observations + bm_context observations)
  const groupedObservations = useMemo(() => {
    const rows: CombinedObservationRow[] = [];
    const seenContent = new Set<string>();

    if (note?.observations) {
      for (const obs of note.observations) {
        const category = obs.category?.trim() || 'uncategorized';
        const normKey = `${category.toLowerCase()}::${obs.content.trim().toLowerCase()}`;
        if (seenContent.has(normKey)) continue;
        seenContent.add(normKey);
        rows.push({
          key: `note-obs-${obs.line}-${normKey}`,
          category,
          content: obs.content,
          tags: obs.tags,
          context: obs.context,
          effective: obs.effective,
          line: obs.line,
          source: 'note',
        });
      }
    }

    const serverObs: ContextObservationItem[] = graphData?.observations ?? [];
    for (let i = 0; i < serverObs.length; i += 1) {
      const obs = serverObs[i];
      if (!obs || !obs.content.trim()) continue;
      const category = obs.category?.trim() || 'uncategorized';
      const normKey = `${category.toLowerCase()}::${obs.content.trim().toLowerCase()}`;
      if (seenContent.has(normKey)) continue;
      seenContent.add(normKey);
      rows.push({
        key: `ctx-obs-${i}-${normKey}`,
        category,
        content: obs.content,
        tags: [],
        context: null,
        effective: obs.createdAt,
        line: null,
        source: 'context',
      });
    }

    const groups = new Map<string, CombinedObservationRow[]>();
    for (const row of rows) {
      const list = groups.get(row.category);
      if (list) list.push(row);
      else groups.set(row.category, [row]);
    }
    return {
      total: rows.length,
      groups: Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [graphData?.observations, note?.observations]);

  const headings = note?.headings ?? [];

  const handleHeadingClick = (heading: HeadingItem) => {
    if (onNavigateHeading) {
      onNavigateHeading(heading);
      return;
    }
    // Fallback: scroll matching heading anchor in reading pane if present
    const byId = document.getElementById(heading.slug);
    if (byId) {
      byId.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const byAttr = document.querySelector(`[data-heading-slug="${CSS.escape(heading.slug)}"]`);
    if (byAttr instanceof HTMLElement) {
      byAttr.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const toggleRelFilter = (relType: string) => {
    setActiveRelFilters((prev) => {
      const next = new Set(prev);
      if (next.has(relType)) next.delete(relType);
      else next.add(relType);
      return next;
    });
  };

  const tabs: Array<{
    id: InspectorTab;
    label: string;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    {
      id: 'graph',
      label: pick('图谱', 'Graph'),
      title: pick('局部关系图谱', 'Local Ego-Graph'),
      icon: Network,
      count: graphData ? graphData.nodes.length : undefined,
    },
    {
      id: 'relations',
      label: pick('关联', 'Links'),
      title: 'Relations',
      icon: GitBranch,
      count: groupedRelations.total > 0 ? groupedRelations.total : undefined,
    },
    {
      id: 'observations',
      label: pick('观察', 'Obs'),
      title: 'Observations',
      icon: MessageSquareQuote,
      count: groupedObservations.total > 0 ? groupedObservations.total : undefined,
    },
    {
      id: 'schema',
      label: 'Schema',
      title: pick('Schema 校验', 'Schema Validation'),
      icon: FileCheck2,
    },
    {
      id: 'outline',
      label: pick('大纲', 'Outline'),
      title: pick('文档大纲', 'Document Outline'),
      icon: ListTree,
      count: headings.length > 0 ? headings.length : undefined,
    },
  ];

  const entityValidation: SchemaEntityValidation | null =
    schemaReport && schemaReport.results.length > 0 ? (schemaReport.results[0] ?? null) : null;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-[var(--parchment-rail)] text-[var(--ink-primary)]">
      {/* Compact 5-tab Inspector Strip */}
      <div
        role="tablist"
        aria-label={pick('上下文检查器分区', 'Context Inspector sections')}
        className="grid grid-cols-5 border-b border-[var(--hairline)] bg-[var(--parchment-elevated)] px-1 pt-1"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              title={tab.title}
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-t-[5px] px-1 py-1.5 text-[10.5px] font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[var(--parchment-rail)] text-[var(--vermilion)] border-t border-x border-[var(--hairline)] -mb-px'
                  : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)]'
              }`}
            >
              <div className="relative flex items-center">
                <Icon className="w-3.5 h-3.5" />
                {tab.count !== undefined && (
                  <span className="ml-0.5 text-[9.5px] tabular-nums opacity-75">
                    {tab.count > 99 ? '99+' : tab.count}
                  </span>
                )}
              </div>
              <span className="truncate leading-none">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* 1. LOCAL GRAPH PANEL */}
        {activeTab === 'graph' && (
          <div className="flex flex-col gap-2.5 p-2.5">
            {/* Controls Row: Depth selector + Refresh + Project Graph shortcut */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                  {pick('深度', 'Depth')}
                </span>
                <div className="inline-flex rounded-[5px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] p-0.5">
                  {([1, 2, 3] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDepth(d)}
                      className={`h-5 w-5 rounded-[3px] text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                        depth === d
                          ? 'bg-[var(--vermilion)] text-white'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => void loadLocalGraph()}
                  disabled={graphLoading}
                  title={pick('刷新局部图谱', 'Refresh local graph')}
                  className="px-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${graphLoading ? 'animate-spin' : ''}`} />
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => setActiveView('graph')}
                  title={pick('打开完整项目图谱视图', 'Open full Project Graph workspace')}
                >
                  <Network className="w-3 h-3 text-[var(--vermilion)]" />
                  {pick('项目图谱', 'Project Graph')}
                </Button>
              </div>
            </div>

            {/* Truncation warning & metadata status */}
            {graphData && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Badge tone="neutral">
                  {pick(
                    `${graphData.nodes.length} 个节点 · ${graphData.edges.length} 条边`,
                    `${graphData.nodes.length} nodes · ${graphData.edges.length} edges`,
                  )}
                </Badge>
                {expandedCount > 0 && (
                  <Badge tone="sage">
                    {pick(`已展开 +${expandedCount}`, `+${expandedCount} expanded`)}
                  </Badge>
                )}
                {graphData.metadata.truncated && (
                  <Badge
                    tone="amber"
                    className="cursor-help"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    {pick(
                      `已截断（共 ${graphData.metadata.relatedCount} 个相关）`,
                      `Truncated (${graphData.metadata.relatedCount} related)`,
                    )}
                  </Badge>
                )}
              </div>
            )}

            {/* Relation Type filter pills */}
            {graphRelationTypes.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {graphRelationTypes.map(([rel, count]) => {
                  const active = activeRelFilters.has(rel);
                  return (
                    <button
                      key={rel}
                      type="button"
                      onClick={() => toggleRelFilter(rel)}
                      className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono-code text-[10px] transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--vermilion)] bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                          : 'border-[var(--hairline)] bg-[var(--parchment-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                      }`}
                    >
                      <span>{rel}</span>
                      <span className="text-[9.5px] opacity-70 tabular-nums">{count}</span>
                    </button>
                  );
                })}
                {activeRelFilters.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveRelFilters(new Set())}
                    className="px-1 text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] underline cursor-pointer"
                  >
                    {t('common.all')}
                  </button>
                )}
              </div>
            )}

            {/* Graph Canvas */}
            {graphLoading && !graphData ? (
              <div className="flex h-[240px] items-center justify-center rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-canvas)]">
                <Spinner label={pick('正在构建局部图谱…', 'Building local graph…')} />
              </div>
            ) : graphError ? (
              <div className="rounded-[6px] border border-[var(--crimson)]/25 bg-[var(--crimson-soft)] p-3 text-[12px] text-[var(--crimson)]">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{pick('无法加载局部图谱', 'Could not load local graph')}</span>
                </div>
                <p className="mt-1 mb-2 text-[11.5px] opacity-90">{graphError}</p>
                <Button size="xs" variant="secondary" onClick={() => void loadLocalGraph()}>
                  {pick('重试', 'Retry')}
                </Button>
              </div>
            ) : canvasNodes.length === 0 ? (
              <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-canvas)] py-6">
                <EmptyState
                  icon={<Network className="w-6 h-6" />}
                  title={pick('暂无局部图谱关联', 'No local graph links yet')}
                  description={pick(
                    '添加双向链接或 Relations，即可将当前笔记与相关概念连接起来。',
                    'Add wikilinks or relations to connect this note to neighboring concepts.',
                  )}
                />
              </div>
            ) : (
              <GraphCanvas
                nodes={canvasNodes}
                edges={canvasEdges}
                centerId={graphData?.centerId}
                selectedId={selectedNodeId}
                height={252}
                compact
                theme={theme}
                onSelectNode={(n) => setSelectedNodeId(n?.id ?? null)}
                onOpenNode={handleOpenGraphNode}
                onExpandNode={(n) => void handleExpandNeighbor(n)}
              />
            )}

            {/* Selected Neighbor Action Bar */}
            {selectedGraphNode ? (
              <div className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={
                          selectedGraphNode.resolved
                            ? {
                                backgroundColor: getNoteTypeColor(
                                  selectedGraphNode.noteType,
                                  true,
                                  palette,
                                ),
                              }
                            : {
                                border: `1.5px dashed ${palette.nodeUnresolvedStroke}`,
                              }
                        }
                      />
                      <span className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {prettyNodeTitle(selectedGraphNode.title || selectedGraphNode.id)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--ink-tertiary)]">
                      <span className="font-mono-code">
                        {selectedGraphNode.resolved
                          ? normalizeNoteType(selectedGraphNode.noteType)
                          : pick('未解析', 'unresolved')}
                      </span>
                      {(selectedGraphNode.permalink || selectedGraphNode.filePath) && (
                        <>
                          <span>·</span>
                          <span className="truncate font-mono-code text-[var(--ink-muted)]">
                            {selectedGraphNode.permalink || selectedGraphNode.filePath}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="primary"
                    className="flex-1"
                    disabled={!selectedGraphNode.resolved}
                    onClick={() => handleOpenGraphNode(selectedGraphNode)}
                  >
                    <ExternalLink className="w-3 h-3" />
                    {t('common.openNote')}
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    className="flex-1"
                    disabled={
                      !selectedGraphNode.resolved ||
                      expandingNodeId === selectedGraphNode.id
                    }
                    onClick={() => void handleExpandNeighbor(selectedGraphNode)}
                  >
                    {expandingNodeId === selectedGraphNode.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Share2 className="w-3 h-3" />
                    )}
                    {pick('展开', 'Expand')}
                  </Button>
                </div>
              </div>
            ) : (
              canvasNodes.length > 0 && (
                <div className="text-[11px] text-[var(--ink-muted)] px-0.5">
                  {pick(
                    '单击节点可查看或展开 · 双击打开笔记。',
                    'Click a node to inspect or expand · Double-click to open.',
                  )}
                </div>
              )
            )}
          </div>
        )}

        {/* 2. RELATIONS PANEL */}
        {activeTab === 'relations' && (
          <div className="p-2.5 space-y-3">
            {graphLoading && groupedRelations.total === 0 ? (
              <div className="py-8 flex justify-center">
                <Spinner label={pick('正在加载 Relations…', 'Loading relations…')} />
              </div>
            ) : groupedRelations.total === 0 ? (
              <EmptyState
                icon={<GitBranch className="w-6 h-6" />}
                title={pick('暂无 Relations 记录', 'No relations recorded')}
                description={pick(
                  '可在 Markdown 中使用类似 `- implements [[Spec]]` 的语法关联其他笔记。',
                  'Use relation lines like `- implements [[Spec]]` to link this note.',
                )}
              />
            ) : (
              groupedRelations.groups.map(([relationType, items]) => (
                <div key={relationType} className="space-y-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="font-mono-code text-[11px] font-semibold text-[var(--ink-secondary)]">
                      {relationType}
                    </span>
                    <span className="text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                      {items.length}
                    </span>
                  </div>
                  <ul className="m-0 list-none space-y-1 p-0">
                    {items.map((item) => (
                      <li key={item.key}>
                        <button
                          type="button"
                          disabled={!item.peerIdentifier}
                          onClick={() => {
                            if (item.peerIdentifier) {
                              onNavigateNote(item.peerIdentifier);
                            }
                          }}
                          className="flex w-full items-start gap-2 rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2 py-1.5 text-left transition-colors hover:border-[var(--hairline-strong)] hover:bg-[var(--parchment-hover)] disabled:opacity-60 disabled:cursor-default cursor-pointer"
                        >
                          {item.direction === 'outgoing' ? (
                            <ArrowUpRight className="mt-0.5 w-3.5 h-3.5 shrink-0 text-[var(--vermilion)]" />
                          ) : (
                            <ArrowDownLeft className="mt-0.5 w-3.5 h-3.5 shrink-0 text-[var(--cobalt)]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12px] font-medium text-[var(--ink-primary)]">
                                {item.peerTitle}
                              </span>
                              {!item.resolved && (
                                <Badge tone="amber" className="text-[9.5px] py-0 px-1">
                                  {pick('未解析', 'unresolved')}
                                </Badge>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--ink-muted)]">
                              <span>
                                {item.direction === 'outgoing'
                                  ? pick('出向', 'outgoing')
                                  : pick('入向', 'incoming')}
                              </span>
                              {item.context && (
                                <>
                                  <span>·</span>
                                  <span className="truncate italic">({item.context})</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        )}

        {/* 3. OBSERVATIONS PANEL */}
        {activeTab === 'observations' && (
          <div className="p-2.5 space-y-3">
            {graphLoading && groupedObservations.total === 0 ? (
              <div className="py-8 flex justify-center">
                <Spinner label={pick('正在加载 Observations…', 'Loading observations…')} />
              </div>
            ) : groupedObservations.total === 0 ? (
              <EmptyState
                icon={<MessageSquareQuote className="w-6 h-6" />}
                title={pick('暂无 Observations', 'No observations found')}
                description={pick(
                  '可在 Markdown 中添加结构化 Observations，例如 `- [decision] 内容 #tag (上下文)`。',
                  'Add structured observations like `- [decision] Content #tag (context)` in markdown.',
                )}
              />
            ) : (
              groupedObservations.groups.map(([category, items]) => (
                <div key={category} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <Badge tone={category === 'uncategorized' ? 'neutral' : 'cobalt'}>
                      [{category === 'uncategorized' ? pick('未分类', 'uncategorized') : category}]
                    </Badge>
                    <span className="text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                      {items.length}
                    </span>
                  </div>
                  <ul className="m-0 list-none space-y-1.5 p-0">
                    {items.map((obs) => (
                      <li
                        key={obs.key}
                        className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-2 text-[12px]"
                      >
                        <div className="leading-snug text-[var(--ink-primary)] break-words">
                          {obs.content}
                        </div>
                        {(obs.tags.length > 0 || obs.context || obs.line !== null) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {obs.tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-0.5 rounded bg-[var(--parchment-inset)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--ink-secondary)]"
                              >
                                <Hash className="w-2.5 h-2.5 opacity-60" />
                                {tag.replace(/^#/, '')}
                              </span>
                            ))}
                            {obs.context && (
                              <span className="text-[11px] italic text-[var(--ink-tertiary)]">
                                ({obs.context})
                              </span>
                            )}
                            {obs.line !== null && (
                              <span className="ml-auto font-mono-code text-[10px] text-[var(--ink-muted)] tabular-nums">
                                L{obs.line}
                              </span>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        )}

        {/* 4. SCHEMA VALIDATION PANEL */}
        {activeTab === 'schema' && (
          <div className="p-2.5 space-y-3">
            <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-2">
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
                  {pick('Schema 校验', 'Schema Check')}
                </div>
                <div className="truncate text-[11px] text-[var(--ink-tertiary)]">
                  {pick(
                    '校验 Frontmatter、Observations 与 Relations',
                    'Validate frontmatter, observations & relations',
                  )}
                </div>
              </div>
              <Button
                size="xs"
                variant="primary"
                disabled={schemaLoading}
                onClick={() => void handleValidateSchema()}
              >
                {schemaLoading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                {pick('校验笔记', 'Validate Note')}
              </Button>
            </div>

            {schemaError && (
              <div className="rounded-[6px] border border-[var(--crimson)]/25 bg-[var(--crimson-soft)] p-2.5 text-[12px] text-[var(--crimson)]">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{pick('校验出错', 'Validation error')}</span>
                </div>
                <div className="mt-1 text-[11.5px]">{schemaError}</div>
              </div>
            )}

            {!schemaReport && !schemaLoading && !schemaError && (
              <EmptyState
                icon={<FileCheck2 className="w-6 h-6" />}
                title={pick('尚未校验', 'Not validated yet')}
                description={pick(
                  '针对当前笔记对应的 Basic Memory Schema 定义执行校验。',
                  "Run schema validation against this note's Basic Memory schema definition.",
                )}
              />
            )}

            {schemaReport && (!schemaReport.hasSchemas || !entityValidation) && (
              <EmptyState
                icon={<FileCheck2 className="w-6 h-6" />}
                title={pick('该笔记类型暂无 Schema', 'No schema for this note type')}
                description={
                  schemaReport.noteType
                    ? pick(
                        `未找到对应类型“${schemaReport.noteType}”的 Basic Memory Schema 笔记。`,
                        `No Basic Memory schema note was found for type "${schemaReport.noteType}".`,
                      )
                    : pick(
                        '当前笔记未匹配到项目中任何已启用的 Schema 笔记。',
                        'This note does not match any active schema note in the project.',
                      )
                }
              />
            )}

            {entityValidation && (
              <div className="space-y-2.5">
                {/* Summary Card */}
                <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {entityValidation.passed && entityValidation.errors.length === 0 ? (
                      entityValidation.warnings.length > 0 ? (
                        <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--amber)]" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--sage)]" />
                      )
                    ) : (
                      <ShieldAlert className="w-4 h-4 shrink-0 text-[var(--crimson)]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-semibold text-[var(--ink-primary)]">
                        {entityValidation.schemaEntity || 'Schema'}
                      </div>
                      <div className="text-[10.5px] text-[var(--ink-tertiary)] tabular-nums">
                        {pick(
                          `${entityValidation.errors.length} 个错误 · ${entityValidation.warnings.length} 个警告`,
                          `${entityValidation.errors.length} errors · ${entityValidation.warnings.length} warnings`,
                        )}
                      </div>
                    </div>
                  </div>
                  <Badge
                    tone={
                      entityValidation.errors.length > 0 || !entityValidation.passed
                        ? 'crimson'
                        : entityValidation.warnings.length > 0
                          ? 'amber'
                          : 'sage'
                    }
                  >
                    {entityValidation.errors.length > 0 || !entityValidation.passed
                      ? pick('未通过', 'Failed')
                      : entityValidation.warnings.length > 0
                        ? pick('有警告', 'Warnings')
                        : pick('已通过', 'Passed')}
                  </Badge>
                </div>

                {/* Top-level Errors & Warnings */}
                {entityValidation.errors.length > 0 && (
                  <div className="space-y-1">
                    {entityValidation.errors.map((errText, idx) => (
                      <div
                        key={`err-${idx}`}
                        className="flex items-start gap-1.5 rounded-[5px] border border-[var(--crimson)]/25 bg-[var(--crimson-soft)] px-2 py-1.5 text-[11.5px] text-[var(--crimson)]"
                      >
                        <AlertCircle className="mt-0.5 w-3.5 h-3.5 shrink-0" />
                        <span className="break-words">{errText}</span>
                      </div>
                    ))}
                  </div>
                )}

                {entityValidation.warnings.length > 0 && (
                  <div className="space-y-1">
                    {entityValidation.warnings.map((warnText, idx) => (
                      <div
                        key={`warn-${idx}`}
                        className="flex items-start gap-1.5 rounded-[5px] border border-[var(--amber)]/25 bg-[var(--amber-soft)] px-2 py-1.5 text-[11.5px] text-[var(--amber)]"
                      >
                        <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0" />
                        <span className="break-words">{warnText}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Field-level Diagnostics */}
                {entityValidation.fieldResults.length > 0 && (
                  <div className="space-y-1">
                    <div className="px-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      {pick(
                        `字段检查（${entityValidation.fieldResults.length}）`,
                        `Fields (${entityValidation.fieldResults.length})`,
                      )}
                    </div>
                    <ul className="m-0 list-none space-y-1 p-0">
                      {entityValidation.fieldResults.map((fr, idx) => {
                        const kind = classifyFieldStatus(fr.status);
                        const valuesStr = formatSchemaValues(fr.values);
                        return (
                          <li
                            key={`${fr.fieldName}-${idx}`}
                            className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-1.5 text-[11.5px]"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {kind === 'pass' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--sage)]" />
                                ) : kind === 'warn' ? (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--amber)]" />
                                ) : (
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[var(--crimson)]" />
                                )}
                                <span className="truncate font-mono-code font-medium text-[var(--ink-primary)]">
                                  {fr.fieldName}
                                </span>
                                {fr.required && (
                                  <span className="text-[10px] text-[var(--vermilion)]">*</span>
                                )}
                              </div>
                              <Badge
                                tone={
                                  kind === 'pass'
                                    ? 'sage'
                                    : kind === 'warn'
                                      ? 'amber'
                                      : 'crimson'
                                }
                                className="text-[10px] py-0 px-1"
                              >
                                {fr.status}
                              </Badge>
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--ink-muted)]">
                              <span className="font-mono-code">{fr.fieldType}</span>
                              {valuesStr && (
                                <>
                                  <span>·</span>
                                  <span className="truncate text-[var(--ink-secondary)]">
                                    {valuesStr}
                                  </span>
                                </>
                              )}
                            </div>
                            {fr.message && (
                              <div className="mt-1 text-[11px] text-[var(--ink-secondary)] break-words">
                                {fr.message}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Unmatched Observations / Relations */}
                {Object.keys(entityValidation.unmatchedObservations).length > 0 && (
                  <div className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] p-2 text-[11px]">
                    <div className="font-medium text-[var(--ink-secondary)] mb-1">
                      {pick('未匹配的 Observations 分类', 'Unmatched Observation Categories')}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(entityValidation.unmatchedObservations).map(
                        ([cat, count]) => (
                          <Badge key={cat} tone="amber">
                            [{cat}] ×{count}
                          </Badge>
                        ),
                      )}
                    </div>
                  </div>
                )}

                {entityValidation.unmatchedRelations.length > 0 && (
                  <div className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] p-2 text-[11px]">
                    <div className="font-medium text-[var(--ink-secondary)] mb-1">
                      {pick('未匹配的 Relations', 'Unmatched Relations')}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {entityValidation.unmatchedRelations.map((rel) => (
                        <Badge key={rel} tone="amber">
                          {rel}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 5. OUTLINE PANEL */}
        {activeTab === 'outline' && (
          <div className="p-2.5">
            {headings.length === 0 ? (
              <EmptyState
                icon={<ListTree className="w-6 h-6" />}
                title={pick('当前笔记暂无标题', 'No headings in note')}
                description={pick(
                  'Markdown 标题（#、##、###）将显示在此处，便于快速跳转。',
                  'Markdown headings (#, ##, ###) will appear here for quick navigation.',
                )}
              />
            ) : (
              <ul className="m-0 list-none space-y-0.5 p-0">
                {headings.map((h) => {
                  const indent = Math.max(0, Math.min(5, h.level - 1)) * 12;
                  return (
                    <li key={`${h.line}-${h.slug}`}>
                      <button
                        type="button"
                        onClick={() => handleHeadingClick(h)}
                        style={{ paddingLeft: `${8 + indent}px` }}
                        className="flex w-full items-center justify-between gap-2 rounded-[4px] py-1.5 pr-2 text-left text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                      >
                        <span
                          className={`truncate ${
                            h.level === 1
                              ? 'font-semibold text-[var(--ink-primary)]'
                              : h.level === 2
                                ? 'font-medium'
                                : ''
                          }`}
                        >
                          {h.text}
                        </span>
                        <span className="shrink-0 font-mono-code text-[10px] text-[var(--ink-muted)] tabular-nums">
                          L{h.line}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
