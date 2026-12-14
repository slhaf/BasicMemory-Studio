import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  GitBranch,
  ListChecks,
  Plus,
  Search,
  Sparkles,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import {
  appendObservationToMarkdown,
  appendRelationToMarkdown,
  parseObservations,
  parseRelationsAndLinks,
} from '@bms/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { Badge, Button, Input, Select } from '../ui/Primitives';

export interface StructuredBmBarProps {
  connectionId: string;
  project: string;
  content: string;
  onChange: (nextContent: string) => void;
  onNavigateLink?: (target: string) => void;
  readOnly?: boolean;
}

type StructuredTab = 'observations' | 'relations';

interface EntityOption {
  title: string;
  subtitle: string;
}

const OBSERVATION_CATEGORIES = [
  'decision',
  'fact',
  'tech',
  'lesson',
  'insight',
  'warning',
  'idea',
  'custom',
] as const;

const RELATION_TYPES = [
  'relates_to',
  'implements',
  'depends on',
  'part_of',
  'supersedes',
  'references',
  'blocks',
  'custom',
] as const;

export function StructuredBmBar({
  connectionId,
  project,
  content,
  onChange,
  onNavigateLink,
  readOnly = false,
}: StructuredBmBarProps) {
  const { pick } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<StructuredTab>('observations');

  // Observation form state
  const [obsCategorySelect, setObsCategorySelect] = useState<string>('decision');
  const [obsCustomCategory, setObsCustomCategory] = useState('');
  const [obsContent, setObsContent] = useState('');
  const [obsTags, setObsTags] = useState('');
  const [obsEffective, setObsEffective] = useState('');
  const [obsContext, setObsContext] = useState('');

  // Relation form state
  const [relTypeSelect, setRelTypeSelect] = useState<string>('relates_to');
  const [relCustomType, setRelCustomType] = useState('');
  const [relTarget, setRelTarget] = useState('');
  const [relContext, setRelContext] = useState('');

  // Entity picker state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [entityOptions, setEntityOptions] = useState<EntityOption[]>([]);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const observations = useMemo(() => parseObservations(content), [content]);
  const relations = useMemo(() => parseRelationsAndLinks(content), [content]);

  // Close entity picker dropdown on outside click
  useEffect(() => {
    if (!pickerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [pickerOpen]);

  // Live entity search for relation target picker
  useEffect(() => {
    if (!expanded || activeTab !== 'relations' || !pickerOpen) return;
    if (!connectionId || !project) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setPickerLoading(true);
      try {
        const query = relTarget.trim();
        const items: EntityOption[] = [];
        const seen = new Set<string>();

        if (query.length > 0) {
          const res = await api.search(connectionId, {
            project,
            query,
            mode: 'title',
            pageSize: 10,
            compact: true,
          });
          for (const item of res.results) {
            const title = item.title?.trim();
            if (!title || seen.has(title)) continue;
            seen.add(title);
            items.push({
              title,
              subtitle: item.filePath || item.permalink,
            });
          }
        } else {
          const res = await api.findFiles(connectionId, project, {
            pageSize: 12,
          });
          for (const node of res.nodes) {
            if (node.type !== 'file') continue;
            const title = (node.title || node.name.replace(/\.md$/i, '')).trim();
            if (!title || seen.has(title)) continue;
            seen.add(title);
            items.push({
              title,
              subtitle: node.filePath || node.permalink || node.name,
            });
          }
        }

        if (!cancelled) {
          setEntityOptions(items);
        }
      } catch {
        if (!cancelled) {
          setEntityOptions([]);
        }
      } finally {
        if (!cancelled) {
          setPickerLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [expanded, activeTab, pickerOpen, relTarget, connectionId, project]);

  const openTab = (tab: StructuredTab) => {
    if (expanded && activeTab === tab) {
      setExpanded(false);
    } else {
      setActiveTab(tab);
      setExpanded(true);
    }
  };

  const handleAddObservation = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const trimmedContent = obsContent.trim();
    if (!trimmedContent) return;

    const category =
      obsCategorySelect === 'custom'
        ? obsCustomCategory.trim() || null
        : obsCategorySelect;
    const tags = obsTags
      .split(',')
      .map((t) => t.replace(/^#+/, '').trim())
      .filter(Boolean);

    const updated = appendObservationToMarkdown(content, {
      category,
      content: trimmedContent,
      tags,
      effective: obsEffective.trim() || null,
      context: obsContext.trim() || null,
    });
    onChange(updated);
    setObsContent('');
    setObsTags('');
    setObsEffective('');
    setObsContext('');
  };

  const handleAddRelation = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const target = relTarget.trim();
    const relationType =
      relTypeSelect === 'custom' ? relCustomType.trim() : relTypeSelect;
    if (!target || !relationType) return;

    const updated = appendRelationToMarkdown(content, {
      relationType,
      target,
      context: relContext.trim() || null,
    });
    onChange(updated);
    setRelTarget('');
    setRelContext('');
    setPickerOpen(false);
  };

  return (
    <div className="border-t border-[var(--hairline)] bg-[var(--parchment-rail)] shrink-0">
      {/* Compact drawer header */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openTab('observations')}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-2 py-0.5 text-[12px] font-medium transition-colors cursor-pointer border ${
              expanded && activeTab === 'observations'
                ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] border-[var(--hairline-strong)]'
                : 'bg-transparent text-[var(--ink-secondary)] border-transparent hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5 text-[var(--vermilion)]" />
            <span>Observations</span>
            <Badge tone="neutral">{observations.length}</Badge>
          </button>

          <button
            type="button"
            onClick={() => openTab('relations')}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-2 py-0.5 text-[12px] font-medium transition-colors cursor-pointer border ${
              expanded && activeTab === 'relations'
                ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] border-[var(--hairline-strong)]'
                : 'bg-transparent text-[var(--ink-secondary)] border-transparent hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5 text-[var(--cobalt)]" />
            <span>Relations</span>
            <Badge tone="neutral">{relations.length}</Badge>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-label={
            expanded
              ? pick('收起结构化记忆抽屉', 'Collapse structured memory drawer')
              : pick('展开结构化记忆抽屉', 'Expand structured memory drawer')
          }
          className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11.5px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)] cursor-pointer bg-transparent border-0"
        >
          <Sparkles className="w-3 h-3" />
          <span className="hidden sm:inline">
            {pick('结构化记忆', 'Structured BM')}
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Expandable body */}
      {expanded && (
        <div className="border-t border-[var(--hairline)] bg-[var(--parchment-canvas)] px-3 py-2.5 max-h-72 overflow-y-auto">
          {activeTab === 'observations' ? (
            <div className="space-y-3">
              {!readOnly && (
                <form
                  onSubmit={handleAddObservation}
                  className="rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] p-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Select
                      value={obsCategorySelect}
                      onChange={(e) => setObsCategorySelect(e.target.value)}
                      className="h-7 text-[12px] w-32"
                      aria-label={pick('Observation 分类', 'Observation category')}
                    >
                      {OBSERVATION_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat === 'custom'
                            ? pick('自定义…', 'Custom…')
                            : `[${cat}]`}
                        </option>
                      ))}
                    </Select>

                    {obsCategorySelect === 'custom' && (
                      <Input
                        value={obsCustomCategory}
                        onChange={(e) => setObsCustomCategory(e.target.value)}
                        placeholder={pick('自定义分类', 'category')}
                        className="h-7 w-28 text-[12px]"
                      />
                    )}

                    <Input
                      value={obsContent}
                      onChange={(e) => setObsContent(e.target.value)}
                      placeholder={pick(
                        '输入 Observation 内容…',
                        'Observation statement…',
                      )}
                      className="h-7 flex-1 min-w-[200px] text-[12.5px]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      value={obsTags}
                      onChange={(e) => setObsTags(e.target.value)}
                      placeholder={pick(
                        '标签（英文逗号分隔，如 api, perf）',
                        'tags (comma-separated, e.g. api, perf)',
                      )}
                      className="h-7 flex-1 min-w-[160px] text-[12px]"
                    />
                    <Input
                      value={obsEffective}
                      onChange={(e) => setObsEffective(e.target.value)}
                      placeholder={pick(
                        '@effective（如 2026-05）',
                        '@effective (e.g. 2026-05)',
                      )}
                      className="h-7 w-40 text-[12px] font-mono-code"
                    />
                    <Input
                      value={obsContext}
                      onChange={(e) => setObsContext(e.target.value)}
                      placeholder={pick('（可选上下文）', '(optional context)')}
                      className="h-7 flex-1 min-w-[140px] text-[12px]"
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="xs"
                      disabled={!obsContent.trim()}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {pick('添加 Observation', 'Add Observation')}
                    </Button>
                  </div>
                </form>
              )}

              {observations.length === 0 ? (
                <div className="text-[12px] text-[var(--ink-tertiary)] py-3 text-center">
                  {pick(
                    <>
                      尚未解析到结构化 Observations。可在上方添加，或直接书写{' '}
                      <code className="font-mono-code">
                        - [decision] ... #tag
                      </code>
                      。
                    </>,
                    <>
                      No structured observations parsed yet. Add one above or
                      write{' '}
                      <code className="font-mono-code">
                        - [decision] ... #tag
                      </code>
                      .
                    </>,
                  )}
                </div>
              ) : (
                <ul className="space-y-1.5 m-0 p-0 list-none">
                  {observations.map((obs, idx) => (
                    <li
                      key={`${obs.line}-${idx}`}
                      className="flex flex-wrap items-baseline gap-1.5 rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-1.5 text-[12.5px]"
                    >
                      <span className="font-mono-code text-[11px] text-[var(--ink-muted)] tabular-nums">
                        L{obs.line}
                      </span>
                      {obs.category && (
                        <Badge tone="accent">{obs.category}</Badge>
                      )}
                      <span className="text-[var(--ink-primary)] break-words">
                        {obs.content}
                      </span>
                      {obs.tags.map((tag) => (
                        <Badge key={tag} tone="neutral">
                          #{tag}
                        </Badge>
                      ))}
                      {obs.effective && (
                        <Badge tone="sage">@effective({obs.effective})</Badge>
                      )}
                      {obs.context && (
                        <span className="text-[11.5px] text-[var(--ink-tertiary)] italic">
                          ({obs.context})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {!readOnly && (
                <form
                  onSubmit={handleAddRelation}
                  className="rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] p-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Select
                      value={relTypeSelect}
                      onChange={(e) => setRelTypeSelect(e.target.value)}
                      className="h-7 text-[12px] w-36"
                      aria-label={pick('Relation 类型', 'Relation type')}
                    >
                      {RELATION_TYPES.map((rt) => (
                        <option key={rt} value={rt}>
                          {rt === 'custom' ? pick('自定义…', 'Custom…') : rt}
                        </option>
                      ))}
                    </Select>

                    {relTypeSelect === 'custom' && (
                      <Input
                        value={relCustomType}
                        onChange={(e) => setRelCustomType(e.target.value)}
                        placeholder={pick('关系类型', 'relation type')}
                        className="h-7 w-32 text-[12px]"
                      />
                    )}

                    {/* Entity Picker */}
                    <div
                      ref={pickerRef}
                      className="relative flex-1 min-w-[200px]"
                    >
                      <div className="relative flex items-center">
                        <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2 pointer-events-none" />
                        <Input
                          value={relTarget}
                          onFocus={() => setPickerOpen(true)}
                          onChange={(e) => {
                            setRelTarget(e.target.value);
                            setPickerOpen(true);
                          }}
                          placeholder={pick(
                            '选择或输入目标笔记…',
                            'Pick or type target note…',
                          )}
                          className="h-7 pl-7 pr-7 text-[12.5px]"
                        />
                        {pickerLoading && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ink-muted)] absolute right-2" />
                        )}
                      </div>

                      {pickerOpen && (
                        <div className="absolute left-0 right-0 bottom-full mb-1 z-30 max-h-44 overflow-y-auto rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] shadow-[var(--shadow-popover)]">
                          {entityOptions.length === 0 ? (
                            <div className="px-2.5 py-2 text-[11.5px] text-[var(--ink-tertiary)]">
                              {pickerLoading
                                ? pick('正在搜索笔记…', 'Searching notes…')
                                : pick(
                                    '未找到匹配笔记——点击“插入 Relation”将创建前向链接。',
                                    'No matching notes found — press Insert to create a forward link.',
                                  )}
                            </div>
                          ) : (
                            entityOptions.map((opt) => (
                              <button
                                key={`${opt.title}::${opt.subtitle}`}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setRelTarget(opt.title);
                                  setPickerOpen(false);
                                }}
                                className="w-full text-left px-2.5 py-1.5 hover:bg-[var(--parchment-hover)] flex items-center justify-between gap-2 cursor-pointer bg-transparent border-0 border-b border-[var(--hairline)]/50 last:border-b-0"
                              >
                                <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                                  {opt.title}
                                </span>
                                <span className="text-[11px] font-mono-code text-[var(--ink-tertiary)] truncate max-w-[50%]">
                                  {opt.subtitle}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      value={relContext}
                      onChange={(e) => setRelContext(e.target.value)}
                      placeholder={pick('（可选上下文）', '(optional context)')}
                      className="h-7 flex-1 min-w-[180px] text-[12px]"
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="xs"
                      disabled={
                        !relTarget.trim() ||
                        (relTypeSelect === 'custom' && !relCustomType.trim())
                      }
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {pick('插入 Relation', 'Insert Relation')}
                    </Button>
                  </div>
                </form>
              )}

              {relations.length === 0 ? (
                <div className="text-[12px] text-[var(--ink-tertiary)] py-3 text-center">
                  {pick(
                    <>
                      尚未发现 Relations 或 WikiLinks。可在上方插入，或直接书写{' '}
                      <code className="font-mono-code">
                        - relates_to [[Target Note]]
                      </code>
                      。
                    </>,
                    <>
                      No relations or WikiLinks found yet. Insert one above or
                      write{' '}
                      <code className="font-mono-code">
                        - relates_to [[Target Note]]
                      </code>
                      .
                    </>,
                  )}
                </div>
              ) : (
                <ul className="space-y-1.5 m-0 p-0 list-none">
                  {relations.map((rel, idx) => (
                    <li
                      key={`${rel.line}-${rel.target}-${idx}`}
                      className="flex flex-wrap items-center gap-1.5 rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-2.5 py-1.5 text-[12.5px]"
                    >
                      <span className="font-mono-code text-[11px] text-[var(--ink-muted)] tabular-nums">
                        L{rel.line}
                      </span>
                      <Badge tone={rel.isExplicit ? 'cobalt' : 'neutral'}>
                        {rel.relationType}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => onNavigateLink?.(rel.target)}
                        className="bm-wikilink inline-flex items-center gap-1 text-[12px]"
                        title={pick(`打开 ${rel.target}`, `Open ${rel.target}`)}
                      >
                        <span>
                          {rel.alias ? `${rel.alias} → ${rel.target}` : rel.target}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                      </button>
                      {rel.context && (
                        <span className="text-[11.5px] text-[var(--ink-tertiary)] italic">
                          ({rel.context})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
