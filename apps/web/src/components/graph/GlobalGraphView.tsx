import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CircleDot,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  Layers,
  LayoutGrid,
  Loader2,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { GraphEdge, GraphNode } from '@bms/shared';
import { api, ApiClientError } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Spinner,
  formatRelativeTime,
} from '../ui/Primitives';
import { GraphCanvas } from './GraphCanvas';
import {
  getGraphPalette,
  getNodeClusterKey,
  getNoteTypeColor,
  mergeGraphData,
  normalizeNoteType,
  prettyNodeTitle,
  resolveNodeIdentifier,
  type GraphLabelMode,
  type GraphLayoutMode,
} from './graphUtils';

const PAGE_SIZE = 100;
const MAX_AUTO_LOAD_BATCHES = 25;

export interface GlobalGraphViewProps {
  connectionId: string;
  project: string;
  onOpenNote?: (identifier: string, title?: string, filePath?: string) => void;
}

interface PaginationCursor {
  nextNodesPage: number;
  nextEdgesPage: number;
  nodesHasMore: boolean;
  edgesHasMore: boolean;
  totalNodesKnown: number;
  batchesLoaded: number;
}

const INITIAL_CURSOR: PaginationCursor = {
  nextNodesPage: 1,
  nextEdgesPage: 1,
  nodesHasMore: true,
  edgesHasMore: true,
  totalNodesKnown: 0,
  batchesLoaded: 0,
};

export function GlobalGraphView({
  connectionId,
  project,
  onOpenNote,
}: GlobalGraphViewProps) {
  const { t, pick } = useI18n();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const theme = useWorkbenchStore((s) => s.theme);
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  // Graph dataset state
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [cursor, setCursor] = useState<PaginationCursor>(INITIAL_CURSOR);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [expandingId, setExpandingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Layout, display & filter state
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('clustered');
  const [labelMode, setLabelMode] = useState<GraphLabelMode>('smart');
  const [repulsion, setRepulsion] = useState<number>(1);
  const [showClusterHulls, setShowClusterHulls] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [appliedPath, setAppliedPath] = useState('');
  const [activeNoteTypes, setActiveNoteTypes] = useState<Set<string>>(new Set());
  const [activeRelationTypes, setActiveRelationTypes] = useState<Set<string>>(new Set());
  const [showUnresolved, setShowUnresolved] = useState(true);
  // Default false so isolated schema/orphan notes don't shrink the connected network
  const [showIsolated, setShowIsolated] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Refs for progressive loading & outside-click popover dismiss
  const cursorRef = useRef<PaginationCursor>(INITIAL_CURSOR);
  const runIdRef = useRef(0);
  const stopAutoLoadRef = useRef(false);
  const mountedRef = useRef(true);
  const filterAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAutoLoadRef.current = true;
    };
  }, []);

  // Dismiss filter popover on outside click or Escape; Escape also closes detail card
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (!filtersOpen) return;
      if (filterAnchorRef.current && !filterAnchorRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (filtersOpen) {
        setFiltersOpen(false);
      } else if (selectedId) {
        setSelectedId(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filtersOpen, selectedId]);

  const palette = getGraphPalette(theme);

  const graphRef = useRef<{ nodes: GraphNode[]; edges: GraphEdge[] }>({
    nodes: [],
    edges: [],
  });

  const applyIncomingGraph = useCallback(
    (incomingNodes: GraphNode[], incomingEdges: GraphEdge[]) => {
      const merged = mergeGraphData(
        graphRef.current.nodes,
        graphRef.current.edges,
        incomingNodes,
        incomingEdges,
      );
      graphRef.current = { nodes: merged.nodes, edges: merged.edges };
      setNodes(merged.nodes);
      setEdges(merged.edges);
      return merged;
    },
    [],
  );

  const loadSingleBatch = useCallback(
    async (runId: number, pathScope: string): Promise<PaginationCursor | null> => {
      const current = cursorRef.current;
      const reqNodesPage = current.nodesHasMore ? current.nextNodesPage : 0;
      const reqEdgesPage = current.edgesHasMore ? current.nextEdgesPage : 0;
      if (reqNodesPage === 0 && reqEdgesPage === 0) return current;

      const batch = await api.getProjectGraphBatch(connectionId, project, {
        nodesPage: reqNodesPage,
        edgesPage: reqEdgesPage,
        pageSize: PAGE_SIZE,
        path: pathScope || undefined,
      });

      if (!mountedRef.current || runIdRef.current !== runId) {
        return null;
      }

      applyIncomingGraph(batch.nodes, batch.edges);

      const nextCursor: PaginationCursor = {
        nextNodesPage:
          reqNodesPage > 0 ? batch.nodesPage + 1 : current.nextNodesPage,
        nextEdgesPage:
          reqEdgesPage > 0 ? batch.edgesPage + 1 : current.nextEdgesPage,
        nodesHasMore: reqNodesPage > 0 ? batch.nodesHasMore : false,
        edgesHasMore: reqEdgesPage > 0 ? batch.edgesHasMore : false,
        totalNodesKnown:
          reqNodesPage > 0 && batch.totalNodesKnown > 0
            ? Math.max(current.totalNodesKnown, batch.totalNodesKnown)
            : current.totalNodesKnown,
        batchesLoaded: current.batchesLoaded + 1,
      };
      cursorRef.current = nextCursor;
      setCursor(nextCursor);
      return nextCursor;
    },
    [applyIncomingGraph, connectionId, project],
  );

  const resetAndLoadFirstBatch = useCallback(
    async (pathScope: string) => {
      stopAutoLoadRef.current = true;
      runIdRef.current += 1;
      const runId = runIdRef.current;

      graphRef.current = { nodes: [], edges: [] };
      cursorRef.current = { ...INITIAL_CURSOR };
      setNodes([]);
      setEdges([]);
      setCursor({ ...INITIAL_CURSOR });
      setSelectedId(null);
      setError(null);
      setLoadingAll(false);
      setLoadingBatch(true);

      try {
        await loadSingleBatch(runId, pathScope);
      } catch (err) {
        if (!mountedRef.current || runIdRef.current !== runId) return;
        const msg =
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : pickRef.current('加载项目图谱失败', 'Failed to load project graph');
        setError(msg);
      } finally {
        if (mountedRef.current && runIdRef.current === runId) {
          setLoadingBatch(false);
        }
      }
    },
    [loadSingleBatch],
  );

  useEffect(() => {
    void resetAndLoadFirstBatch(appliedPath);
  }, [connectionId, project, appliedPath, resetAndLoadFirstBatch]);

  const handleLoadNextBatch = useCallback(async () => {
    if (loadingBatch || loadingAll) return;
    if (!cursorRef.current.nodesHasMore && !cursorRef.current.edgesHasMore) return;
    const runId = runIdRef.current;
    setLoadingBatch(true);
    setError(null);
    try {
      await loadSingleBatch(runId, appliedPath);
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      const msg =
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : pick('加载下一批图谱数据失败', 'Failed to load next graph batch');
      setError(msg);
      pushToast({
        kind: 'error',
        title: pick('图谱批次加载失败', 'Graph batch failed'),
        detail: msg,
      });
    } finally {
      if (mountedRef.current && runIdRef.current === runId) {
        setLoadingBatch(false);
      }
    }
  }, [appliedPath, loadSingleBatch, loadingAll, loadingBatch, pick, pushToast]);

  const handleLoadAllPages = useCallback(async () => {
    if (loadingBatch || loadingAll) return;
    if (!cursorRef.current.nodesHasMore && !cursorRef.current.edgesHasMore) return;

    const runId = runIdRef.current;
    stopAutoLoadRef.current = false;
    setLoadingAll(true);
    setError(null);

    let fetchedInRun = 0;
    try {
      while (
        !stopAutoLoadRef.current &&
        mountedRef.current &&
        runIdRef.current === runId &&
        fetchedInRun < MAX_AUTO_LOAD_BATCHES &&
        (cursorRef.current.nodesHasMore || cursorRef.current.edgesHasMore)
      ) {
        const next = await loadSingleBatch(runId, appliedPath);
        if (!next) break;
        fetchedInRun += 1;
      }

      if (
        mountedRef.current &&
        runIdRef.current === runId &&
        !stopAutoLoadRef.current &&
        fetchedInRun >= MAX_AUTO_LOAD_BATCHES &&
        (cursorRef.current.nodesHasMore || cursorRef.current.edgesHasMore)
      ) {
        pushToast({
          kind: 'info',
          title: pick(
            `已加载 ${MAX_AUTO_LOAD_BATCHES} 批，自动暂停`,
            `Paused after ${MAX_AUTO_LOAD_BATCHES} batches`,
          ),
          detail: pick(
            '可再次点击“加载全部”，或缩小目录范围后继续。',
            'Click Load All again or narrow the folder path to continue.',
          ),
        });
      }
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      const msg =
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : pick('分页加载图谱时出错', 'Failed while loading graph pages');
      setError(msg);
      pushToast({
        kind: 'error',
        title: pick('图谱加载中断', 'Graph loading interrupted'),
        detail: msg,
      });
    } finally {
      if (mountedRef.current && runIdRef.current === runId) {
        setLoadingAll(false);
      }
    }
  }, [appliedPath, loadSingleBatch, loadingAll, loadingBatch, pick, pushToast]);

  const handleStopLoadingAll = useCallback(() => {
    stopAutoLoadRef.current = true;
  }, []);

  const handleOpenGraphNode = useCallback(
    (node: GraphNode) => {
      const identifier = resolveNodeIdentifier(node);
      if (!identifier) {
        pushToast({
          kind: 'warning',
          title: pick('未解析目标', 'Unresolved target'),
          detail: pick(
            `“${prettyNodeTitle(node.title)}”尚未对应实际的笔记文件。`,
            `"${prettyNodeTitle(node.title)}" does not correspond to a note file yet.`,
          ),
        });
        return;
      }
      if (onOpenNote) {
        onOpenNote(identifier, node.title, node.filePath ?? undefined);
      } else {
        openNoteTab({
          connectionId,
          project,
          identifier,
          title: node.title,
          filePath: node.filePath ?? undefined,
        });
      }
    },
    [connectionId, onOpenNote, openNoteTab, pick, project, pushToast],
  );

  const handleExpandNeighborhood = useCallback(
    async (node: GraphNode) => {
      const identifier = resolveNodeIdentifier(node);
      if (!identifier) {
        pushToast({
          kind: 'warning',
          title: pick('无法展开未解析目标', 'Cannot expand unresolved target'),
          detail: pick(
            '仅已解析的笔记支持展开 Basic Memory 邻域。',
            'Only resolved notes have Basic Memory neighborhoods.',
          ),
        });
        return;
      }
      const runId = runIdRef.current;
      setExpandingId(node.id);
      try {
        const local = await api.getLocalGraph(connectionId, project, {
          identifier,
          depth: 1,
          since: '365d',
          maxRelated: 100,
        });
        if (!mountedRef.current || runIdRef.current !== runId) return;
        const merged = applyIncomingGraph(local.nodes, local.edges);
        pushToast({
          kind: 'success',
          title: pick(
            `已展开“${prettyNodeTitle(node.title)}”`,
            `Expanded "${prettyNodeTitle(node.title)}"`,
          ),
          detail:
            merged.addedNodes > 0 || merged.addedEdges > 0
              ? pick(
                  `新增 ${merged.addedNodes} 篇笔记、${merged.addedEdges} 条关系。`,
                  `Merged +${merged.addedNodes} notes and +${merged.addedEdges} relations.`,
                )
              : pick(
                  '该节点的 1 跳邻域笔记与关系均已加载。',
                  'All 1-hop neighborhood notes and relations were already loaded.',
                ),
        });
      } catch (err) {
        if (!mountedRef.current || runIdRef.current !== runId) return;
        const msg =
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : pick('展开邻域失败', 'Failed to expand neighborhood');
        pushToast({
          kind: 'error',
          title: pick('展开邻域失败', 'Neighborhood expansion failed'),
          detail: msg,
        });
      } finally {
        if (mountedRef.current && runIdRef.current === runId) {
          setExpandingId(null);
        }
      }
    },
    [applyIncomingGraph, connectionId, pick, project, pushToast],
  );

  // Available filter facets derived from loaded data
  const availableNoteTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of nodes) {
      if (!n.resolved) continue;
      const type = normalizeNoteType(n.noteType);
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [nodes]);

  const availableRelationTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of edges) {
      const type = e.relationType || 'links_to';
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [edges]);

  // Apply interactive graph filters
  const {
    visibleNodes,
    visibleEdges,
    unresolvedCount,
    isolatedTotalCount,
    hiddenIsolatedCount,
  } = useMemo(() => {
    let unresolved = 0;
    for (const n of nodes) {
      if (!n.resolved) unresolved += 1;
    }

    const candidateNodes = nodes.filter((n) => {
      if (!n.resolved && !showUnresolved) return false;
      if (activeNoteTypes.size > 0 && n.resolved) {
        if (!activeNoteTypes.has(normalizeNoteType(n.noteType))) return false;
      }
      return true;
    });
    const candidateIds = new Set(candidateNodes.map((n) => n.id));

    const filteredEdges = edges.filter((e) => {
      if (!candidateIds.has(e.source) || !candidateIds.has(e.target)) return false;
      if (!showUnresolved && !e.resolved) return false;
      if (activeRelationTypes.size > 0 && !activeRelationTypes.has(e.relationType)) {
        return false;
      }
      return true;
    });

    const connectedIds = new Set<string>();
    for (const e of filteredEdges) {
      connectedIds.add(e.source);
      connectedIds.add(e.target);
    }

    let isolatedTotal = 0;
    for (const n of candidateNodes) {
      if (!connectedIds.has(n.id)) isolatedTotal += 1;
    }

    let finalNodes = candidateNodes;
    let hiddenIsolated = 0;
    // Only hide isolated nodes when there are actual connected nodes to display
    if (!showIsolated && connectedIds.size > 0 && isolatedTotal > 0) {
      finalNodes = candidateNodes.filter((n) => connectedIds.has(n.id));
      hiddenIsolated = isolatedTotal;
    }

    const finalNodeIds = new Set(finalNodes.map((n) => n.id));
    const finalEdges = filteredEdges.filter(
      (e) => finalNodeIds.has(e.source) && finalNodeIds.has(e.target),
    );

    return {
      visibleNodes: finalNodes,
      visibleEdges: finalEdges,
      unresolvedCount: unresolved,
      isolatedTotalCount: isolatedTotal,
      hiddenIsolatedCount: hiddenIsolated,
    };
  }, [activeNoteTypes, activeRelationTypes, edges, nodes, showIsolated, showUnresolved]);

  const nodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const selectedNode = useMemo(() => {
    if (!selectedId) return null;
    return nodeById.get(selectedId) ?? null;
  }, [nodeById, selectedId]);

  const selectedRelations = useMemo(() => {
    if (!selectedNode) {
      return {
        outgoing: [] as Array<{ edge: GraphEdge; peer: GraphNode | null }>,
        incoming: [] as Array<{ edge: GraphEdge; peer: GraphNode | null }>,
      };
    }
    const outgoing: Array<{ edge: GraphEdge; peer: GraphNode | null }> = [];
    const incoming: Array<{ edge: GraphEdge; peer: GraphNode | null }> = [];
    for (const edge of edges) {
      if (edge.source === selectedNode.id) {
        outgoing.push({ edge, peer: nodeById.get(edge.target) ?? null });
      } else if (edge.target === selectedNode.id) {
        incoming.push({ edge, peer: nodeById.get(edge.source) ?? null });
      }
    }
    return { outgoing, incoming };
  }, [edges, nodeById, selectedNode]);

  const hasMore = cursor.batchesLoaded > 0 && (cursor.nodesHasMore || cursor.edgesHasMore);

  const activeFilterCount =
    (appliedPath ? 1 : 0) +
    activeNoteTypes.size +
    activeRelationTypes.size +
    (!showUnresolved ? 1 : 0) +
    (showIsolated ? 1 : 0) +
    (labelMode !== 'smart' ? 1 : 0) +
    (Math.abs(repulsion - 1) > 0.02 ? 1 : 0) +
    (layoutMode === 'clustered' && !showClusterHulls ? 1 : 0);

  const hasResettableFilters =
    activeFilterCount > 0 || searchQuery.trim().length > 0;

  const toggleNoteType = (noteType: string) => {
    setActiveNoteTypes((prev) => {
      const next = new Set(prev);
      if (next.has(noteType)) next.delete(noteType);
      else next.add(noteType);
      return next;
    });
  };

  const toggleRelationType = (relType: string) => {
    setActiveRelationTypes((prev) => {
      const next = new Set(prev);
      if (next.has(relType)) next.delete(relType);
      else next.add(relType);
      return next;
    });
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setPathInput('');
    setAppliedPath('');
    setActiveNoteTypes(new Set());
    setActiveRelationTypes(new Set());
    setShowUnresolved(true);
    setShowIsolated(false);
    setLabelMode('smart');
    setRepulsion(1);
    setShowClusterHulls(true);
  };

  const handleApplyPath = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pathInput.trim().replace(/^\/+|\/+$/g, '');
    if (cleaned === appliedPath) {
      void resetAndLoadFirstBatch(cleaned);
    } else {
      setAppliedPath(cleaned);
    }
  };

  const layoutOptions: Array<{
    id: GraphLayoutMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'clustered', label: pick('聚类', 'Clustered'), icon: LayoutGrid },
    { id: 'radial', label: pick('环形', 'Radial'), icon: CircleDot },
    { id: 'force', label: pick('力导', 'Force'), icon: Sparkles },
  ];

  const labelModeOptions: Array<{ id: GraphLabelMode; label: string }> = [
    { id: 'smart', label: pick('智能', 'Smart') },
    { id: 'all', label: pick('全部', 'All') },
    { id: 'hover', label: pick('仅悬停', 'Hover') },
  ];

  return (
    <div className="relative h-full w-full overflow-hidden bg-[var(--parchment-canvas)]">
      {/* Full-Bleed Canvas / Loading / Empty Layer */}
      <div className="absolute inset-0">
        {nodes.length === 0 && loadingBatch ? (
          <div className="flex h-full w-full items-center justify-center bg-[var(--parchment-canvas)]">
            <Spinner
              label={pick(
                `正在加载 ${project} 的知识图谱…`,
                `Loading knowledge graph for ${project}…`,
              )}
            />
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center bg-[var(--parchment-canvas)]">
            <EmptyState
              icon={<Network className="w-8 h-8" />}
              title={
                nodes.length === 0
                  ? pick('该项目图谱暂无笔记', 'No notes found in this project graph')
                  : pick('当前筛选条件下没有匹配节点', 'No nodes match the current filters')
              }
              description={
                nodes.length === 0
                  ? appliedPath
                    ? pick(
                        `目录“${appliedPath}”下未找到笔记或关系。`,
                        `No notes or relations matched folder path "${appliedPath}".`,
                      )
                    : pick(
                        '在笔记中添加双向链接或 Relations 后，项目图谱将自动呈现。',
                        'Create notes with wikilinks or relations to populate the project graph.',
                      )
                  : pick(
                      '请调整笔记类型、关系类型或显示选项以查看节点。',
                      'Adjust your note type, relation type, or visibility filters to reveal nodes.',
                    )
              }
              action={
                hasResettableFilters ? (
                  <Button size="sm" variant="secondary" onClick={handleResetFilters}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    {pick('重置筛选', 'Reset Filters')}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <GraphCanvas
            nodes={visibleNodes}
            edges={visibleEdges}
            selectedId={selectedId}
            highlightQuery={searchQuery}
            height="100%"
            theme={theme}
            layoutMode={layoutMode}
            labelMode={labelMode}
            repulsion={repulsion}
            showClusterHulls={showClusterHulls}
            onSelectNode={(n) => setSelectedId(n?.id ?? null)}
            onOpenNode={handleOpenGraphNode}
            onExpandNode={(n) => void handleExpandNeighborhood(n)}
          />
        )}
      </div>

      {/* TOP-LEFT FLOATING GLASS HUD: Search + Layout Switcher + Filters Popover */}
      <div
        ref={filterAnchorRef}
        className="pointer-events-none absolute top-3.5 left-3.5 z-20 flex flex-col items-start gap-2 max-w-[calc(100%-24px)]"
      >
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--hairline-strong)] bg-[var(--glass-bg)] backdrop-blur-md p-1.5 shadow-[var(--shadow-popover)]">
          {/* Compact icon-prefixed graph search */}
          <div className="relative w-40 sm:w-52">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={pick('搜索高亮节点…', 'Search graph…')}
              aria-label={pick('在图谱中搜索节点', 'Search nodes in graph')}
              className="h-7 w-full rounded-lg bg-[var(--parchment-inset)]/80 pl-8 pr-6 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] border border-[var(--hairline)] focus:outline-none focus:border-[var(--vermilion)] focus:bg-[var(--parchment-elevated)] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={pick('清空图谱搜索', 'Clear graph search')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <span className="hidden sm:block h-4 w-px bg-[var(--hairline-strong)]" />

          {/* 3-Layout Segmented Switcher */}
          <div
            role="radiogroup"
            aria-label={pick('图谱布局模式', 'Graph layout mode')}
            className="inline-flex items-center rounded-lg border border-[var(--hairline)] bg-[var(--parchment-inset)]/75 p-0.5"
          >
            {layoutOptions.map((opt) => {
              const Icon = opt.icon;
              const active = layoutMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setLayoutMode(opt.id)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-[var(--parchment-elevated)] text-[var(--vermilion)] shadow-xs'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <span className="h-4 w-px bg-[var(--hairline-strong)]" />

          {/* Filters Popover Trigger */}
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors cursor-pointer ${
              filtersOpen || activeFilterCount > 0
                ? 'bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{pick('筛选', 'Filters')}</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--vermilion)] px-1 text-[10px] font-semibold text-white tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Subtle Contextual Chips beneath Top-Left Bar (Hidden Isolated + Active Folder Scope) */}
        {!filtersOpen && (hiddenIsolatedCount > 0 || appliedPath) && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            {hiddenIsolatedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowIsolated(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hairline-strong)] bg-[var(--glass-bg)] backdrop-blur-md px-2.5 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--vermilion)]/40 shadow-xs transition-colors cursor-pointer"
              >
                <Eye className="w-3 h-3 text-[var(--ink-muted)]" />
                <span className="tabular-nums">
                  {pick(
                    `已隐藏 ${hiddenIsolatedCount} 个孤立节点`,
                    `${hiddenIsolatedCount} isolated hidden`,
                  )}
                </span>
                <span className="text-[var(--vermilion)] font-semibold">
                  · {pick('显示', 'Show')}
                </span>
              </button>
            )}
            {appliedPath && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--vermilion)]/30 bg-[var(--glass-bg)] backdrop-blur-md px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] shadow-xs">
                <FolderOpen className="w-3 h-3 text-[var(--vermilion)]" />
                <span className="font-mono-code text-[10.5px]">{appliedPath}</span>
                <button
                  type="button"
                  onClick={() => {
                    setPathInput('');
                    setAppliedPath('');
                  }}
                  aria-label={pick('清除目录限定', 'Clear folder scope')}
                  className="rounded-full p-0.5 text-[var(--ink-muted)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
        )}

        {/* FLOATING FILTER POPOVER CARD */}
        {filtersOpen && (
          <div
            role="dialog"
            aria-label={pick('图谱筛选与显示设置', 'Graph filters and display settings')}
            className="pointer-events-auto w-[348px] max-w-[calc(100vw-1.75rem)] max-h-[calc(100vh-140px)] overflow-y-auto rounded-xl border border-[var(--hairline-strong)] bg-[var(--glass-bg-strong)] backdrop-blur-xl p-3.5 shadow-[var(--shadow-popover)] space-y-3.5"
          >
            {/* Popover Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                {pick('筛选与视图设置', 'Filters & Display')}
              </div>
              <div className="flex items-center gap-1">
                {hasResettableFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {pick('重置', 'Reset')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  aria-label={pick('关闭筛选面板', 'Close filter panel')}
                  className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Folder Scope Input */}
            <div className="space-y-1.5">
              <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {pick('目录范围', 'Folder Scope')}
              </label>
              <form onSubmit={handleApplyPath} className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <FolderOpen className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <Input
                    value={pathInput}
                    onChange={(e) => setPathInput(e.target.value)}
                    placeholder={pick('如 concepts 或 specs', 'e.g. concepts or specs')}
                    className="h-7.5 pl-8 text-[12px] font-mono-code"
                  />
                </div>
                <Button type="submit" size="xs" variant="secondary">
                  {pick('限定', 'Scope')}
                </Button>
                {appliedPath && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setPathInput('');
                      setAppliedPath('');
                    }}
                    title={pick('清除目录范围', 'Clear folder scope')}
                    className="px-1.5"
                  >
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </form>
            </div>

            {/* Label Density & Spacing */}
            <div className="space-y-3 border-t border-[var(--hairline)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {pick('标签密度', 'Label Density')}
                </span>
                <div className="inline-flex items-center rounded-lg border border-[var(--hairline)] bg-[var(--parchment-inset)] p-0.5">
                  {labelModeOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLabelMode(opt.id)}
                      className={`h-6 rounded-[5px] px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                        labelMode === opt.id
                          ? 'bg-[var(--parchment-elevated)] text-[var(--vermilion)] shadow-xs'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-medium text-[var(--ink-secondary)]">
                    {pick('节点间距', 'Node Spacing')}
                  </span>
                  <span className="font-mono-code text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                    {repulsion.toFixed(2)}×
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">
                    {pick('紧凑', 'Compact')}
                  </span>
                  <input
                    type="range"
                    min={0.6}
                    max={1.8}
                    step={0.05}
                    value={repulsion}
                    onChange={(e) => setRepulsion(parseFloat(e.target.value))}
                    aria-label={pick('节点间距调节', 'Node spacing multiplier')}
                    className="h-1.5 flex-1 cursor-pointer accent-[var(--vermilion)]"
                  />
                  <span className="text-[10.5px] text-[var(--ink-muted)] shrink-0">
                    {pick('宽松', 'Spacious')}
                  </span>
                </div>
              </div>

              {/* Visibility Toggles */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowUnresolved((v) => !v)}
                  className={`inline-flex h-6.5 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                    showUnresolved
                      ? 'border-[var(--vermilion)]/40 bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                      : 'border-[var(--hairline)] bg-[var(--parchment-canvas)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full border border-dashed border-current" />
                  <span>{pick('未解析目标', 'Unresolved')}</span>
                  {unresolvedCount > 0 && (
                    <span className="text-[10px] opacity-80 tabular-nums">
                      {unresolvedCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowIsolated((v) => !v)}
                  className={`inline-flex h-6.5 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                    showIsolated
                      ? 'border-[var(--vermilion)]/40 bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                      : 'border-[var(--hairline)] bg-[var(--parchment-canvas)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{pick('孤立节点', 'Isolated')}</span>
                  {isolatedTotalCount > 0 && (
                    <span className="text-[10px] opacity-80 tabular-nums">
                      {isolatedTotalCount}
                    </span>
                  )}
                </button>

                {layoutMode === 'clustered' && (
                  <button
                    type="button"
                    onClick={() => setShowClusterHulls((v) => !v)}
                    className={`inline-flex h-6.5 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                      showClusterHulls
                        ? 'border-[var(--vermilion)]/40 bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                        : 'border-[var(--hairline)] bg-[var(--parchment-canvas)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span>{pick('聚类区域', 'Cluster Halos')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Note Type Pills */}
            {availableNoteTypes.length > 0 && (
              <div className="space-y-1.5 border-t border-[var(--hairline)] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    {pick('笔记类型', 'Note Types')}
                  </span>
                  {activeNoteTypes.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveNoteTypes(new Set())}
                      className="text-[10.5px] text-[var(--vermilion)] hover:underline cursor-pointer"
                    >
                      {t('common.all')}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableNoteTypes.map(([type, count]) => {
                    const active = activeNoteTypes.has(type);
                    const color = getNoteTypeColor(type, true, palette);
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => toggleNoteType(type)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--vermilion)] bg-[var(--vermilion-soft)] text-[var(--ink-primary)]'
                            : 'border-[var(--hairline)] bg-[var(--parchment-canvas)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span>{type}</span>
                        <span className="text-[10px] text-[var(--ink-muted)] tabular-nums">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Relation Type Pills */}
            {availableRelationTypes.length > 0 && (
              <div className="space-y-1.5 border-t border-[var(--hairline)] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    {pick('关系类型', 'Relation Types')}
                  </span>
                  {activeRelationTypes.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveRelationTypes(new Set())}
                      className="text-[10.5px] text-[var(--vermilion)] hover:underline cursor-pointer"
                    >
                      {t('common.all')}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                  {availableRelationTypes.map(([rel, count]) => {
                    const active = activeRelationTypes.has(rel);
                    return (
                      <button
                        key={rel}
                        type="button"
                        onClick={() => toggleRelationType(rel)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-code text-[10.5px] transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--vermilion)] bg-[var(--vermilion-soft)] text-[var(--vermilion)]'
                            : 'border-[var(--hairline)] bg-[var(--parchment-canvas)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                        }`}
                      >
                        <span>{rel}</span>
                        <span className="text-[10px] text-[var(--ink-muted)] tabular-nums">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* TOP-RIGHT FLOATING STATUS PILL */}
      <div className="absolute top-3.5 right-3.5 z-20 flex items-center gap-1.5 rounded-xl border border-[var(--hairline-strong)] bg-[var(--glass-bg)] backdrop-blur-md px-2.5 py-1.5 shadow-[var(--shadow-popover)]">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)] tabular-nums">
          <span className="h-2 w-2 rounded-full bg-[var(--vermilion)]/80" />
          <span>
            {pick(
              `${visibleNodes.length} 篇笔记 · ${visibleEdges.length} 条关系`,
              `${visibleNodes.length} notes · ${visibleEdges.length} relations`,
            )}
          </span>
        </div>

        {(loadingBatch || loadingAll) && (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--vermilion)]" />
        )}

        {loadingAll ? (
          <Button variant="danger" size="xs" onClick={handleStopLoadingAll}>
            <Square className="w-2.5 h-2.5 fill-current" />
            {pick('停止', 'Stop')}
          </Button>
        ) : (
          hasMore && (
            <>
              <span className="mx-0.5 h-3.5 w-px bg-[var(--hairline-strong)]" />
              <Button
                variant="ghost"
                size="xs"
                disabled={loadingBatch}
                onClick={() => void handleLoadNextBatch()}
                title={pick('加载下一页图谱数据', 'Load next page of graph data')}
              >
                <Download className="w-3 h-3" />
                {pick('加载更多', 'Load More')}
              </Button>
              <Button
                variant="primary"
                size="xs"
                disabled={loadingBatch}
                onClick={() => void handleLoadAllPages()}
                title={pick('加载项目全部图谱分页', 'Load all graph pages')}
              >
                <Layers className="w-3 h-3" />
                {pick('加载全部', 'Load All')}
              </Button>
            </>
          )
        )}

        <span className="mx-0.5 h-3.5 w-px bg-[var(--hairline-strong)]" />
        <button
          type="button"
          disabled={loadingBatch || loadingAll}
          onClick={() => void resetAndLoadFirstBatch(appliedPath)}
          title={pick('重新加载图谱', 'Refresh graph')}
          aria-label={pick('重新加载图谱', 'Refresh graph')}
          className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] disabled:opacity-40 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingBatch ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* FLOATING ERROR PILL (only on error) */}
      {error && (
        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-xl border border-[var(--crimson)]/30 bg-[var(--glass-bg-strong)] backdrop-blur-md px-3 py-2 text-[12px] text-[var(--crimson)] shadow-[var(--shadow-popover)] max-w-[calc(100vw-2rem)]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{error}</span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void resetAndLoadFirstBatch(appliedPath)}
          >
            {pick('重试', 'Retry')}
          </Button>
        </div>
      )}

      {/* FLOATING RIGHT DETAIL CARD (when a node is selected) */}
      {selectedNode && (
        <aside
          aria-label={pick('选中节点详情', 'Selected node details')}
          className="absolute top-16 right-3.5 bottom-4 z-20 flex w-80 max-w-[calc(100vw-1.75rem)] flex-col rounded-xl border border-[var(--hairline-strong)] bg-[var(--glass-bg-strong)] backdrop-blur-xl shadow-[var(--shadow-popover)] overflow-hidden"
        >
          {/* Card Header */}
          <div className="flex items-start justify-between gap-2 border-b border-[var(--hairline)] px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={
                    selectedNode.resolved
                      ? {
                          backgroundColor: getNoteTypeColor(
                            selectedNode.noteType,
                            true,
                            palette,
                          ),
                        }
                      : {
                          border: `1.5px dashed ${palette.nodeUnresolvedStroke}`,
                        }
                  }
                />
                <h3 className="m-0 truncate text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {prettyNodeTitle(selectedNode.title || selectedNode.id)}
                </h3>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge tone={selectedNode.resolved ? 'neutral' : 'amber'}>
                  {selectedNode.resolved
                    ? normalizeNoteType(selectedNode.noteType)
                    : pick('未解析目标', 'unresolved')}
                </Badge>
                {selectedNode.resolved && (
                  <Badge tone="accent">{getNodeClusterKey(selectedNode)}</Badge>
                )}
                {selectedNode.updatedAt && (
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    {formatRelativeTime(selectedNode.updatedAt)}
                  </span>
                )}
              </div>

              {(selectedNode.permalink || selectedNode.filePath) && (
                <div className="mt-1.5 break-all font-mono-code text-[10.5px] text-[var(--ink-tertiary)]">
                  {selectedNode.permalink || selectedNode.filePath}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label={pick('关闭节点详情', 'Close node details')}
              className="rounded-lg p-1 text-[var(--ink-muted)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2 border-b border-[var(--hairline)] px-3.5 py-2.5">
            <Button
              variant="primary"
              size="xs"
              className="flex-1"
              disabled={!selectedNode.resolved}
              onClick={() => handleOpenGraphNode(selectedNode)}
            >
              <ExternalLink className="w-3 h-3" />
              {t('common.openNote')}
            </Button>
            <Button
              variant="secondary"
              size="xs"
              className="flex-1"
              disabled={!selectedNode.resolved || expandingId === selectedNode.id}
              onClick={() => void handleExpandNeighborhood(selectedNode)}
            >
              {expandingId === selectedNode.id ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Share2 className="w-3 h-3" />
              )}
              {pick('展开 1 跳邻域', 'Expand 1-hop')}
            </Button>
          </div>

          {/* Scrollable Outgoing & Incoming Relations */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-4">
            <div>
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1">
                  <ArrowUpRight className="w-3 h-3 text-[var(--vermilion)]" />
                  {pick('出向关系', 'Outgoing')}
                </span>
                <span className="tabular-nums">{selectedRelations.outgoing.length}</span>
              </div>
              {selectedRelations.outgoing.length === 0 ? (
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  {pick('暂无已加载的出向关系。', 'No outgoing relations loaded.')}
                </div>
              ) : (
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {selectedRelations.outgoing.map(({ edge, peer }) => (
                    <li
                      key={edge.id}
                      className="flex items-center justify-between gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--parchment-canvas)]/80 px-2.5 py-1.5 hover:border-[var(--hairline-strong)] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(edge.target)}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <div className="font-mono-code text-[10px] text-[var(--vermilion)]">
                          {edge.relationType}
                        </div>
                        <div className="truncate text-[12px] font-medium text-[var(--ink-primary)] group-hover:underline">
                          {prettyNodeTitle(peer?.title ?? edge.target)}
                        </div>
                      </button>
                      {peer?.resolved && (
                        <button
                          type="button"
                          onClick={() => handleOpenGraphNode(peer)}
                          title={t('common.openNote')}
                          className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1">
                  <ArrowDownLeft className="w-3 h-3 text-[var(--cobalt)]" />
                  {pick('入向关系', 'Incoming')}
                </span>
                <span className="tabular-nums">{selectedRelations.incoming.length}</span>
              </div>
              {selectedRelations.incoming.length === 0 ? (
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  {pick('暂无已加载的入向关系。', 'No incoming relations loaded.')}
                </div>
              ) : (
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {selectedRelations.incoming.map(({ edge, peer }) => (
                    <li
                      key={edge.id}
                      className="flex items-center justify-between gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--parchment-canvas)]/80 px-2.5 py-1.5 hover:border-[var(--hairline-strong)] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(edge.source)}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <div className="font-mono-code text-[10px] text-[var(--cobalt)]">
                          {edge.relationType}
                        </div>
                        <div className="truncate text-[12px] font-medium text-[var(--ink-primary)] group-hover:underline">
                          {prettyNodeTitle(peer?.title ?? edge.source)}
                        </div>
                      </button>
                      {peer?.resolved && (
                        <button
                          type="button"
                          onClick={() => handleOpenGraphNode(peer)}
                          title={t('common.openNote')}
                          className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
