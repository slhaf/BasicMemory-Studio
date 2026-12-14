import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Plus,
  Trash2,
  X,
  Info,
  Tag,
} from 'lucide-react';
import {
  parseFrontmatterObject,
  updateFrontmatterPreservingUnknown,
} from '@bms/shared';
import { useI18n } from '../../i18n';
import { Badge, Button, Input } from '../ui/Primitives';

export interface FrontmatterBarProps {
  content: string;
  onChange: (nextContent: string) => void;
  readOnly?: boolean;
  defaultExpanded?: boolean;
}

const STANDARD_KEYS = new Set(['title', 'type', 'tags', 'permalink']);
const TYPE_SUGGESTIONS = [
  'note',
  'decision',
  'spec',
  'schema',
  'person',
  'meeting',
  'project',
  'guide',
  'reference',
];

function normalizeTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseEditedValue(rawText: string, previousValue?: unknown): unknown {
  const trimmed = rawText.trim();
  if (trimmed === '') return '';

  // Preserve or parse JSON structures when input looks like array/object or previously was one
  if (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return rawText;
    }
  }

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;

  if (
    typeof previousValue === 'number' ||
    /^-?\d+(?:\.\d+)?$/.test(trimmed)
  ) {
    const n = Number(trimmed);
    if (!Number.isNaN(n) && trimmed === String(n)) {
      return n;
    }
  }

  return rawText;
}

export function FrontmatterBar({
  content,
  onChange,
  readOnly = false,
  defaultExpanded = false,
}: FrontmatterBarProps) {
  const { t, pick } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [tagInput, setTagInput] = useState('');
  const [addingField, setAddingField] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [copiedPermalink, setCopiedPermalink] = useState(false);
  const [removedKeyNotice, setRemovedKeyNotice] = useState(false);

  const fm = useMemo(() => parseFrontmatterObject(content), [content]);

  const titleVal = typeof fm['title'] === 'string' ? fm['title'] : '';
  const typeVal = typeof fm['type'] === 'string' ? fm['type'] : '';
  const permalinkVal =
    typeof fm['permalink'] === 'string' ? fm['permalink'] : '';
  const tags = useMemo(() => normalizeTags(fm['tags']), [fm]);

  const customEntries = useMemo(
    () =>
      Object.entries(fm).filter(([key]) => !STANDARD_KEYS.has(key)),
    [fm],
  );

  const applyPatch = (patch: {
    set?: Record<string, unknown>;
    remove?: string[];
  }) => {
    if (readOnly) return;
    const next = updateFrontmatterPreservingUnknown(content, patch);
    onChange(next);
  };

  const handleAddTag = () => {
    if (readOnly) return;
    const cleaned = tagInput.replace(/^#+/, '').trim();
    if (!cleaned) return;
    if (tags.includes(cleaned)) {
      setTagInput('');
      return;
    }
    applyPatch({ set: { tags: [...tags, cleaned] } });
    setTagInput('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    if (readOnly) return;
    const nextTags = tags.filter((tag) => tag !== tagToRemove);
    applyPatch({ set: { tags: nextTags } });
  };

  const handleRemoveCustomKey = (key: string) => {
    if (readOnly) return;
    applyPatch({ remove: [key] });
    setRemovedKeyNotice(true);
  };

  const handleAddCustomField = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const key = newKey.trim();
    if (!key) return;
    applyPatch({ set: { [key]: parseEditedValue(newValue) } });
    setNewKey('');
    setNewValue('');
    setAddingField(false);
  };

  const handleCopyPermalink = async () => {
    if (!permalinkVal) return;
    try {
      await navigator.clipboard.writeText(permalinkVal);
      setCopiedPermalink(true);
      setTimeout(() => setCopiedPermalink(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="border-b border-[var(--hairline)] bg-[var(--parchment-rail)]/65">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer bg-transparent border-0 p-0 min-w-0"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--ink-tertiary)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-tertiary)]" />
          )}
          <span>Frontmatter</span>
          {!expanded && (
            <span className="flex items-center gap-1.5 ml-1 truncate text-[11.5px] text-[var(--ink-tertiary)] font-normal">
              {typeVal && <Badge tone="accent">{typeVal}</Badge>}
              {tags.length > 0 && (
                <Badge tone="neutral">
                  <Tag className="w-2.5 h-2.5" />
                  {tags.length}
                </Badge>
              )}
              {customEntries.length > 0 && (
                <Badge tone="cobalt">
                  {pick(
                    `+${customEntries.length} 个字段`,
                    `+${customEntries.length} fields`,
                  )}
                </Badge>
              )}
            </span>
          )}
        </button>

        {permalinkVal && (
          <button
            type="button"
            onClick={handleCopyPermalink}
            title={pick(
              `复制 Permalink：${permalinkVal}`,
              `Copy permalink: ${permalinkVal}`,
            )}
            className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-mono-code text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)] cursor-pointer bg-transparent border border-[var(--hairline)] max-w-[260px] truncate"
          >
            <span className="truncate">{permalinkVal}</span>
            {copiedPermalink ? (
              <Check className="w-3 h-3 shrink-0 text-[var(--sage)]" />
            ) : (
              <Copy className="w-3 h-3 shrink-0" />
            )}
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-[var(--hairline)]/70">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                title
              </span>
              <Input
                value={titleVal}
                disabled={readOnly}
                placeholder={pick('笔记标题', 'Note title')}
                className="h-7 text-[12.5px]"
                onChange={(e) => applyPatch({ set: { title: e.target.value } })}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                type
              </span>
              <Input
                value={typeVal}
                disabled={readOnly}
                list="bms-frontmatter-type-options"
                placeholder="note"
                className="h-7 text-[12.5px]"
                onChange={(e) => applyPatch({ set: { type: e.target.value } })}
              />
              <datalist id="bms-frontmatter-type-options">
                {TYPE_SUGGESTIONS.map((typeOption) => (
                  <option key={typeOption} value={typeOption} />
                ))}
              </datalist>
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                {pick('permalink（只读）', 'permalink (read-only)')}
              </span>
              <div className="h-7 flex items-center justify-between gap-1.5 rounded-[5px] bg-[var(--parchment-inset)]/70 px-2 border border-[var(--hairline)] text-[12px] font-mono-code text-[var(--ink-secondary)]">
                <span className="truncate">{permalinkVal || '—'}</span>
                {permalinkVal && (
                  <button
                    type="button"
                    onClick={handleCopyPermalink}
                    aria-label={pick('复制 Permalink', 'Copy permalink')}
                    className="text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] cursor-pointer bg-transparent border-0 p-0"
                  >
                    {copiedPermalink ? (
                      <Check className="w-3.5 h-3.5 text-[var(--sage)]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Tags row */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[var(--ink-tertiary)] mr-1">
              tags
            </span>
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--parchment-elevated)] border border-[var(--hairline-strong)] px-1.5 py-0.5 text-[11.5px] text-[var(--ink-primary)]"
              >
                <span>#{tag}</span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={pick(`移除标签 ${tag}`, `Remove tag ${tag}`)}
                    className="text-[var(--ink-muted)] hover:text-[var(--crimson)] cursor-pointer bg-transparent border-0 p-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
            {!readOnly && (
              <div className="inline-flex items-center gap-1">
                <Input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder={pick('+ 标签', '+ tag')}
                  className="h-6 w-28 px-2 text-[11.5px]"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={handleAddTag}
                  disabled={!tagInput.trim()}
                >
                  {pick('添加', 'Add')}
                </Button>
              </div>
            )}
          </div>

          {/* Custom / unknown YAML fields */}
          {customEntries.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-[var(--hairline)]/60">
              <div className="text-[11px] font-medium text-[var(--ink-tertiary)]">
                {pick('自定义字段', 'Custom fields')}
              </div>
              <div className="space-y-1.5">
                {customEntries.map(([key, val]) => (
                  <CustomFieldRow
                    key={key}
                    fieldKey={key}
                    value={val}
                    readOnly={readOnly}
                    onCommit={(nextVal) => applyPatch({ set: { [key]: nextVal } })}
                    onRemove={() => handleRemoveCustomKey(key)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Add custom field */}
          {!readOnly && (
            <div className="pt-0.5">
              {addingField ? (
                <form
                  onSubmit={handleAddCustomField}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <Input
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    placeholder={pick('字段名', 'field_name')}
                    className="h-7 w-36 font-mono-code text-[12px]"
                    autoFocus
                  />
                  <Input
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    placeholder={pick(
                      '字段值（支持 JSON，如 ["a","b"]）',
                      'value (or JSON e.g. ["a","b"])',
                    )}
                    className="h-7 flex-1 min-w-[160px] text-[12px]"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="xs"
                    disabled={!newKey.trim()}
                  >
                    {pick('保存字段', 'Save field')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setAddingField(false);
                      setNewKey('');
                      setNewValue('');
                    }}
                  >
                    {t('common.cancel')}
                  </Button>
                </form>
              ) : (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setAddingField(true)}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {pick('添加字段', 'Add field')}
                </Button>
              )}
            </div>
          )}

          {removedKeyNotice && (
            <div className="flex items-start gap-1.5 rounded-[5px] bg-[var(--amber-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--amber)]">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {pick(
                  <>
                    提示：Basic Memory 的{' '}
                    <code className="font-mono-code">bm_write</code>{' '}
                    在覆盖写入时会合并省略的 Frontmatter
                    键，因此删除字段可能需要直接编辑 YAML 或在保存后核对。
                  </>,
                  <>
                    Note: Basic Memory&apos;s{' '}
                    <code className="font-mono-code">bm_write</code> merges
                    omitted frontmatter keys on overwrite, so deleting a key may
                    require editing the YAML directly or verifying after save.
                  </>,
                )}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CustomFieldRow({
  fieldKey,
  value,
  readOnly,
  onCommit,
  onRemove,
}: {
  fieldKey: string;
  value: unknown;
  readOnly: boolean;
  onCommit: (nextVal: unknown) => void;
  onRemove: () => void;
}) {
  const { pick } = useI18n();
  const formatted = formatFieldValue(value);
  const [draft, setDraft] = useState(formatted);

  useEffect(() => {
    setDraft(formatted);
  }, [formatted]);

  const commit = () => {
    if (readOnly) return;
    if (draft === formatted) return;
    onCommit(parseEditedValue(draft, value));
  };

  return (
    <div className="flex items-center gap-1.5">
      <span
        className="w-32 sm:w-40 shrink-0 truncate font-mono-code text-[11.5px] text-[var(--ink-secondary)]"
        title={fieldKey}
      >
        {fieldKey}
      </span>
      <Input
        value={draft}
        disabled={readOnly}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        className="h-7 flex-1 text-[12px] font-mono-code"
      />
      {!readOnly && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={pick(`移除字段 ${fieldKey}`, `Remove field ${fieldKey}`)}
          title={pick(`移除 ${fieldKey}`, `Remove ${fieldKey}`)}
          className="p-1 rounded-[4px] text-[var(--ink-muted)] hover:text-[var(--crimson)] hover:bg-[var(--crimson-soft)] cursor-pointer bg-transparent border-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
