import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  Info,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import type {
  BmProject,
  RecentActivityItem,
  SearchItemKind,
} from '@bms/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore, type Locale } from '../../store/workbench';
import {
  Badge,
  Button,
  EmptyState,
  Select,
  Spinner,
  formatRelativeTime,
} from '../ui/Primitives';

export interface RecentActivityViewProps {
  connectionId: string;
  activeProject: string | null;
  projects: BmProject[];
}

const TIMEFRAME_PILLS = ['1d', '3d', '7d', '30d', '90d', '365d'] as const;
type TimeframeOption = (typeof TIMEFRAME_PILLS)[number];

const CONTENT_TYPE_VALUES: SearchItemKind[] = ['note', 'observation', 'relation'];

interface ActivityDateGroup {
  key: string;
  label: string;
  items: RecentActivityItem[];
}

function getDateGroupInfo(
  iso: string | null,
  locale: Locale,
): { key: string; label: string } {
  const isZh = locale === 'zh';
  if (!iso) {
    return { key: 'undated', label: isZh ? '无日期' : 'Undated' };
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { key: iso, label: iso };
  }

  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const key = `${yyyy}-${mm}-${dd}`;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemDayStart = new Date(yyyy, date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - itemDayStart) / 86_400_000);

  const formattedDate = date.toLocaleDateString(isZh ? 'zh-CN' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: yyyy === now.getFullYear() ? undefined : 'numeric',
  });

  if (diffDays === 0) {
    return {
      key,
      label: isZh ? `今天 · ${formattedDate}` : `Today · ${formattedDate}`,
    };
  }
  if (diffDays === 1) {
    return {
      key,
      label: isZh ? `昨天 · ${formattedDate}` : `Yesterday · ${formattedDate}`,
    };
  }
  return { key, label: formattedDate };
}

function formatClockTime(iso: string | null, locale: Locale): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RecentActivityView({
  connectionId,
  activeProject,
  projects,
}: RecentActivityViewProps) {
  const { t, pick, locale } = useI18n();
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);

  const timeframeLabel = (tf: TimeframeOption): string => {
    switch (tf) {
      case '1d':
        return pick('1 天', '1d');
      case '3d':
        return pick('3 天', '3d');
      case '7d':
        return pick('7 天', '7d');
      case '30d':
        return pick('30 天', '30d');
      case '90d':
        return pick('90 天', '90d');
      case '365d':
        return pick('1 年', '365d');
    }
  };

  const contentTypeLabel = (kind: SearchItemKind): string => {
    switch (kind) {
      case 'note':
        return pick('笔记', 'Note');
      case 'observation':
        return 'Observation';
      case 'relation':
        return 'Relation';
    }
  };

  const [selectedProject, setSelectedProject] = useState<string>(
    activeProject ?? projects[0]?.name ?? '',
  );
  const [since, setSince] = useState<TimeframeOption>('7d');
  const [selectedKinds, setSelectedKinds] = useState<SearchItemKind[]>([]);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (activeProject) {
      setSelectedProject(activeProject);
      setPage(1);
    } else if (!selectedProject && projects[0]?.name) {
      setSelectedProject(projects[0].name);
      setPage(1);
    }
  }, [activeProject, projects, selectedProject]);

  const recentQuery = useQuery({
    queryKey: [
      'recent-activity',
      connectionId,
      selectedProject,
      since,
      selectedKinds,
      page,
    ],
    enabled: Boolean(connectionId && selectedProject),
    queryFn: () =>
      api.getRecentActivity(connectionId, selectedProject, {
        since,
        items: selectedKinds.length > 0 ? selectedKinds : undefined,
        page,
        pageSize: 25,
      }),
  });

  const groupedItems: ActivityDateGroup[] = useMemo(() => {
    const items = recentQuery.data?.results ?? [];
    const groups: ActivityDateGroup[] = [];
    const byKey = new Map<string, ActivityDateGroup>();

    for (const item of items) {
      const info = getDateGroupInfo(item.createdAt, locale);
      let group = byKey.get(info.key);
      if (!group) {
        group = { key: info.key, label: info.label, items: [] };
        byKey.set(info.key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [recentQuery.data, locale]);

  const toggleKind = (kind: SearchItemKind) => {
    setSelectedKinds((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
    );
    setPage(1);
  };

  const handleOpenItem = (item: RecentActivityItem) => {
    if (!selectedProject) return;
    openNoteTab({
      connectionId,
      project: selectedProject,
      identifier: item.filePath || item.permalink,
      title: item.title || item.filePath || item.permalink,
      filePath: item.filePath || undefined,
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--parchment-canvas)]">
      {/* Compact Header & Clarification */}
      <div className="shrink-0 px-5 py-3.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--vermilion)]" />
            <h2 className="m-0 text-[14.5px] font-semibold text-[var(--ink-primary)]">
              {t('nav.recent')}
            </h2>
          </div>

          <Button
            size="sm"
            variant="secondary"
            disabled={!selectedProject || recentQuery.isFetching}
            onClick={() => void recentQuery.refetch()}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${recentQuery.isFetching ? 'animate-spin' : ''}`}
            />
            {t('common.refresh')}
          </Button>
        </div>

        <div className="flex items-start gap-2 rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)]/80 px-3 py-1.5 text-[12px] text-[var(--ink-secondary)]">
          <Info className="w-3.5 h-3.5 text-[var(--cobalt)] shrink-0 mt-0.5" />
          <span>
            {pick(
              <>
                展示 Basic Memory（
                <code className="font-mono-code text-[11.5px] px-1 py-0.25 rounded bg-[var(--parchment-inset)]">
                  bm_recent
                </code>
                ，最长回溯 1 年）返回的近期新建或更新的笔记、Observations 与 Relations。这是近期变更流，而非完整的版本修订审计日志。
              </>,
              <>
                Shows recently created or updated notes, observations, and relations reported by Basic Memory (
                <code className="font-mono-code text-[11.5px] px-1 py-0.25 rounded bg-[var(--parchment-inset)]">
                  bm_recent
                </code>
                , up to 1 year). This is a recent change feed, not a complete revision audit log.
              </>,
            )}
          </span>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center gap-3 pt-0.5">
          {/* Project Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
              {pick('项目', 'Project')}
            </span>
            <Select
              value={selectedProject}
              onChange={(e) => {
                setSelectedProject(e.target.value);
                setPage(1);
              }}
              className="h-7.5 min-w-[150px] text-[12px]"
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

          {/* Timeframe Pills */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
              {pick('时间范围', 'Since')}
            </span>
            <div className="inline-flex rounded-[5px] p-0.5 bg-[var(--parchment-inset)] border border-[var(--hairline)]">
              {TIMEFRAME_PILLS.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => {
                    setSince(tf);
                    setPage(1);
                  }}
                  className={`px-2 py-0.5 rounded-[4px] text-[12px] font-medium tabular-nums transition-colors cursor-pointer ${
                    since === tf
                      ? 'bg-[var(--parchment-elevated)] text-[var(--vermilion)] shadow-xs'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {timeframeLabel(tf)}
                </button>
              ))}
            </div>
          </div>

          {/* Content Type Filter Chips */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
              {pick('类型', 'Types')}
            </span>
            <div className="flex items-center gap-1">
              {CONTENT_TYPE_VALUES.map((kindVal) => {
                const active = selectedKinds.includes(kindVal);
                return (
                  <button
                    key={kindVal}
                    type="button"
                    onClick={() => toggleKind(kindVal)}
                    className={`px-2 py-0.5 rounded-[4px] border text-[12px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                        : 'bg-[var(--parchment-elevated)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                    }`}
                  >
                    {contentTypeLabel(kindVal)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Chronological Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {!selectedProject ? (
          <EmptyState
            icon={<Activity className="w-8 h-8" />}
            title={pick('请选择项目', 'Select a project')}
            description={pick(
              '请在上方选择一个项目以查看近期笔记、Observations 与 Relations。',
              'Choose a project above to view its recent notes, observations, and relations.',
            )}
          />
        ) : recentQuery.isLoading ? (
          <div className="py-12 flex justify-center">
            <Spinner label={pick('正在加载近期活动…', 'Loading recent activity...')} />
          </div>
        ) : recentQuery.isError ? (
          <div className="rounded-[7px] border border-[var(--crimson)]/30 bg-[var(--crimson-soft)] px-4 py-3 text-[12.5px] text-[var(--crimson)]">
            <div className="font-medium">
              {pick('加载近期活动失败', 'Failed to load recent activity')}
            </div>
            <div className="mt-0.5 opacity-90">
              {recentQuery.error instanceof Error
                ? recentQuery.error.message
                : String(recentQuery.error)}
            </div>
          </div>
        ) : groupedItems.length === 0 ? (
          <EmptyState
            icon={<Activity className="w-8 h-8" />}
            title={pick('暂无近期活动', 'No recent activity')}
            description={pick(
              `在“${selectedProject}”最近 ${timeframeLabel(since)} 内未找到匹配记录。请尝试放宽时间范围或清除内容类型筛选。`,
              `No matching items found in "${selectedProject}" within the last ${since}. Try widening the timeframe or clearing content type filters.`,
            )}
          />
        ) : (
          <div className="space-y-5 max-w-4xl">
            {groupedItems.map((group) => (
              <section key={group.key} className="space-y-2">
                <div className="flex items-center gap-2 sticky top-0 z-10 py-1 bg-[var(--parchment-canvas)]/95 backdrop-blur-xs">
                  <span className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--ink-tertiary)]">
                    {group.label}
                  </span>
                  <div className="flex-1 h-px bg-[var(--hairline)]" />
                  <span className="text-[11px] text-[var(--ink-muted)] tabular-nums">
                    {group.items.length}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {group.items.map((item, idx) => {
                    const itemKey = `${item.kind}:${item.permalink}:${item.filePath}:${item.createdAt ?? ''}:${idx}`;
                    const Icon =
                      item.kind === 'observation'
                        ? MessageSquare
                        : item.kind === 'relation'
                          ? GitBranch
                          : FileText;
                    const iconTone =
                      item.kind === 'observation'
                        ? 'text-[var(--sage)] bg-[var(--sage-soft)]'
                        : item.kind === 'relation'
                          ? 'text-[var(--cobalt)] bg-[var(--cobalt-soft)]'
                          : 'text-[var(--vermilion)] bg-[var(--vermilion-soft)]';

                    const clock = formatClockTime(item.createdAt, locale);

                    return (
                      <div
                        key={itemKey}
                        onClick={() => handleOpenItem(item)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleOpenItem(item);
                          }
                        }}
                        className="group flex items-start gap-3 rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] hover:border-[var(--vermilion)]/45 hover:bg-[var(--parchment-hover)]/35 transition-colors px-3.5 py-2.5 cursor-pointer"
                      >
                        <div
                          className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 mt-0.5 ${iconTone}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              tone={
                                item.kind === 'observation'
                                  ? 'sage'
                                  : item.kind === 'relation'
                                    ? 'cobalt'
                                    : 'neutral'
                              }
                            >
                              {item.kind === 'entity'
                                ? pick('笔记', 'note')
                                : item.kind === 'observation'
                                  ? pick('Observation', 'observation')
                                  : pick('Relation', 'relation')}
                            </Badge>
                            {item.kind === 'observation' && item.category && (
                              <Badge tone="sage">[{item.category}]</Badge>
                            )}
                            <span className="text-[13px] font-semibold text-[var(--ink-primary)] group-hover:text-[var(--vermilion)] transition-colors truncate">
                              {item.title || item.filePath || item.permalink}
                            </span>
                          </div>

                          {/* Observation Content or Relation Triple or Entity Snippet */}
                          {item.kind === 'relation' && (item.fromEntity || item.toEntity) ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--ink-primary)]">
                              <span className="font-medium">
                                {item.fromEntity ?? item.title}
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                              <span className="font-mono-code text-[11.5px] px-1.5 py-0.25 rounded bg-[var(--cobalt-soft)] text-[var(--cobalt)]">
                                {item.relationType ?? 'links_to'}
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                              <span className="font-medium">
                                {item.toEntity ?? pick('未知目标', 'Unknown')}
                              </span>
                            </div>
                          ) : item.content ? (
                            <p className="m-0 text-[12.5px] text-[var(--ink-secondary)] line-clamp-2 whitespace-pre-wrap">
                              {item.content}
                            </p>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[var(--ink-tertiary)]">
                            {item.filePath && (
                              <span className="font-mono-code truncate max-w-[400px]">
                                {item.filePath}
                              </span>
                            )}
                            <span
                              className="inline-flex items-center gap-1 tabular-nums"
                              title={item.createdAt ?? undefined}
                            >
                              <Clock className="w-3 h-3" />
                              {formatRelativeTime(item.createdAt)}
                              {clock && <span className="opacity-75">({clock})</span>}
                            </span>
                          </div>
                        </div>

                        <ExternalLink className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--vermilion)] shrink-0 mt-1 transition-colors" />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}

            {/* hasMore-based Pagination */}
            {recentQuery.data && (
              <div className="flex items-center justify-between pt-3 border-t border-[var(--hairline)]">
                <div className="text-[12px] text-[var(--ink-tertiary)] tabular-nums">
                  {t('common.page', { page: recentQuery.data.page })} ·{' '}
                  {pick(
                    `${recentQuery.data.results.length} 条记录`,
                    `${recentQuery.data.results.length} item${recentQuery.data.results.length === 1 ? '' : 's'}`,
                  )}
                  {recentQuery.data.hasMore ? pick(' · 还有更多', ' · More available') : ''}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1 || recentQuery.isFetching}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    {t('common.prev')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!recentQuery.data.hasMore || recentQuery.isFetching}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    {t('common.next')}
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
