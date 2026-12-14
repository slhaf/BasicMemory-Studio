import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  Folder,
  GitBranch,
  Layers,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BmProject,
  FrontmatterInventoryItem,
  ProjectInfoSummary,
  SearchItemKind,
  SearchMode,
  SearchResultItem,
} from '@bms/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Spinner,
  formatRelativeTime,
} from '../ui/Primitives';

export interface SearchViewProps {
  connectionId: string;
  activeProject: string | null;
  projects: BmProject[];
  projectInfo?: ProjectInfoSummary | null;
}

type SearchSubMode = 'search' | 'metadata';
type ScopeMode = 'current' | 'selected' | 'all';
type FilterOperator = 'equals' | '$contains' | '$in' | '$gte' | '$lte' | '$exists';

interface FilterRuleRow {
  id: string;
  field: string;
  operator: FilterOperator;
  value: string;
}

const SEARCH_MODE_VALUES: SearchMode[] = [
  'hybrid',
  'text',
  'semantic',
  'title',
  'permalink',
];

const ITEM_KIND_VALUES: SearchItemKind[] = ['note', 'observation', 'relation'];

const TIMEFRAME_VALUES = ['all', '1d', '7d', '30d', '90d', '365d'] as const;

const SEARCH_FILTER_OPERATOR_VALUES: FilterOperator[] = [
  'equals',
  '$contains',
  '$exists',
  '$gte',
  '$lte',
];

const METADATA_OPERATOR_VALUES: FilterOperator[] = [
  'equals',
  '$contains',
  '$in',
  '$gte',
  '$lte',
  '$exists',
];

const DEFAULT_PROJECTED_COLUMNS = ['type', 'status', 'tags', 'priority'];

function makeRowId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function parseScalarValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}

function buildFiltersRecord(rows: FilterRuleRow[]): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  for (const row of rows) {
    const key = row.field.trim();
    if (!key) continue;

    if (row.operator === '$exists') {
      const existsBool = row.value.trim().toLowerCase() !== 'false';
      const existing = filters[key];
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        filters[key] = { ...(existing as Record<string, unknown>), $exists: existsBool };
      } else {
        filters[key] = { $exists: existsBool };
      }
      continue;
    }

    const rawVal = row.value.trim();
    if (!rawVal) continue;

    if (row.operator === 'equals') {
      filters[key] = parseScalarValue(rawVal);
      continue;
    }

    if (row.operator === '$in') {
      const list = rawVal
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map(parseScalarValue);
      if (list.length === 0) continue;
      const existing = filters[key];
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        filters[key] = { ...(existing as Record<string, unknown>), $in: list };
      } else {
        filters[key] = { $in: list };
      }
      continue;
    }

    const opVal = row.operator === '$contains' ? rawVal : parseScalarValue(rawVal);
    const existing = filters[key];
    if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
      filters[key] = { ...(existing as Record<string, unknown>), [row.operator]: opVal };
    } else {
      filters[key] = { [row.operator]: opVal };
    }
  }
  return filters;
}

function formatRelevanceBadge(
  item: SearchResultItem,
  isZh: boolean,
): {
  label: string;
  tone: 'accent' | 'cobalt' | 'neutral' | 'sage' | 'amber';
} | null {
  switch (item.scoreKind) {
    case 'semantic':
      return {
        label: isZh
          ? `相似度 ${Math.round(item.score * 100)}%`
          : `${Math.round(item.score * 100)}% sim`,
        tone: 'cobalt',
      };
    case 'hybrid':
      return {
        label: isZh
          ? `融合分 ${item.score.toFixed(2)}`
          : `${item.score.toFixed(2)} fused`,
        tone: 'accent',
      };
    case 'bm25':
      return {
        label: `BM25 ${Math.abs(item.score).toFixed(2)}`,
        tone: 'neutral',
      };
    case 'none':
      return null;
  }
}

function formatPaginationSummary(params: {
  currentPage: number;
  pageSize: number;
  resultCount: number;
  total: number;
  totalIsExact: boolean;
  hasMore: boolean;
  isZh: boolean;
}): string {
  const { currentPage, pageSize, resultCount, total, totalIsExact, hasMore, isZh } = params;
  if (resultCount === 0 && currentPage === 1) {
    return isZh ? '无匹配结果' : 'No matching results';
  }
  const offset = (currentPage - 1) * pageSize;
  const shownEnd = offset + resultCount;
  if (totalIsExact) {
    const start = resultCount > 0 ? offset + 1 : 0;
    return isZh
      ? `显示第 ${start}–${shownEnd} 条，共 ${total} 条结果`
      : `Showing ${start}–${shownEnd} of ${total} results`;
  }
  if (hasMore) {
    return isZh
      ? `已显示 ${Math.max(shownEnd, total)}+ 条结果`
      : `Showing ${Math.max(shownEnd, total)}+ results`;
  }
  return isZh ? `共 ${shownEnd} 条结果` : `Showing ${shownEnd} results`;
}

function formatCellValue(value: unknown): React.ReactNode {
  if (value === undefined || value === null || value === '') {
    return <span className="text-[var(--ink-muted)]">—</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-[var(--ink-muted)]">—</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {value.slice(0, 5).map((entry, idx) => (
          <Badge key={`${String(entry)}-${idx}`} tone="neutral">
            {String(entry)}
          </Badge>
        ))}
        {value.length > 5 && (
          <Badge tone="neutral">+{value.length - 5}</Badge>
        )}
      </div>
    );
  }
  if (typeof value === 'boolean') {
    return <Badge tone={value ? 'sage' : 'neutral'}>{value ? 'true' : 'false'}</Badge>;
  }
  if (typeof value === 'object') {
    return (
      <span className="font-mono-code text-[11.5px] text-[var(--ink-secondary)] break-all">
        {JSON.stringify(value)}
      </span>
    );
  }
  return <span className="text-[var(--ink-primary)]">{String(value)}</span>;
}

function renderKindBadge(
  kind: SearchResultItem['kind'],
  isZh: boolean,
): React.ReactNode {
  if (kind === 'observation') {
    return (
      <Badge tone="sage">
        <MessageSquare className="w-3 h-3" />
        {isZh ? 'Observation' : 'observation'}
      </Badge>
    );
  }
  if (kind === 'relation') {
    return (
      <Badge tone="cobalt">
        <GitBranch className="w-3 h-3" />
        {isZh ? 'Relation' : 'relation'}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral">
      <FileText className="w-3 h-3" />
      {isZh ? '笔记' : 'note'}
    </Badge>
  );
}

export function SearchView({
  connectionId,
  activeProject,
  projects,
  projectInfo,
}: SearchViewProps) {
  const { t, pick, isZh } = useI18n();
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const [subMode, setSubMode] = useState<SearchSubMode>('search');

  const searchModeLabel = (mode: SearchMode): string => {
    switch (mode) {
      case 'hybrid':
        return pick('混合', 'Hybrid');
      case 'text':
        return pick('全文', 'Text');
      case 'semantic':
        return pick('语义', 'Semantic');
      case 'title':
        return pick('标题', 'Title');
      case 'permalink':
        return 'Permalink';
    }
  };

  const itemKindLabel = (kind: SearchItemKind): string => {
    switch (kind) {
      case 'note':
        return pick('笔记', 'Note');
      case 'observation':
        return 'Observation';
      case 'relation':
        return 'Relation';
    }
  };

  const timeframeLabel = (tf: (typeof TIMEFRAME_VALUES)[number]): string => {
    switch (tf) {
      case 'all':
        return pick('全部时间', 'All time');
      case '1d':
        return pick('近 1 天', '1d');
      case '7d':
        return pick('近 7 天', '7d');
      case '30d':
        return pick('近 30 天', '30d');
      case '90d':
        return pick('近 90 天', '90d');
      case '365d':
        return pick('近 1 年', '365d');
    }
  };

  const operatorLabel = (op: FilterOperator): string => {
    switch (op) {
      case 'equals':
        return pick('等于', 'equals');
      case '$contains':
        return pick('包含 ($contains)', '$contains');
      case '$in':
        return pick('属于 ($in)', '$in');
      case '$gte':
        return pick('≥ ($gte)', '$gte');
      case '$lte':
        return pick('≤ ($lte)', '$lte');
      case '$exists':
        return pick('存在 ($exists)', '$exists');
    }
  };

  // --- Full / Semantic / Hybrid Search state ---
  const [queryInput, setQueryInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchMode, setSearchMode] = useState<SearchMode>('hybrid');
  const [scope, setScope] = useState<ScopeMode>('current');
  const [selectedProjects, setSelectedProjects] = useState<string[]>(() =>
    activeProject ? [activeProject] : [],
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [itemKinds, setItemKinds] = useState<SearchItemKind[]>([]);
  const [noteTypes, setNoteTypes] = useState<string[]>([]);
  const [customNoteTypeInput, setCustomNoteTypeInput] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [pathPrefix, setPathPrefix] = useState('');
  const [since, setSince] = useState('all');
  const [grepContextEnabled, setGrepContextEnabled] = useState(false);
  const [searchFilterRows, setSearchFilterRows] = useState<FilterRuleRow[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchNonce, setSearchNonce] = useState(0);
  const [emptyCriteriaHint, setEmptyCriteriaHint] = useState(false);

  // --- Structured Metadata View state ---
  const [metaProject, setMetaProject] = useState<string>(
    activeProject ?? projects[0]?.name ?? '',
  );
  const [metaPath, setMetaPath] = useState('');
  const [metaFilterRows, setMetaFilterRows] = useState<FilterRuleRow[]>([
    { id: makeRowId(), field: 'type', operator: '$exists', value: 'true' },
  ]);
  const [projectedColumns, setProjectedColumns] = useState<string[]>(
    DEFAULT_PROJECTED_COLUMNS,
  );
  const [newColumnInput, setNewColumnInput] = useState('');
  const [metaPage, setMetaPage] = useState(1);
  const [metaNonce, setMetaNonce] = useState(0);
  const [appliedMetaFilters, setAppliedMetaFilters] = useState<Record<string, unknown>>({
    type: { $exists: true },
  });
  const [appliedMetaPath, setAppliedMetaPath] = useState('');
  const [appliedMetaFields, setAppliedMetaFields] = useState<string[]>(
    DEFAULT_PROJECTED_COLUMNS,
  );

  useEffect(() => {
    if (activeProject) {
      setMetaProject(activeProject);
      setSelectedProjects((prev) => (prev.length === 0 ? [activeProject] : prev));
    } else if (projects[0]?.name && !metaProject) {
      setMetaProject(projects[0].name);
    }
  }, [activeProject, projects, metaProject]);

  const availableNoteTypes = useMemo(() => {
    const map = projectInfo?.noteTypes ?? {};
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [projectInfo]);

  const availableCategories = useMemo(() => {
    const map = projectInfo?.observationCategories ?? {};
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [projectInfo]);

  const compiledSearchFilters = useMemo(
    () => buildFiltersRecord(searchFilterRows),
    [searchFilterRows],
  );

  const standaloneFilterCount = useMemo(() => {
    let count = 0;
    if (itemKinds.length > 0) count += 1;
    if (noteTypes.length > 0) count += 1;
    if (categories.length > 0) count += 1;
    if (pathPrefix.trim()) count += 1;
    if (since !== 'all') count += 1;
    count += Object.keys(compiledSearchFilters).length;
    return count;
  }, [
    itemKinds,
    noteTypes,
    categories,
    pathPrefix,
    since,
    compiledSearchFilters,
  ]);

  const activeSearchFilterCount =
    standaloneFilterCount + (grepContextEnabled ? 1 : 0);

  const effectiveGrepLines =
    grepContextEnabled &&
    submittedQuery.trim().length > 0 &&
    searchMode !== 'semantic'
      ? 2
      : undefined;

  const canRunSearch = useMemo(() => {
    const hasScope =
      scope === 'all' ||
      (scope === 'current' && Boolean(activeProject)) ||
      (scope === 'selected' && selectedProjects.length > 0);
    if (!hasScope) return false;
    return submittedQuery.trim().length > 0 || standaloneFilterCount > 0;
  }, [
    scope,
    activeProject,
    selectedProjects.length,
    submittedQuery,
    standaloneFilterCount,
  ]);

  useEffect(() => {
    if (submittedQuery.trim().length > 0 || standaloneFilterCount > 0) {
      setEmptyCriteriaHint(false);
    }
  }, [submittedQuery, standaloneFilterCount]);

  const searchQueryKey = useMemo(
    () => [
      'search',
      connectionId,
      scope,
      scope === 'current' ? activeProject : scope === 'selected' ? selectedProjects : 'all',
      submittedQuery,
      searchMode,
      itemKinds,
      noteTypes,
      categories,
      pathPrefix.trim(),
      since,
      effectiveGrepLines ?? 'ranked',
      compiledSearchFilters,
      searchPage,
      searchNonce,
    ],
    [
      connectionId,
      scope,
      activeProject,
      selectedProjects,
      submittedQuery,
      searchMode,
      itemKinds,
      noteTypes,
      categories,
      pathPrefix,
      since,
      effectiveGrepLines,
      compiledSearchFilters,
      searchPage,
      searchNonce,
    ],
  );

  const searchQuery = useQuery({
    queryKey: searchQueryKey,
    enabled: subMode === 'search' && Boolean(connectionId) && canRunSearch,
    queryFn: () =>
      api.search(connectionId, {
        ...(scope === 'current' && activeProject ? { project: activeProject } : {}),
        ...(scope === 'selected' ? { projects: selectedProjects } : {}),
        ...(scope === 'all' ? { allProjects: true } : {}),
        ...(submittedQuery.trim() ? { query: submittedQuery.trim() } : {}),
        mode: searchMode,
        ...(Object.keys(compiledSearchFilters).length > 0
          ? { filters: compiledSearchFilters }
          : {}),
        ...(noteTypes.length > 0 ? { noteTypes } : {}),
        ...(itemKinds.length > 0 ? { items: itemKinds } : {}),
        ...(categories.length > 0 ? { categories } : {}),
        ...(since !== 'all' ? { since } : {}),
        ...(pathPrefix.trim() ? { path: pathPrefix.trim() } : {}),
        ...(effectiveGrepLines !== undefined ? { lines: effectiveGrepLines } : {}),
        page: searchPage,
        pageSize: 20,
      }),
  });

  const metadataQuery = useQuery({
    queryKey: [
      'inventory',
      connectionId,
      metaProject,
      appliedMetaPath,
      appliedMetaFilters,
      appliedMetaFields,
      metaPage,
      metaNonce,
    ],
    enabled: subMode === 'metadata' && Boolean(connectionId) && Boolean(metaProject),
    queryFn: () =>
      api.findInventory(connectionId, metaProject, {
        ...(appliedMetaPath.trim() ? { path: appliedMetaPath.trim() } : {}),
        filters: appliedMetaFilters,
        ...(appliedMetaFields.length > 0 ? { fields: appliedMetaFields } : {}),
        page: metaPage,
        pageSize: 50,
      }),
  });

  const handleSubmitSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = queryInput.trim();
    if (!trimmed && standaloneFilterCount === 0) {
      setEmptyCriteriaHint(true);
      setFiltersOpen(true);
      return;
    }
    setEmptyCriteriaHint(false);
    setSubmittedQuery(trimmed);
    setSearchPage(1);
    setSearchNonce((n) => n + 1);
  };

  const handleResetSearchFilters = () => {
    setItemKinds([]);
    setNoteTypes([]);
    setCustomNoteTypeInput('');
    setCategories([]);
    setPathPrefix('');
    setSince('all');
    setGrepContextEnabled(false);
    setSearchFilterRows([]);
    setSearchPage(1);
  };

  const toggleItemKind = (kind: SearchItemKind) => {
    setItemKinds((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
    );
    setSearchPage(1);
  };

  const toggleNoteType = (nt: string) => {
    setNoteTypes((prev) =>
      prev.includes(nt) ? prev.filter((t) => t !== nt) : [...prev, nt],
    );
    setSearchPage(1);
  };

  const addCustomNoteType = () => {
    const clean = customNoteTypeInput.trim();
    if (!clean) return;
    setNoteTypes((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomNoteTypeInput('');
    setSearchPage(1);
  };

  const toggleCategory = (cat: string) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
    setSearchPage(1);
  };

  const toggleSelectedProject = (projectName: string) => {
    setSelectedProjects((prev) =>
      prev.includes(projectName)
        ? prev.filter((p) => p !== projectName)
        : [...prev, projectName],
    );
    setSearchPage(1);
  };

  const handleOpenSearchResult = (item: SearchResultItem) => {
    const targetProject =
      item.project ??
      (scope === 'current' ? activeProject : selectedProjects[0] ?? activeProject) ??
      projects[0]?.name;
    if (!targetProject) return;
    openNoteTab({
      connectionId,
      project: targetProject,
      identifier: item.filePath || item.permalink,
      title: item.title || item.filePath || item.permalink,
      filePath: item.filePath || undefined,
    });
  };

  const handleRunMetadataQuery = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setAppliedMetaFilters(buildFiltersRecord(metaFilterRows));
    setAppliedMetaPath(metaPath);
    setAppliedMetaFields(projectedColumns);
    setMetaPage(1);
    setMetaNonce((n) => n + 1);
  };

  const handleAddProjectedColumn = () => {
    const parts = newColumnInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setProjectedColumns((prev) => {
      const next = [...prev];
      for (const col of parts) {
        if (!next.includes(col)) next.push(col);
      }
      return next;
    });
    setNewColumnInput('');
  };

  const handleOpenInventoryItem = (item: FrontmatterInventoryItem) => {
    if (!metaProject) return;
    openNoteTab({
      connectionId,
      project: metaProject,
      identifier: item.filePath || item.permalink,
      title: item.title || item.filePath || item.permalink,
      filePath: item.filePath || undefined,
    });
  };

  const isMultiProjectScope = scope === 'all' || scope === 'selected';
  const semanticDisabledWarning =
    searchMode === 'semantic' && projectInfo?.semanticSearchEnabled === false;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--parchment-canvas)]">
      {/* Top Sub-Mode Header */}
      <div className="shrink-0 px-5 py-3 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="inline-flex rounded-[6px] p-0.5 bg-[var(--parchment-inset)] border border-[var(--hairline)]">
            <button
              type="button"
              onClick={() => setSubMode('search')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[4.5px] text-[12.5px] font-medium transition-colors cursor-pointer ${
                subMode === 'search'
                  ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] shadow-xs'
                  : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              {pick('全文 / 语义检索', 'Full / Semantic Search')}
            </button>
            <button
              type="button"
              onClick={() => setSubMode('metadata')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[4.5px] text-[12.5px] font-medium transition-colors cursor-pointer ${
                subMode === 'metadata'
                  ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] shadow-xs'
                  : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              {pick('结构化元数据', 'Structured Metadata')}
            </button>
          </div>
          <span className="text-[12px] text-[var(--ink-tertiary)] hidden md:inline truncate">
            {subMode === 'search'
              ? pick(
                  '跨项目支持混合、全文、语义、标题与 Permalink 检索',
                  'Hybrid, full-text, semantic, title, and permalink search across projects',
                )
              : pick(
                  '使用结构化操作符与自定义投影列查询 Frontmatter 字段',
                  'Query frontmatter fields with structured operators and projected columns',
                )}
          </span>
        </div>
      </div>

      {subMode === 'search' ? (
        <div className="flex flex-col flex-1 min-h-0">
          {/* Search Controls Bar */}
          <div className="shrink-0 px-5 py-3.5 border-b border-[var(--hairline)] bg-[var(--parchment-canvas)] space-y-3">
            <form onSubmit={handleSubmitSearch} className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder={pick(
                    '搜索笔记、Observations、Relations，或留空仅用筛选条件…',
                    'Search notes, observations, relations, or leave blank with filters...',
                  )}
                  className="pl-8 pr-7 h-8.5"
                />
                {queryInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setQueryInput('');
                      setSubmittedQuery('');
                      setSearchPage(1);
                    }}
                    aria-label={pick('清空关键词', 'Clear query')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <Button type="submit" variant="primary" size="md">
                <Search className="w-3.5 h-3.5" />
                {t('common.search')}
              </Button>

              <Button
                variant={filtersOpen || activeSearchFilterCount > 0 ? 'secondary' : 'ghost'}
                size="md"
                onClick={() => setFiltersOpen((o) => !o)}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {pick('筛选', 'Filters')}
                {activeSearchFilterCount > 0 && (
                  <Badge tone="accent">{activeSearchFilterCount}</Badge>
                )}
              </Button>
            </form>

            {/* Mode + Scope Row */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Search Mode Segmented */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11.5px] font-medium text-[var(--ink-tertiary)] uppercase tracking-wide">
                  {pick('模式', 'Mode')}
                </span>
                <div className="inline-flex rounded-[5px] p-0.5 bg-[var(--parchment-inset)] border border-[var(--hairline)]">
                  {SEARCH_MODE_VALUES.map((modeVal) => (
                    <button
                      key={modeVal}
                      type="button"
                      onClick={() => {
                        setSearchMode(modeVal);
                        setSearchPage(1);
                      }}
                      className={`px-2.5 py-0.5 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                        searchMode === modeVal
                          ? 'bg-[var(--parchment-elevated)] text-[var(--vermilion)] shadow-xs'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {searchModeLabel(modeVal)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Scope Selector */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11.5px] font-medium text-[var(--ink-tertiary)] uppercase tracking-wide">
                  {pick('范围', 'Scope')}
                </span>
                <div className="inline-flex rounded-[5px] p-0.5 bg-[var(--parchment-inset)] border border-[var(--hairline)]">
                  {(
                    [
                      {
                        id: 'current',
                        label: activeProject
                          ? pick(`当前项目（${activeProject}）`, `Current (${activeProject})`)
                          : pick('当前项目', 'Current Project'),
                      },
                      { id: 'selected', label: pick('已选项目', 'Selected Projects') },
                      { id: 'all', label: pick('全部项目', 'All Projects') },
                    ] as Array<{ id: ScopeMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setScope(opt.id);
                        setSearchPage(1);
                      }}
                      className={`px-2.5 py-0.5 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                        scope === opt.id
                          ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] shadow-xs'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {semanticDisabledWarning && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-[5px] bg-[var(--amber-soft)] text-[var(--amber)] text-[12px]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {pick(
                    '当前项目所在服务端未开启语义检索，结果可能为空或自动回退为文本匹配。',
                    "Semantic search is reported as disabled on this project's server. Results may be empty or fall back to text matching.",
                  )}
                </span>
              </div>
            )}

            {/* Selected Projects Checkbox Chips */}
            {scope === 'selected' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11.5px] text-[var(--ink-tertiary)] mr-1">
                  {pick('项目：', 'Projects:')}
                </span>
                {projects.length === 0 ? (
                  <span className="text-[12px] text-[var(--ink-muted)]">
                    {pick('暂无可用项目', 'No projects available')}
                  </span>
                ) : (
                  projects.map((p) => {
                    const checked = selectedProjects.includes(p.name);
                    return (
                      <label
                        key={p.name}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer select-none transition-colors ${
                          checked
                            ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                            : 'bg-[var(--parchment-elevated)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectedProject(p.name)}
                          className="accent-[var(--vermilion)] w-3 h-3"
                        />
                        <span>{p.displayName ?? p.name}</span>
                      </label>
                    );
                  })
                )}
              </div>
            )}

            {/* Collapsible Compact Filter Bar */}
            {filtersOpen && (
              <div className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-rail)] p-3 space-y-3 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                    <Filter className="w-3.5 h-3.5 text-[var(--vermilion)]" />
                    {pick('检索筛选条件', 'Search Filters')}
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={handleResetSearchFilters}
                    disabled={activeSearchFilterCount === 0}
                  >
                    <RotateCcw className="w-3 h-3" />
                    {pick('重置', 'Reset')}
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Item Kinds */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('条目类型', 'Item Kinds')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ITEM_KIND_VALUES.map((kindVal) => {
                        const active = itemKinds.includes(kindVal);
                        return (
                          <button
                            key={kindVal}
                            type="button"
                            onClick={() => toggleItemKind(kindVal)}
                            className={`px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer transition-colors ${
                              active
                                ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                                : 'bg-[var(--parchment-elevated)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                            }`}
                          >
                            {itemKindLabel(kindVal)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Directory Path Prefix */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('目录路径前缀', 'Directory Path Prefix')}
                    </div>
                    <Input
                      value={pathPrefix}
                      onChange={(e) => {
                        setPathPrefix(e.target.value);
                        setSearchPage(1);
                      }}
                      placeholder={pick('例如 specs/ 或 notes/team', 'e.g. specs/ or notes/team')}
                      className="h-7 text-[12px]"
                    />
                  </div>

                  {/* Timeframe & Grep Context */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('时间范围与上下文', 'Timeframe & Context')}
                    </div>
                    <div className="flex items-center gap-2">
                      <Select
                        value={since}
                        onChange={(e) => {
                          setSince(e.target.value);
                          setSearchPage(1);
                        }}
                        className="h-7 text-[12px] flex-1"
                      >
                        {TIMEFRAME_VALUES.map((tf) => (
                          <option key={tf} value={tf}>
                            {timeframeLabel(tf)}
                          </option>
                        ))}
                      </Select>
                      <label
                        title={pick(
                          '仅在输入关键词且非语义模式时生效：返回命中行前后 ±2 行文本片段',
                          'Applies when a query is entered (non-semantic modes): returns ±2 lines around each line match',
                        )}
                        className={`inline-flex items-center gap-1.5 px-2.5 h-7.5 rounded-lg border border-[var(--hairline)] bg-[var(--parchment-elevated)] text-[12px] select-none whitespace-nowrap ${
                          searchMode === 'semantic'
                            ? 'opacity-50 cursor-not-allowed text-[var(--ink-muted)]'
                            : 'text-[var(--ink-secondary)] cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={searchMode === 'semantic'}
                          checked={grepContextEnabled && searchMode !== 'semantic'}
                          onChange={(e) => {
                            setGrepContextEnabled(e.target.checked);
                            setSearchPage(1);
                          }}
                          className="accent-[var(--vermilion)] w-3 h-3"
                        />
                        <span>{pick('上下文 ±2 行', 'Grep ±2 lines')}</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* Note Types */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                    {pick('笔记类型', 'Note Types')}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {availableNoteTypes.map(([nt, count]) => {
                      const active = noteTypes.includes(nt);
                      return (
                        <button
                          key={nt}
                          type="button"
                          onClick={() => toggleNoteType(nt)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                              : 'bg-[var(--parchment-elevated)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                          }`}
                        >
                          <span>{nt}</span>
                          <span className="text-[10.5px] opacity-70 tabular-nums">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                    {noteTypes
                      .filter((nt) => !availableNoteTypes.some(([k]) => k === nt))
                      .map((nt) => (
                        <Badge key={nt} tone="accent">
                          {nt}
                          <button
                            type="button"
                            onClick={() => toggleNoteType(nt)}
                            className="ml-0.5 hover:opacity-75 cursor-pointer"
                            aria-label={pick(`移除笔记类型 ${nt}`, `Remove note type ${nt}`)}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </Badge>
                      ))}
                    <div className="inline-flex items-center gap-1">
                      <Input
                        value={customNoteTypeInput}
                        onChange={(e) => setCustomNoteTypeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomNoteType();
                          }
                        }}
                        placeholder={pick('自定义类型…', 'Custom type...')}
                        className="h-6.5 w-32 text-[11.5px] px-2"
                      />
                      <Button size="xs" variant="secondary" onClick={addCustomNoteType}>
                        <Plus className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Observation Categories */}
                {availableCategories.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('Observation 分类', 'Observation Categories')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {availableCategories.map(([cat, count]) => {
                        const active = categories.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => toggleCategory(cat)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer transition-colors ${
                              active
                                ? 'bg-[var(--sage-soft)] border-[var(--sage)]/35 text-[var(--sage)] font-medium'
                                : 'bg-[var(--parchment-elevated)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                            }`}
                          >
                            <span>[{cat}]</span>
                            <span className="text-[10.5px] opacity-70 tabular-nums">
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Frontmatter Key/Value Filter Rows */}
                <div className="space-y-1.5 pt-1 border-t border-[var(--hairline)]">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('Frontmatter 筛选', 'Frontmatter Filters')}
                    </div>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        setSearchFilterRows((rows) => [
                          ...rows,
                          { id: makeRowId(), field: '', operator: 'equals', value: '' },
                        ])
                      }
                    >
                      <Plus className="w-3 h-3" />
                      {pick('添加规则', 'Add rule')}
                    </Button>
                  </div>
                  {searchFilterRows.length === 0 ? (
                    <p className="text-[11.5px] text-[var(--ink-muted)] m-0">
                      {pick(
                        '暂无 Frontmatter 规则。点击“添加规则”按精确匹配、$contains、$exists、$gte 或 $lte 筛选。',
                        'No frontmatter rules. Add a rule to filter by exact match, $contains, $exists, $gte, or $lte.',
                      )}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {searchFilterRows.map((row) => (
                        <div key={row.id} className="flex flex-wrap items-center gap-1.5">
                          <Input
                            value={row.field}
                            onChange={(e) =>
                              setSearchFilterRows((rows) =>
                                rows.map((r) =>
                                  r.id === row.id ? { ...r, field: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder={pick('字段（如 status）', 'Field (e.g. status)')}
                            className="h-7 w-36 text-[12px]"
                          />
                          <Select
                            value={row.operator}
                            onChange={(e) => {
                              const nextOp = e.target.value as FilterOperator;
                              setSearchFilterRows((rows) =>
                                rows.map((r) =>
                                  r.id === row.id
                                    ? {
                                        ...r,
                                        operator: nextOp,
                                        value:
                                          nextOp === '$exists'
                                            ? r.value === 'false'
                                              ? 'false'
                                              : 'true'
                                            : r.value,
                                      }
                                    : r,
                                ),
                              );
                            }}
                            className="h-7 text-[12px]"
                          >
                            {SEARCH_FILTER_OPERATOR_VALUES.map((op) => (
                              <option key={op} value={op}>
                                {operatorLabel(op)}
                              </option>
                            ))}
                          </Select>
                          {row.operator === '$exists' ? (
                            <Select
                              value={row.value === 'false' ? 'false' : 'true'}
                              onChange={(e) =>
                                setSearchFilterRows((rows) =>
                                  rows.map((r) =>
                                    r.id === row.id ? { ...r, value: e.target.value } : r,
                                  ),
                                )
                              }
                              className="h-7 text-[12px] w-28"
                            >
                              <option value="true">{pick('存在 (true)', 'exists (true)')}</option>
                              <option value="false">{pick('缺失 (false)', 'missing (false)')}</option>
                            </Select>
                          ) : (
                            <Input
                              value={row.value}
                              onChange={(e) =>
                                setSearchFilterRows((rows) =>
                                  rows.map((r) =>
                                    r.id === row.id ? { ...r, value: e.target.value } : r,
                                  ),
                                )
                              }
                              placeholder={pick('值', 'Value')}
                              className="h-7 flex-1 min-w-[140px] text-[12px]"
                            />
                          )}
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() =>
                              setSearchFilterRows((rows) =>
                                rows.filter((r) => r.id !== row.id),
                              )
                            }
                            aria-label={pick('移除筛选规则', 'Remove filter rule')}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[var(--ink-tertiary)]" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Search Results List */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
            {scope === 'current' && !activeProject ? (
              <EmptyState
                icon={<Folder className="w-8 h-8" />}
                title={pick('请选择要检索的项目', 'Select a project to search')}
                description={pick(
                  '请在顶部栏选择当前项目，或将检索范围切换为“已选项目”或“全部项目”。',
                  'Choose an active project from the top bar, or switch search scope to Selected Projects or All Projects.',
                )}
              />
            ) : scope === 'selected' && selectedProjects.length === 0 ? (
              <EmptyState
                icon={<Layers className="w-8 h-8" />}
                title={pick('未选择任何项目', 'No projects selected')}
                description={pick(
                  '请在上方至少勾选一个项目以执行跨项目检索。',
                  'Pick at least one project chip above to run a multi-project search.',
                )}
              />
            ) : !canRunSearch ? (
              <EmptyState
                icon={<Search className="w-8 h-8" />}
                title={
                  emptyCriteriaHint
                    ? pick('请先输入关键词或选择一个筛选条件', 'Enter a query or pick at least one filter')
                    : pick('检索你的知识库', 'Search your knowledge base')
                }
                description={pick(
                  '输入关键词进行混合/语义/全文检索；或者留空关键词，直接点击下方快捷条件或在“筛选”中按类型、目录、时间与 Frontmatter 过滤。',
                  'Type a query for hybrid, semantic, or full-text search — or leave it blank and click a quick filter below (or open Filters) to browse by type, folder, timeframe, or frontmatter.',
                )}
                action={
                  <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg">
                    {availableNoteTypes.slice(0, 5).map(([nt, count]) => (
                      <button
                        key={nt}
                        type="button"
                        onClick={() => {
                          setNoteTypes([nt]);
                          setSearchPage(1);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] hover:border-[var(--vermilion)]/50 hover:text-[var(--vermilion)] text-[12px] text-[var(--ink-secondary)] cursor-pointer transition-colors"
                      >
                        <span>{nt}</span>
                        <span className="text-[11px] text-[var(--ink-muted)] tabular-nums">
                          {count}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setSince('7d');
                        setSearchPage(1);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] hover:border-[var(--vermilion)]/50 hover:text-[var(--vermilion)] text-[12px] text-[var(--ink-secondary)] cursor-pointer transition-colors"
                    >
                      {pick('近 7 天更新', 'Updated in 7d')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemKinds(['relation']);
                        setSearchPage(1);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] hover:border-[var(--vermilion)]/50 hover:text-[var(--vermilion)] text-[12px] text-[var(--ink-secondary)] cursor-pointer transition-colors"
                    >
                      {pick('全部 Relations', 'All Relations')}
                    </button>
                  </div>
                }
              />
            ) : searchQuery.isLoading ? (
              <div className="py-12 flex justify-center">
                <Spinner label={pick('正在检索…', 'Searching...')} />
              </div>
            ) : searchQuery.isError ? (
              <div className="rounded-[7px] border border-[var(--crimson)]/30 bg-[var(--crimson-soft)] px-4 py-3 text-[12.5px] text-[var(--crimson)]">
                <div className="font-medium">{pick('检索失败', 'Search failed')}</div>
                <div className="mt-0.5 opacity-90">
                  {searchQuery.error instanceof Error
                    ? searchQuery.error.message
                    : String(searchQuery.error)}
                </div>
              </div>
            ) : searchQuery.data && searchQuery.data.results.length === 0 ? (
              <EmptyState
                icon={<Search className="w-8 h-8" />}
                title={pick('未找到匹配结果', 'No results found')}
                description={pick(
                  '请尝试放宽关键词、切换为“混合”或“全文”模式，或清除已启用的筛选条件。',
                  'Try broadening your query, switching to Hybrid or Text mode, or clearing active filters.',
                )}
              />
            ) : searchQuery.data ? (
              <div className="space-y-2.5 max-w-5xl">
                <div className="flex items-center justify-between text-[12px] text-[var(--ink-tertiary)] pb-1">
                  <span className="tabular-nums">
                    {formatPaginationSummary({
                      currentPage: searchQuery.data.currentPage,
                      pageSize: searchQuery.data.pageSize,
                      resultCount: searchQuery.data.results.length,
                      total: searchQuery.data.total,
                      totalIsExact: searchQuery.data.totalIsExact,
                      hasMore: searchQuery.data.hasMore,
                      isZh,
                    })}
                  </span>
                  {searchQuery.isFetching && <Spinner label={pick('刷新中…', 'Refreshing...')} />}
                </div>

                {searchQuery.data.results.map((item, idx) => {
                  const scoreBadge = formatRelevanceBadge(item, isZh);
                  const key = `${item.project ?? ''}:${item.permalink}:${item.filePath}:${item.kind}:${idx}`;
                  return (
                    <div
                      key={key}
                      onClick={() => handleOpenSearchResult(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenSearchResult(item);
                        }
                      }}
                      className="group rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] hover:border-[var(--vermilion)]/45 hover:bg-[var(--parchment-hover)]/35 transition-colors px-4 py-3 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {renderKindBadge(item.kind, isZh)}
                            {isMultiProjectScope && item.project && (
                              <Badge tone="accent">{item.project}</Badge>
                            )}
                            {item.noteType && <Badge tone="neutral">{item.noteType}</Badge>}
                            {item.category && <Badge tone="sage">[{item.category}]</Badge>}
                            {scoreBadge && (
                              <Badge tone={scoreBadge.tone}>{scoreBadge.label}</Badge>
                            )}
                          </div>

                          <div className="text-[14px] font-semibold text-[var(--ink-primary)] group-hover:text-[var(--vermilion)] transition-colors truncate">
                            {item.kind === 'relation' && item.fromEntity && item.toEntity ? (
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span>{item.fromEntity}</span>
                                <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                                <span className="text-[12px] font-mono-code px-1.5 py-0.5 rounded bg-[var(--cobalt-soft)] text-[var(--cobalt)]">
                                  {item.relationType ?? 'links_to'}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                                <span>{item.toEntity}</span>
                              </span>
                            ) : (
                              item.title || item.filePath || item.permalink
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11.5px] text-[var(--ink-tertiary)]">
                            {item.filePath && (
                              <span className="font-mono-code truncate max-w-[420px]">
                                {item.filePath}
                              </span>
                            )}
                            {item.updatedAt && (
                              <span
                                className="inline-flex items-center gap-1 tabular-nums"
                                title={item.updatedAt}
                              >
                                <Clock className="w-3 h-3" />
                                {formatRelativeTime(item.updatedAt)}
                              </span>
                            )}
                            {item.matchCount !== undefined && item.matchCount > 0 && (
                              <span className="tabular-nums">
                                {pick(
                                  `${item.matchCount} 处匹配`,
                                  `${item.matchCount} match${item.matchCount === 1 ? '' : 'es'}`,
                                )}
                              </span>
                            )}
                          </div>
                        </div>

                        <ExternalLink className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--vermilion)] shrink-0 mt-1 transition-colors" />
                      </div>

                      {/* Grep Context Windows OR matchedChunk OR content snippet */}
                      {item.windows && item.windows.length > 0 ? (
                        <div className="mt-2.5 space-y-1.5">
                          {item.windows.map((win, wIdx) => {
                            const matchSet = new Set(win.matchLines);
                            const lines = win.content.split('\n');
                            return (
                              <div
                                key={`${win.startLine}-${win.endLine}-${wIdx}`}
                                className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-inset)] overflow-x-auto text-[11.5px] font-mono-code"
                              >
                                {lines.map((lineText, lIdx) => {
                                  const lineNo = win.startLine + lIdx;
                                  const isMatch = matchSet.has(lineNo);
                                  return (
                                    <div
                                      key={lineNo}
                                      className={`flex px-2 py-0.5 ${
                                        isMatch
                                          ? 'bg-[var(--vermilion-soft)] text-[var(--ink-primary)]'
                                          : 'text-[var(--ink-secondary)]'
                                      }`}
                                    >
                                      <span className="w-9 shrink-0 select-none text-right pr-2.5 text-[var(--ink-muted)] tabular-nums">
                                        {lineNo}
                                      </span>
                                      <span className="whitespace-pre-wrap break-words">
                                        {lineText}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      ) : item.matchedChunk ? (
                        <p className="mt-2 mb-0 text-[12.5px] text-[var(--ink-secondary)] line-clamp-3 whitespace-pre-wrap bg-[var(--parchment-inset)]/60 rounded-[5px] px-2.5 py-1.5 border border-[var(--hairline)]">
                          {item.matchedChunk}
                        </p>
                      ) : item.content ? (
                        <p className="mt-2 mb-0 text-[12.5px] text-[var(--ink-secondary)] line-clamp-3 whitespace-pre-wrap">
                          {item.content}
                        </p>
                      ) : null}

                      {item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {item.tags.slice(0, 8).map((tag) => (
                            <span
                              key={tag}
                              className="text-[11px] text-[var(--ink-tertiary)] bg-[var(--parchment-inset)] px-1.5 py-0.25 rounded-[4px]"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Pagination Bar */}
                <div className="flex items-center justify-between pt-3 border-t border-[var(--hairline)]">
                  <div className="text-[12px] text-[var(--ink-tertiary)] tabular-nums">
                    {t('common.page', { page: searchQuery.data.currentPage })} ·{' '}
                    {formatPaginationSummary({
                      currentPage: searchQuery.data.currentPage,
                      pageSize: searchQuery.data.pageSize,
                      resultCount: searchQuery.data.results.length,
                      total: searchQuery.data.total,
                      totalIsExact: searchQuery.data.totalIsExact,
                      hasMore: searchQuery.data.hasMore,
                      isZh,
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={searchPage <= 1 || searchQuery.isFetching}
                      onClick={() => setSearchPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      {t('common.prev')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!searchQuery.data.hasMore || searchQuery.isFetching}
                      onClick={() => setSearchPage((p) => p + 1)}
                    >
                      {t('common.next')}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        /* Structured Metadata Inventory View (api.findInventory) */
        <div className="flex flex-col flex-1 min-h-0">
          <form
            onSubmit={handleRunMetadataQuery}
            className="shrink-0 px-5 py-3.5 border-b border-[var(--hairline)] bg-[var(--parchment-canvas)] space-y-3"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                  {pick('项目', 'Project')}
                </label>
                <Select
                  value={metaProject}
                  onChange={(e) => {
                    setMetaProject(e.target.value);
                    setMetaPage(1);
                  }}
                  className="min-w-[160px]"
                >
                  {projects.length === 0 && (
                    <option value="">{pick('暂无项目', 'No projects')}</option>
                  )}
                  {projects.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName ?? p.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1 flex-1 min-w-[180px] max-w-xs">
                <label className="block text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                  {pick('目录路径（可选）', 'Directory Path (optional)')}
                </label>
                <Input
                  value={metaPath}
                  onChange={(e) => setMetaPath(e.target.value)}
                  placeholder={pick('/ 或 folder/subfolder', '/ or folder/subfolder')}
                />
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() =>
                    setMetaFilterRows((rows) => [
                      ...rows,
                      { id: makeRowId(), field: '', operator: 'equals', value: '' },
                    ])
                  }
                >
                  <Plus className="w-3.5 h-3.5" />
                  {pick('添加筛选规则', 'Add Filter Rule')}
                </Button>
                <Button type="submit" variant="primary" size="md" disabled={!metaProject}>
                  <Table2 className="w-3.5 h-3.5" />
                  {pick('执行查询', 'Run Query')}
                </Button>
              </div>
            </div>

            {/* Filter Rule Builder */}
            <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-rail)] p-2.5 space-y-2">
              <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                {pick('Frontmatter 规则', 'Frontmatter Rules')}
              </div>
              {metaFilterRows.length === 0 ? (
                <div className="text-[12px] text-[var(--ink-muted)]">
                  {pick(
                    '暂未添加筛选规则。点击“添加筛选规则”查询指定 Frontmatter 字段。',
                    'No filter rules added. Click “Add Filter Rule” to query specific frontmatter fields.',
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {metaFilterRows.map((row) => (
                    <div key={row.id} className="flex flex-wrap items-center gap-1.5">
                      <Input
                        value={row.field}
                        onChange={(e) =>
                          setMetaFilterRows((rows) =>
                            rows.map((r) =>
                              r.id === row.id ? { ...r, field: e.target.value } : r,
                            ),
                          )
                        }
                        list="bms-frontmatter-field-suggestions"
                        placeholder={pick(
                          '字段（type、status、tags、priority…）',
                          'Field (type, status, tags, priority...)',
                        )}
                        className="h-7.5 w-44 text-[12.5px]"
                      />
                      <Select
                        value={row.operator}
                        onChange={(e) => {
                          const nextOp = e.target.value as FilterOperator;
                          setMetaFilterRows((rows) =>
                            rows.map((r) =>
                              r.id === row.id
                                ? {
                                    ...r,
                                    operator: nextOp,
                                    value:
                                      nextOp === '$exists'
                                        ? r.value === 'false'
                                          ? 'false'
                                          : 'true'
                                        : r.value,
                                  }
                                : r,
                            ),
                          );
                        }}
                        className="h-7.5 text-[12px]"
                      >
                        {METADATA_OPERATOR_VALUES.map((op) => (
                          <option key={op} value={op}>
                            {operatorLabel(op)}
                          </option>
                        ))}
                      </Select>
                      {row.operator === '$exists' ? (
                        <Select
                          value={row.value === 'false' ? 'false' : 'true'}
                          onChange={(e) =>
                            setMetaFilterRows((rows) =>
                              rows.map((r) =>
                                r.id === row.id ? { ...r, value: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-7.5 text-[12px] w-36"
                        >
                          <option value="true">{pick('存在 (true)', 'exists (true)')}</option>
                          <option value="false">{pick('缺失 (false)', 'missing (false)')}</option>
                        </Select>
                      ) : (
                        <Input
                          value={row.value}
                          onChange={(e) =>
                            setMetaFilterRows((rows) =>
                              rows.map((r) =>
                                r.id === row.id ? { ...r, value: e.target.value } : r,
                              ),
                            )
                          }
                          placeholder={
                            row.operator === '$in'
                              ? pick(
                                  '英文逗号分隔的值（如 open, in-progress）',
                                  'Comma-separated values (e.g. open, in-progress)',
                                )
                              : pick('值', 'Value')
                          }
                          className="h-7.5 flex-1 min-w-[180px] text-[12.5px]"
                        />
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          setMetaFilterRows((rows) => rows.filter((r) => r.id !== row.id))
                        }
                        aria-label={pick('移除元数据筛选规则', 'Remove metadata filter rule')}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[var(--ink-tertiary)]" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <datalist id="bms-frontmatter-field-suggestions">
                <option value="type" />
                <option value="status" />
                <option value="tags" />
                <option value="priority" />
                <option value="owner" />
                <option value="category" />
              </datalist>
            </div>

            {/* Projected Columns */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)] mr-1">
                {pick('投影列', 'Projected Columns')}
              </span>
              {projectedColumns.map((col) => (
                <Badge key={col} tone="neutral">
                  <span className="font-mono-code">{col}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setProjectedColumns((cols) => cols.filter((c) => c !== col))
                    }
                    className="ml-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                    aria-label={pick(`移除列 ${col}`, `Remove column ${col}`)}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </Badge>
              ))}
              <div className="inline-flex items-center gap-1">
                <Input
                  value={newColumnInput}
                  onChange={(e) => setNewColumnInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddProjectedColumn();
                    }
                  }}
                  placeholder={pick('添加列…', 'Add column...')}
                  className="h-6.5 w-32 text-[11.5px] px-2"
                />
                <Button size="xs" variant="secondary" onClick={handleAddProjectedColumn}>
                  <Plus className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </form>

          {/* Metadata Inventory Table */}
          <div className="flex-1 min-h-0 overflow-auto px-5 py-4">
            {!metaProject ? (
              <EmptyState
                icon={<Table2 className="w-8 h-8" />}
                title={pick('请选择项目', 'Select a project')}
                description={pick(
                  '请在上方选择一个项目以执行结构化 Frontmatter 元数据查询。',
                  'Choose a project above to run structured frontmatter inventory queries.',
                )}
              />
            ) : metadataQuery.isLoading ? (
              <div className="py-12 flex justify-center">
                <Spinner label={pick('正在查询 Frontmatter 元数据…', 'Querying frontmatter inventory...')} />
              </div>
            ) : metadataQuery.isError ? (
              <div className="rounded-[7px] border border-[var(--crimson)]/30 bg-[var(--crimson-soft)] px-4 py-3 text-[12.5px] text-[var(--crimson)]">
                <div className="font-medium">
                  {pick('元数据查询失败', 'Inventory query failed')}
                </div>
                <div className="mt-0.5 opacity-90">
                  {metadataQuery.error instanceof Error
                    ? metadataQuery.error.message
                    : String(metadataQuery.error)}
                </div>
              </div>
            ) : metadataQuery.data && metadataQuery.data.results.length === 0 ? (
              <EmptyState
                icon={<Table2 className="w-8 h-8" />}
                title={pick('没有笔记符合当前元数据规则', 'No notes match these metadata rules')}
                description={pick(
                  '请调整 Frontmatter 筛选规则或目录路径后重新查询。',
                  'Adjust your frontmatter filter rules or directory path and run the query again.',
                )}
              />
            ) : metadataQuery.data ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[12px] text-[var(--ink-tertiary)]">
                  <span className="tabular-nums">
                    {formatPaginationSummary({
                      currentPage: metadataQuery.data.currentPage,
                      pageSize: metadataQuery.data.pageSize,
                      resultCount: metadataQuery.data.results.length,
                      total: metadataQuery.data.total,
                      totalIsExact: metadataQuery.data.totalIsExact,
                      hasMore: metadataQuery.data.hasMore,
                      isZh,
                    })}
                  </span>
                  {metadataQuery.isFetching && <Spinner label={pick('刷新中…', 'Refreshing...')} />}
                </div>

                <div className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-[var(--hairline)] bg-[var(--parchment-rail)] text-[11px] uppercase tracking-wide text-[var(--ink-tertiary)]">
                        <th className="py-2 px-3 font-semibold">{pick('笔记', 'Note')}</th>
                        {appliedMetaFields.map((col) => (
                          <th key={col} className="py-2 px-3 font-semibold font-mono-code">
                            {col}
                          </th>
                        ))}
                        <th className="py-2 px-3 font-semibold whitespace-nowrap">
                          {pick('更新时间', 'Updated')}
                        </th>
                        <th className="py-2 px-3 font-semibold text-right">
                          {pick('操作', 'Action')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--hairline)]">
                      {metadataQuery.data.results.map((item, idx) => (
                        <tr
                          key={`${item.permalink}:${item.filePath}:${idx}`}
                          onClick={() => handleOpenInventoryItem(item)}
                          className="hover:bg-[var(--parchment-hover)] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-3 max-w-[280px]">
                            <div className="font-medium text-[var(--ink-primary)] truncate">
                              {item.title || item.filePath || item.permalink}
                            </div>
                            <div className="text-[11px] font-mono-code text-[var(--ink-tertiary)] truncate">
                              {item.filePath || item.permalink}
                            </div>
                          </td>
                          {appliedMetaFields.map((col) => (
                            <td key={col} className="py-2.5 px-3 align-top max-w-[220px]">
                              {formatCellValue(item.fields[col])}
                            </td>
                          ))}
                          <td
                            className="py-2.5 px-3 text-[12px] text-[var(--ink-tertiary)] whitespace-nowrap tabular-nums"
                            title={item.updatedAt ?? undefined}
                          >
                            {formatRelativeTime(item.updatedAt)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenInventoryItem(item);
                              }}
                            >
                              {t('common.open')}
                              <ExternalLink className="w-3 h-3" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Metadata Pagination */}
                <div className="flex items-center justify-between pt-2">
                  <div className="text-[12px] text-[var(--ink-tertiary)] tabular-nums">
                    {t('common.page', { page: metadataQuery.data.currentPage })} ·{' '}
                    {formatPaginationSummary({
                      currentPage: metadataQuery.data.currentPage,
                      pageSize: metadataQuery.data.pageSize,
                      resultCount: metadataQuery.data.results.length,
                      total: metadataQuery.data.total,
                      totalIsExact: metadataQuery.data.totalIsExact,
                      hasMore: metadataQuery.data.hasMore,
                      isZh,
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={metaPage <= 1 || metadataQuery.isFetching}
                      onClick={() => setMetaPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      {t('common.prev')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!metadataQuery.data.hasMore || metadataQuery.isFetching}
                      onClick={() => setMetaPage((p) => p + 1)}
                    >
                      {t('common.next')}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
