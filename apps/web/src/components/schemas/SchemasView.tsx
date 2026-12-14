import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  GitCompareArrows,
  Info,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  ProjectInfoSummary,
  SchemaDiffField,
  SchemaDiffReport,
  SchemaEntityValidation,
  SchemaInferReport,
  SchemaNoteSummary,
  SchemaValidationReport,
} from '@bms/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Modal,
  Spinner,
  TextArea,
  formatRelativeTime,
} from '../ui/Primitives';

export interface SchemasViewProps {
  connectionId: string;
  project: string;
  projectInfo?: ProjectInfoSummary | null;
  isReadOnly?: boolean;
}

type SchemaWorkspaceTab = 'definitions' | 'infer' | 'drift';
type ValidationScope =
  | { kind: 'type'; value: string }
  | { kind: 'all' }
  | { kind: 'note'; value: string };

function toPascalEntityName(noteType: string): string {
  const clean = noteType.trim();
  if (!clean) return 'Entity';
  return clean
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function formatYamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const str = String(value);
  if (
    str === '' ||
    /^(?:true|false|null|yes|no|on|off|~)$/i.test(str) ||
    /^-?\d+(?:\.\d+)?$/.test(str) ||
    /[:#\[\]{}&*!|>'"%@`\n\r]/.test(str) ||
    /^\s|\s$/.test(str)
  ) {
    return JSON.stringify(str);
  }
  return str;
}

function serializeYamlValue(value: unknown, indent = 0): string {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const allScalars = value.every(
      (item) => item === null || (typeof item !== 'object' && !Array.isArray(item)),
    );
    if (allScalars && value.length <= 6) {
      return `[${value.map((v) => formatYamlScalar(v)).join(', ')}]`;
    }
    return value
      .map((item) => {
        if (item && typeof item === 'object') {
          const nested = serializeYamlValue(item, indent + 2);
          return `${pad}- ${nested.trimStart()}`;
        }
        return `${pad}- ${formatYamlScalar(item)}`;
      })
      .join('\n');
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return entries
      .map(([k, v]) => {
        const safeKey = /[:#\s\[\]{}]/.test(k) ? JSON.stringify(k) : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const nested = serializeYamlValue(v, indent + 2);
          return nested === '{}'
            ? `${pad}${safeKey}: {}`
            : `${pad}${safeKey}:\n${nested}`;
        }
        if (Array.isArray(v)) {
          const formatted = serializeYamlValue(v, indent + 2);
          if (formatted.startsWith('[')) {
            return `${pad}${safeKey}: ${formatted}`;
          }
          return `${pad}${safeKey}:\n${formatted}`;
        }
        return `${pad}${safeKey}: ${formatYamlScalar(v)}`;
      })
      .join('\n');
  }
  return formatYamlScalar(value);
}

function buildSchemaMarkdown(report: SchemaInferReport): {
  defaultPath: string;
  yamlPreview: string;
  fullMarkdown: string;
} {
  const entityName = toPascalEntityName(report.noteType);
  const schemaBody =
    Object.keys(report.suggestedSchema).length > 0
      ? serializeYamlValue(report.suggestedSchema, 2)
      : '  # Add Picoschema fields here';

  const yamlLines = [
    `title: ${formatYamlScalar(`${entityName} Schema`)}`,
    'type: schema',
    `entity: ${formatYamlScalar(report.noteType)}`,
    'version: 1',
    'settings:',
    '  validation: warn',
    'schema:',
    schemaBody,
  ];
  const yamlPreview = yamlLines.join('\n');
  const fullMarkdown = [
    '---',
    yamlPreview,
    '---',
    '',
    `# ${entityName} Schema`,
    '',
    `Inferred from ${report.notesAnalyzed} \`${report.noteType}\` note${report.notesAnalyzed === 1 ? '' : 's'}.`,
    '',
  ].join('\n');

  return {
    defaultPath: `schemas/${entityName}.md`,
    yamlPreview,
    fullMarkdown,
  };
}

function sourceTone(source: string): 'cobalt' | 'sage' | 'amber' | 'neutral' {
  if (source === 'frontmatter') return 'amber';
  if (source === 'observation') return 'sage';
  if (source === 'relation') return 'cobalt';
  return 'neutral';
}

function normalizePercent(percentage: number): number {
  if (!Number.isFinite(percentage)) return 0;
  // Handle either 0..1 ratio or 0..100 percentage cleanly
  const pct = percentage <= 1 && percentage > 0 ? percentage * 100 : percentage;
  return Math.min(Math.max(Math.round(pct), 0), 100);
}

export function SchemasView({
  connectionId,
  project,
  projectInfo,
  isReadOnly = false,
}: SchemasViewProps) {
  const { t, pick } = useI18n();
  const queryClient = useQueryClient();
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [activeTab, setActiveTab] = useState<SchemaWorkspaceTab>('definitions');
  const [selectedEntity, setSelectedEntity] = useState<string | null>(null);

  // Validation tab state
  const [singleNoteInput, setSingleNoteInput] = useState('');
  const [validationReport, setValidationReport] =
    useState<SchemaValidationReport | null>(null);
  const [validationScope, setValidationScope] = useState<ValidationScope | null>(null);
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});

  // Infer tab state
  const availableNoteTypes = useMemo(() => {
    const entries = Object.entries(projectInfo?.noteTypes ?? {});
    return entries.sort((a, b) => b[1] - a[1]);
  }, [projectInfo]);

  const [inferNoteType, setInferNoteType] = useState<string>(
    availableNoteTypes[0]?.[0] ?? '',
  );
  const [inferThreshold, setInferThreshold] = useState<number>(0.25);
  const [inferReport, setInferReport] = useState<SchemaInferReport | null>(null);

  // Save schema modal state
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [draftPath, setDraftPath] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');
  const [allowOverwrite, setAllowOverwrite] = useState(false);

  // Drift tab state
  const [driftNoteType, setDriftNoteType] = useState<string>('');
  const [driftReport, setDriftReport] = useState<SchemaDiffReport | null>(null);

  const schemasQuery = useQuery({
    queryKey: ['schemas', connectionId, project],
    enabled: Boolean(connectionId && project),
    queryFn: () => api.listSchemas(connectionId, project),
  });

  const schemas = schemasQuery.data ?? [];

  useEffect(() => {
    setValidationReport(null);
    setInferReport(null);
    setDriftReport(null);
    setExpandedNotes({});
  }, [connectionId, project]);

  useEffect(() => {
    if (schemas.length === 0) {
      setSelectedEntity(null);
      return;
    }
    const stillExists =
      selectedEntity !== null && schemas.some((s) => s.entity === selectedEntity);
    if (!stillExists) {
      const first = schemas[0];
      if (first) setSelectedEntity(first.entity);
    }
  }, [schemas, selectedEntity]);

  useEffect(() => {
    if (!inferNoteType && availableNoteTypes[0]?.[0]) {
      setInferNoteType(availableNoteTypes[0][0]);
    }
  }, [availableNoteTypes, inferNoteType]);

  useEffect(() => {
    if (!driftNoteType) {
      const fallback = selectedEntity ?? schemas[0]?.entity ?? availableNoteTypes[0]?.[0] ?? '';
      if (fallback) setDriftNoteType(fallback);
    }
  }, [driftNoteType, selectedEntity, schemas, availableNoteTypes]);

  const selectedSchema: SchemaNoteSummary | null = useMemo(
    () => schemas.find((s) => s.entity === selectedEntity) ?? null,
    [schemas, selectedEntity],
  );

  const validateMutation = useMutation({
    mutationFn: (params: {
      noteType?: string;
      identifier?: string;
      scope: ValidationScope;
    }) =>
      api.validateSchema(connectionId, project, {
        noteType: params.noteType,
        identifier: params.identifier,
      }),
    onSuccess: (report, vars) => {
      setValidationReport(report);
      setValidationScope(vars.scope);
      const nextExpanded: Record<string, boolean> = {};
      for (const entry of report.results) {
        if (!entry.passed || entry.errors.length > 0 || entry.warnings.length > 0) {
          nextExpanded[entry.noteIdentifier] = true;
        }
      }
      setExpandedNotes(nextExpanded);
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('Schema 校验失败', 'Schema validation failed'),
        detail: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const inferMutation = useMutation({
    mutationFn: (params: { noteType: string; threshold: number }) =>
      api.inferSchema(connectionId, project, params),
    onSuccess: (report) => {
      setInferReport(report);
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('Schema 推断失败', 'Schema inference failed'),
        detail: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const diffMutation = useMutation({
    mutationFn: (noteType: string) =>
      api.diffSchema(connectionId, project, { noteType }),
    onSuccess: (report) => {
      setDriftReport(report);
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('Schema 漂移检测失败', 'Schema drift check failed'),
        detail: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const saveSchemaMutation = useMutation({
    mutationFn: (params: { path: string; content: string; overwrite: boolean }) =>
      api.writeNote(connectionId, project, {
        identifier: params.path,
        content: params.content,
        noteType: 'schema',
        overwrite: params.overwrite,
      }),
    onSuccess: (saved) => {
      setSaveModalOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ['schemas', connectionId, project],
      });
      const zhAction =
        saved.action === 'created'
          ? '创建'
          : saved.action === 'updated'
            ? '更新'
            : '保存';
      pushToast({
        kind: 'success',
        title: pick(`Schema 笔记已${zhAction}`, `Schema note ${saved.action}`),
        detail: saved.filePath,
      });
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('保存 Schema 笔记失败', 'Failed to save schema note'),
        detail: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const generatedInferPreview = useMemo(
    () => (inferReport ? buildSchemaMarkdown(inferReport) : null),
    [inferReport],
  );

  const handleOpenNote = (identifier: string, title?: string, filePath?: string) => {
    openNoteTab({
      connectionId,
      project,
      identifier,
      title: title || identifier,
      filePath,
    });
  };

  const handleOpenSaveModal = () => {
    if (!generatedInferPreview || isReadOnly) return;
    const existingMatch = schemas.find(
      (s) =>
        s.entity.toLowerCase() === inferReport?.noteType.toLowerCase() ||
        s.filePath === generatedInferPreview.defaultPath,
    );
    setDraftPath(existingMatch?.filePath ?? generatedInferPreview.defaultPath);
    setDraftMarkdown(generatedInferPreview.fullMarkdown);
    setAllowOverwrite(Boolean(existingMatch));
    setSaveModalOpen(true);
  };

  const toggleNoteExpanded = (noteId: string) => {
    setExpandedNotes((prev) => ({ ...prev, [noteId]: !prev[noteId] }));
  };

  const matchingDriftSchema = useMemo(() => {
    if (!driftReport) return null;
    return (
      schemas.find(
        (s) => s.entity.toLowerCase() === driftReport.noteType.toLowerCase(),
      ) ?? null
    );
  }, [schemas, driftReport]);

  const driftCandidateTypes = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of schemas) {
      if (!seen.has(s.entity)) {
        seen.add(s.entity);
        list.push(s.entity);
      }
    }
    for (const [nt] of availableNoteTypes) {
      if (!seen.has(nt)) {
        seen.add(nt);
        list.push(nt);
      }
    }
    return list;
  }, [schemas, availableNoteTypes]);

  const validationScopeText = useMemo(() => {
    if (!validationScope) return '';
    switch (validationScope.kind) {
      case 'type':
        return pick(`类型：${validationScope.value}`, `Type: ${validationScope.value}`);
      case 'all':
        return pick('全部项目 Schema', 'All Project Schemas');
      case 'note':
        return pick(`笔记：${validationScope.value}`, `Note: ${validationScope.value}`);
    }
  }, [validationScope, pick]);

  const renderDriftFieldTable = (
    title: string,
    emptyText: string,
    fields: SchemaDiffField[],
    tone: 'sage' | 'amber',
  ) => (
    <div className="rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] flex items-center justify-between">
        <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
          {title}
        </span>
        <Badge tone={fields.length > 0 ? tone : 'neutral'}>{fields.length}</Badge>
      </div>
      {fields.length === 0 ? (
        <div className="px-3.5 py-3 text-[12px] text-[var(--ink-tertiary)]">
          {emptyText}
        </div>
      ) : (
        <table className="w-full border-collapse text-left text-[12.5px]">
          <thead>
            <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wide text-[var(--ink-tertiary)]">
              <th className="py-1.5 px-3 font-medium">{pick('字段', 'Field')}</th>
              <th className="py-1.5 px-3 font-medium">{pick('来源', 'Source')}</th>
              <th className="py-1.5 px-3 font-medium">{pick('出现频次', 'Frequency')}</th>
              <th className="py-1.5 px-3 font-medium w-44">{pick('覆盖率', 'Coverage')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--hairline)]">
            {fields.map((f) => {
              const pct = normalizePercent(f.percentage);
              return (
                <tr key={`${f.source}:${f.name}`}>
                  <td className="py-2 px-3 font-mono-code text-[var(--ink-primary)]">
                    {f.name}
                  </td>
                  <td className="py-2 px-3">
                    <Badge tone={sourceTone(f.source)}>{f.source}</Badge>
                  </td>
                  <td className="py-2 px-3 tabular-nums text-[var(--ink-secondary)]">
                    {f.count} / {f.total}
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--parchment-inset)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            tone === 'sage' ? 'bg-[var(--sage)]' : 'bg-[var(--amber)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[11.5px] tabular-nums text-[var(--ink-tertiary)] w-9 text-right">
                        {pct}%
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );

  const renderValidationEntry = (entry: SchemaEntityValidation) => {
    const isExpanded = Boolean(expandedNotes[entry.noteIdentifier]);
    const hasErrors = entry.errors.length > 0 || !entry.passed;
    const hasWarnings = entry.warnings.length > 0;
    const unmatchedObsEntries = Object.entries(entry.unmatchedObservations);

    return (
      <div
        key={`${entry.schemaEntity}:${entry.noteIdentifier}`}
        className="rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-[var(--parchment-hover)] transition-colors">
          <button
            type="button"
            onClick={() => toggleNoteExpanded(entry.noteIdentifier)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
            )}
            {hasErrors ? (
              <AlertCircle className="w-4 h-4 text-[var(--crimson)] shrink-0" />
            ) : hasWarnings ? (
              <AlertTriangle className="w-4 h-4 text-[var(--amber)] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[var(--sage)] shrink-0" />
            )}
            <span className="font-mono-code text-[12.5px] text-[var(--ink-primary)] truncate">
              {entry.noteIdentifier}
            </span>
            <Badge tone="neutral">{entry.schemaEntity}</Badge>
            {entry.errors.length > 0 && (
              <Badge tone="crimson">
                {pick(
                  `${entry.errors.length} 个错误`,
                  `${entry.errors.length} error${entry.errors.length === 1 ? '' : 's'}`,
                )}
              </Badge>
            )}
            {entry.warnings.length > 0 && (
              <Badge tone="amber">
                {pick(
                  `${entry.warnings.length} 条警告`,
                  `${entry.warnings.length} warning${entry.warnings.length === 1 ? '' : 's'}`,
                )}
              </Badge>
            )}
            {entry.passed && entry.errors.length === 0 && entry.warnings.length === 0 && (
              <Badge tone="sage">{pick('通过', 'valid')}</Badge>
            )}
          </button>

          <Button
            size="xs"
            variant="ghost"
            onClick={() => handleOpenNote(entry.noteIdentifier)}
          >
            {t('common.openNote')}
            <ExternalLink className="w-3 h-3" />
          </Button>
        </div>

        {isExpanded && (
          <div className="border-t border-[var(--hairline)] bg-[var(--parchment-canvas)] px-3.5 py-2.5 space-y-2.5 text-[12px]">
            {entry.errors.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--crimson)]">
                  {pick('错误', 'Errors')}
                </div>
                <ul className="m-0 pl-4 space-y-0.5 text-[var(--crimson)]">
                  {entry.errors.map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {entry.warnings.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--amber)]">
                  {pick('警告', 'Warnings')}
                </div>
                <ul className="m-0 pl-4 space-y-0.5 text-[var(--amber)]">
                  {entry.warnings.map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {entry.fieldResults.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-tertiary)]">
                  {pick('字段检查', 'Field Checks')}
                </div>
                <div className="rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[11.5px]">
                    <thead>
                      <tr className="border-b border-[var(--hairline)] text-[var(--ink-tertiary)]">
                        <th className="py-1 px-2.5 font-medium">{pick('字段', 'Field')}</th>
                        <th className="py-1 px-2.5 font-medium">{pick('类型', 'Type')}</th>
                        <th className="py-1 px-2.5 font-medium">{pick('状态', 'Status')}</th>
                        <th className="py-1 px-2.5 font-medium">{pick('详情', 'Details')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--hairline)]">
                      {entry.fieldResults.map((fr, idx) => {
                        const statusLower = fr.status.toLowerCase();
                        const statusTone =
                          statusLower === 'valid' || statusLower === 'ok' || statusLower === 'passed'
                            ? 'sage'
                            : statusLower.includes('warn') || statusLower === 'optional_missing'
                              ? 'amber'
                              : statusLower === 'missing' || statusLower === 'invalid' || statusLower === 'error'
                                ? 'crimson'
                                : 'neutral';
                        return (
                          <tr key={`${fr.fieldName}-${idx}`}>
                            <td className="py-1.5 px-2.5 font-mono-code text-[var(--ink-primary)]">
                              {fr.fieldName}
                              {fr.required && (
                                <span className="text-[var(--vermilion)] ml-0.5">*</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-[var(--ink-secondary)]">
                              {fr.fieldType}
                            </td>
                            <td className="py-1.5 px-2.5">
                              <Badge tone={statusTone}>{fr.status}</Badge>
                            </td>
                            <td className="py-1.5 px-2.5 text-[var(--ink-secondary)]">
                              {fr.message ||
                                (fr.values.length > 0
                                  ? fr.values.map((v) => String(v)).join(', ')
                                  : '—')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(unmatchedObsEntries.length > 0 || entry.unmatchedRelations.length > 0) && (
              <div className="flex flex-wrap gap-3 pt-1 text-[11.5px] text-[var(--ink-tertiary)]">
                {unmatchedObsEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-medium">
                      {pick('未匹配的 Observations：', 'Unmatched observations:')}
                    </span>
                    {unmatchedObsEntries.map(([cat, count]) => (
                      <Badge key={cat} tone="neutral">
                        [{cat}] ×{count}
                      </Badge>
                    ))}
                  </div>
                )}
                {entry.unmatchedRelations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-medium">
                      {pick('未匹配的 Relations：', 'Unmatched relations:')}
                    </span>
                    {entry.unmatchedRelations.map((rel) => (
                      <Badge key={rel} tone="cobalt">
                        {rel}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col md:flex-row h-full min-h-0 bg-[var(--parchment-canvas)]">
      {/* Left Master Column: Project Schemas */}
      <aside className="w-full md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-[var(--hairline)] bg-[var(--parchment-rail)] flex flex-col min-h-0 max-h-60 md:max-h-none">
        <div className="px-3.5 py-3 border-b border-[var(--hairline)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[var(--vermilion)] shrink-0" />
            <span className="text-[13px] font-semibold text-[var(--ink-primary)] truncate">
              {pick('Schema 列表', 'Schemas')}
            </span>
            <Badge tone="neutral">{schemas.length}</Badge>
          </div>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void schemasQuery.refetch()}
            disabled={schemasQuery.isFetching}
            title={pick('刷新项目 Schema', 'Refresh project schemas')}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${schemasQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {schemasQuery.isLoading ? (
            <div className="py-8 flex justify-center">
              <Spinner label={pick('正在加载 Schema…', 'Loading schemas...')} />
            </div>
          ) : schemasQuery.isError ? (
            <div className="p-2.5 rounded-[6px] bg-[var(--crimson-soft)] text-[var(--crimson)] text-[12px]">
              {schemasQuery.error instanceof Error
                ? schemasQuery.error.message
                : String(schemasQuery.error)}
            </div>
          ) : schemas.length === 0 ? (
            <EmptyState
              icon={<FileCode2 className="w-7 h-7" />}
              title={pick('暂无 Schema', 'No schemas yet')}
              description={pick(
                '可在 schemas/ 目录下定义 Picoschema 笔记，或从现有笔记自动推断。',
                'Define Picoschema notes under schemas/ or infer one from existing notes.',
              )}
              action={
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setActiveTab('infer')}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {pick('推断 Schema', 'Infer Schema')}
                </Button>
              }
            />
          ) : (
            schemas.map((schema) => {
              const selected = selectedSchema?.entity === schema.entity;
              return (
                <div
                  key={`${schema.permalink}:${schema.entity}`}
                  onClick={() => {
                    setSelectedEntity(schema.entity);
                    setDriftNoteType(schema.entity);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedEntity(schema.entity);
                      setDriftNoteType(schema.entity);
                    }
                  }}
                  className={`group rounded-[6px] px-2.5 py-2 border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--parchment-elevated)] border-[var(--vermilion)]/40 shadow-2xs'
                      : 'bg-transparent border-transparent hover:bg-[var(--parchment-hover)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-[13px] font-semibold truncate ${
                          selected
                            ? 'text-[var(--vermilion)]'
                            : 'text-[var(--ink-primary)]'
                        }`}
                      >
                        {schema.entity}
                      </div>
                      <div className="text-[11px] font-mono-code text-[var(--ink-tertiary)] truncate">
                        {schema.filePath}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenNote(
                          schema.filePath || schema.permalink,
                          schema.title,
                          schema.filePath,
                        );
                      }}
                      title={pick('打开 Schema Markdown 笔记', 'Open schema markdown note')}
                      aria-label={pick(
                        `打开 ${schema.entity} Schema 笔记`,
                        `Open ${schema.entity} schema note`,
                      )}
                      className="p-1 rounded-[4px] text-[var(--ink-muted)] hover:text-[var(--vermilion)] hover:bg-[var(--parchment-hover)] cursor-pointer shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {schema.version && (
                      <Badge tone="neutral">v{schema.version}</Badge>
                    )}
                    <Badge
                      tone={schema.validationMode === 'strict' ? 'crimson' : 'amber'}
                    >
                      {schema.validationMode}
                    </Badge>
                    <span className="text-[11px] text-[var(--ink-tertiary)] tabular-nums ml-auto">
                      {pick(
                        `${schema.fields.length} 个字段`,
                        `${schema.fields.length} field${schema.fields.length === 1 ? '' : 's'}`,
                      )}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Detail Workspace */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {/* Workspace Tabs */}
        <div className="shrink-0 px-5 pt-2.5 border-b border-[var(--hairline)] bg-[var(--parchment-canvas)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                {
                  id: 'definitions',
                  label: pick('定义与校验', 'Definitions & Validate'),
                  icon: ShieldCheck,
                },
                { id: 'infer', label: pick('推断 Schema', 'Infer Schema'), icon: Sparkles },
                { id: 'drift', label: pick('漂移检测', 'Drift Check'), icon: GitCompareArrows },
              ] as Array<{
                id: SchemaWorkspaceTab;
                label: string;
                icon: React.ComponentType<{ className?: string }>;
              }>
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--vermilion)] text-[var(--vermilion)]'
                      : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="pb-2 text-[11.5px] text-[var(--ink-tertiary)]">
            {pick('项目：', 'Project: ')}
            <span className="font-medium text-[var(--ink-primary)]">{project}</span>
          </div>
        </div>

        {/* Tab Bodies */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {activeTab === 'definitions' && (
            <div className="space-y-5 max-w-5xl">
              {/* Selected Schema Definition Table */}
              {selectedSchema ? (
                <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="m-0 text-[14.5px] font-semibold text-[var(--ink-primary)]">
                          {selectedSchema.entity}
                        </h3>
                        {selectedSchema.version && (
                          <Badge tone="neutral">v{selectedSchema.version}</Badge>
                        )}
                        <Badge
                          tone={
                            selectedSchema.validationMode === 'strict'
                              ? 'crimson'
                              : 'amber'
                          }
                        >
                          {pick(
                            `模式：${selectedSchema.validationMode}`,
                            `mode: ${selectedSchema.validationMode}`,
                          )}
                        </Badge>
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-tertiary)] mt-0.5 flex flex-wrap items-center gap-2">
                        <span className="font-mono-code">{selectedSchema.filePath}</span>
                        {selectedSchema.updatedAt && (
                          <span>
                            {pick(
                              `· 更新于 ${formatRelativeTime(selectedSchema.updatedAt)}`,
                              `· updated ${formatRelativeTime(selectedSchema.updatedAt)}`,
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        handleOpenNote(
                          selectedSchema.filePath || selectedSchema.permalink,
                          selectedSchema.title,
                          selectedSchema.filePath,
                        )
                      }
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {pick('打开 Schema 笔记', 'Open Schema Note')}
                    </Button>
                  </div>

                  {selectedSchema.fields.length === 0 ? (
                    <div className="px-4 py-6 text-center text-[12.5px] text-[var(--ink-tertiary)]">
                      {pick(
                        '未从该 Schema 笔记的 Frontmatter 中解析到 Picoschema 字段。',
                        "No Picoschema fields parsed from this schema note's frontmatter.",
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-[12.5px]">
                        <thead>
                          <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wide text-[var(--ink-tertiary)]">
                            <th className="py-2 px-3.5 font-semibold">{pick('字段', 'Field')}</th>
                            <th className="py-2 px-3.5 font-semibold">{pick('必填性', 'Requirement')}</th>
                            <th className="py-2 px-3.5 font-semibold">{pick('类型与修饰符', 'Type & Modifiers')}</th>
                            <th className="py-2 px-3.5 font-semibold">{pick('枚举值', 'Enum Values')}</th>
                            <th className="py-2 px-3.5 font-semibold">{pick('说明', 'Description')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--hairline)]">
                          {selectedSchema.fields.map((field) => (
                            <tr key={field.name}>
                              <td className="py-2 px-3.5 font-mono-code font-medium text-[var(--ink-primary)] whitespace-nowrap">
                                {field.name}
                              </td>
                              <td className="py-2 px-3.5 whitespace-nowrap">
                                {field.required ? (
                                  <Badge tone="accent">{pick('必填', 'required')}</Badge>
                                ) : (
                                  <Badge tone="neutral">{pick('可选', 'optional')}</Badge>
                                )}
                              </td>
                              <td className="py-2 px-3.5">
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge tone={field.isRelation ? 'cobalt' : 'neutral'}>
                                    {field.type}
                                  </Badge>
                                  {field.isRelation && (
                                    <Badge tone="cobalt">{pick('Relation', 'relation')}</Badge>
                                  )}
                                  {field.isEnum && (
                                    <Badge tone="amber">{pick('枚举', 'enum')}</Badge>
                                  )}
                                  {field.isArray && (
                                    <Badge tone="sage">{pick('数组', 'array')}</Badge>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3.5">
                                {field.enumValues.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {field.enumValues.map((val) => (
                                      <Badge key={val} tone="neutral">
                                        {val}
                                      </Badge>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[var(--ink-muted)]">—</span>
                                )}
                              </td>
                              <td className="py-2 px-3.5 text-[var(--ink-secondary)]">
                                {field.description || (
                                  <span className="text-[var(--ink-muted)]">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ) : (
                <div className="rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-rail)] px-4 py-3 text-[12.5px] text-[var(--ink-secondary)] flex items-center justify-between gap-3">
                  <span>
                    {pick(
                      '在左侧选择一个 Schema 查看其字段定义，或在下方执行全项目 / 单篇笔记校验。',
                      'Select a schema on the left to inspect its field definitions, or run project-wide / single-note validation below.',
                    )}
                  </span>
                  {schemas.length === 0 && (
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => setActiveTab('infer')}
                    >
                      {pick('推断 Schema', 'Infer Schema')}
                    </Button>
                  )}
                </div>
              )}

              {/* Validation Controls */}
              <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="m-0 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      {pick('按 Schema 校验', 'Validate Against Schemas')}
                    </h4>
                    <p className="m-0 text-[12px] text-[var(--ink-tertiary)] mt-0.5">
                      {pick(
                        '对选定实体类型、整个项目或单篇笔记执行只读 Schema 校验。',
                        'Run read-only validation against a selected entity type, the entire project, or an individual note.',
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!selectedSchema || validateMutation.isPending}
                      onClick={() => {
                        if (!selectedSchema) return;
                        validateMutation.mutate({
                          noteType: selectedSchema.entity,
                          scope: { kind: 'type', value: selectedSchema.entity },
                        });
                      }}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {pick('校验类型', 'Validate Type')}
                      {selectedSchema ? ` (${selectedSchema.entity})` : ''}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={validateMutation.isPending}
                      onClick={() =>
                        validateMutation.mutate({
                          scope: { kind: 'all' },
                        })
                      }
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {pick('校验全部项目 Schema', 'Validate All Project Schemas')}
                    </Button>
                  </div>
                </div>

                {/* Single-Note Validator */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = singleNoteInput.trim();
                    if (!clean) return;
                    validateMutation.mutate({
                      identifier: clean,
                      scope: { kind: 'note', value: clean },
                    });
                  }}
                  className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--hairline)]"
                >
                  <Input
                    value={singleNoteInput}
                    onChange={(e) => setSingleNoteInput(e.target.value)}
                    placeholder={pick(
                      '按标题、Permalink 或路径校验单篇笔记（例如 specs/auth.md）',
                      'Validate a single note by title, permalink, or path (e.g. specs/auth.md)',
                    )}
                    className="flex-1 min-w-[240px]"
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    size="md"
                    disabled={!singleNoteInput.trim() || validateMutation.isPending}
                  >
                    {pick('校验笔记', 'Validate Note')}
                  </Button>
                </form>

                {validateMutation.isPending && (
                  <div className="pt-2">
                    <Spinner label={pick('正在执行 Schema 校验…', 'Running schema validation...')} />
                  </div>
                )}

                {validationReport && !validateMutation.isPending && (
                  <div className="pt-3 border-t border-[var(--hairline)] space-y-3">
                    {!validationReport.hasSchemas ? (
                      <div className="rounded-[6px] border border-[var(--amber)]/30 bg-[var(--amber-soft)] px-4 py-3 text-[12.5px] text-[var(--amber)] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <Info className="w-4 h-4 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold">
                              {pick(
                                '当前校验范围未配置 Schema',
                                'No schemas configured for this validation scope',
                              )}
                            </div>
                            <div className="opacity-90 mt-0.5">
                              {pick(
                                '请先创建 Schema 笔记，或使用“推断 Schema”从现有笔记生成初始 Picoschema。',
                                'Create a schema note or use Infer Schema to generate a starting Picoschema from existing notes.',
                              )}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => setActiveTab('infer')}
                        >
                          {pick('前往推断 Schema', 'Go to Infer Schema')}
                        </Button>
                      </div>
                    ) : (
                      <>
                        {/* Summary Counters */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[12px] font-medium text-[var(--ink-secondary)]">
                            {pick('校验结果 · ', 'Result for ')}
                            <span className="text-[var(--ink-primary)]">{validationScopeText}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="neutral">
                              {pick(
                                `总计：${validationReport.totalNotes}`,
                                `Total: ${validationReport.totalNotes}`,
                              )}
                            </Badge>
                            <Badge tone="sage">
                              {pick(
                                `通过：${validationReport.validCount}`,
                                `Valid: ${validationReport.validCount}`,
                              )}
                            </Badge>
                            <Badge tone="amber">
                              {pick(
                                `警告：${validationReport.warningCount}`,
                                `Warnings: ${validationReport.warningCount}`,
                              )}
                            </Badge>
                            <Badge tone="crimson">
                              {pick(
                                `错误：${validationReport.errorCount}`,
                                `Errors: ${validationReport.errorCount}`,
                              )}
                            </Badge>
                          </div>
                        </div>

                        {/* Per-Type Summary Pills */}
                        {validationReport.typeSummaries.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {validationReport.typeSummaries.map((ts) => (
                              <div
                                key={ts.noteType}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border border-[var(--hairline)] bg-[var(--parchment-rail)] text-[11.5px] tabular-nums"
                              >
                                <span className="font-semibold text-[var(--ink-primary)]">
                                  {ts.noteType}
                                </span>
                                <span className="text-[var(--sage)]">
                                  {pick(`${ts.validCount} 通过`, `${ts.validCount} ok`)}
                                </span>
                                {ts.warningCount > 0 && (
                                  <span className="text-[var(--amber)]">
                                    {pick(`${ts.warningCount} 警告`, `${ts.warningCount} warn`)}
                                  </span>
                                )}
                                {ts.errorCount > 0 && (
                                  <span className="text-[var(--crimson)]">
                                    {pick(`${ts.errorCount} 错误`, `${ts.errorCount} err`)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Per-Note Collapsible Issues */}
                        {validationReport.results.length === 0 ? (
                          <div className="text-[12.5px] text-[var(--ink-tertiary)] py-2">
                            {pick(
                              '当前校验范围内未匹配到笔记。',
                              'No notes were matched for this validation scope.',
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {validationReport.results.map(renderValidationEntry)}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === 'infer' && (
            <div className="space-y-4 max-w-5xl">
              <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] p-4 space-y-3.5">
                <div>
                  <h3 className="m-0 text-[14px] font-semibold text-[var(--ink-primary)]">
                    {pick('从现有笔记推断 Picoschema', 'Infer Picoschema from Existing Notes')}
                  </h3>
                  <p className="m-0 text-[12px] text-[var(--ink-tertiary)] mt-0.5">
                    {pick(
                      '扫描指定类型笔记中的 Frontmatter、Observation 分类与 Relation 模式，不会修改任何现有笔记。',
                      'Inspects frontmatter, observation categories, and relation patterns across notes of a given type without modifying any existing notes.',
                    )}
                  </p>
                </div>

                {availableNoteTypes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)] mr-1">
                      {pick('已有类型', 'Known Types')}
                    </span>
                    {availableNoteTypes.map(([nt, count]) => (
                      <button
                        key={nt}
                        type="button"
                        onClick={() => setInferNoteType(nt)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer transition-colors ${
                          inferNoteType === nt
                            ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                            : 'bg-[var(--parchment-rail)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                        }`}
                      >
                        <span>{nt}</span>
                        <span className="text-[10.5px] opacity-70 tabular-nums">
                          {count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = inferNoteType.trim();
                    if (!clean) return;
                    inferMutation.mutate({
                      noteType: clean,
                      threshold: inferThreshold,
                    });
                  }}
                  className="flex flex-wrap items-end gap-4"
                >
                  <div className="space-y-1 flex-1 min-w-[200px] max-w-xs">
                    <label className="block text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      {pick('笔记类型', 'Note Type')}
                    </label>
                    <Input
                      value={inferNoteType}
                      onChange={(e) => setInferNoteType(e.target.value)}
                      placeholder={pick('例如 person、decision、meeting', 'e.g. person, decision, meeting')}
                    />
                  </div>

                  <div className="space-y-1 min-w-[220px]">
                    <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)]">
                      <span>{pick('纳入阈值', 'Inclusion Threshold')}</span>
                      <span className="tabular-nums text-[var(--ink-primary)]">
                        {Math.round(inferThreshold * 100)}% ({inferThreshold.toFixed(2)})
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1.0}
                      step={0.05}
                      value={inferThreshold}
                      onChange={(e) => setInferThreshold(Number(e.target.value))}
                      className="w-full accent-[var(--vermilion)] cursor-pointer h-8"
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={!inferNoteType.trim() || inferMutation.isPending}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {pick('推断 Schema', 'Infer Schema')}
                  </Button>
                </form>

                {inferMutation.isPending && (
                  <Spinner label={pick('正在分析笔记字段频次…', 'Analyzing note frequencies...')} />
                )}
              </section>

              {inferReport && generatedInferPreview && (
                <>
                  {/* Summary & Save Action */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-rail)] px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                      <span className="font-semibold text-[var(--ink-primary)]">
                        {inferReport.noteType}
                      </span>
                      <Badge tone="neutral">
                        {pick(
                          `已分析 ${inferReport.notesAnalyzed} 篇笔记`,
                          `${inferReport.notesAnalyzed} note${inferReport.notesAnalyzed === 1 ? '' : 's'} analyzed`,
                        )}
                      </Badge>
                      <Badge tone="accent">
                        {pick(
                          `${inferReport.suggestedRequired.length} 项必填`,
                          `${inferReport.suggestedRequired.length} required`,
                        )}
                      </Badge>
                      <Badge tone="sage">
                        {pick(
                          `${inferReport.suggestedOptional.length} 项可选`,
                          `${inferReport.suggestedOptional.length} optional`,
                        )}
                      </Badge>
                      {inferReport.excluded.length > 0 && (
                        <Badge tone="neutral">
                          {pick(
                            `${inferReport.excluded.length} 项已排除`,
                            `${inferReport.excluded.length} excluded`,
                          )}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isReadOnly && (
                        <span className="text-[11.5px] text-[var(--ink-tertiary)]">
                          {pick('只读连接', 'Read-only connection')}
                        </span>
                      )}
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isReadOnly}
                        onClick={handleOpenSaveModal}
                        title={
                          isReadOnly
                            ? pick(
                                '只读连接不允许保存 Schema 笔记',
                                'Saving schema notes is disabled on read-only connections',
                              )
                            : pick(
                                '预览并保存生成的 Schema 笔记',
                                'Review and save generated schema note',
                              )
                        }
                      >
                        <Save className="w-3.5 h-3.5" />
                        {pick('保存为 Schema 笔记…', 'Save as Schema Note...')}
                      </Button>
                    </div>
                  </div>

                  {/* Field Frequency Table */}
                  <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] text-[12.5px] font-semibold text-[var(--ink-primary)]">
                      {pick('字段出现频次', 'Field Frequencies')}
                    </div>
                    {inferReport.fieldFrequencies.length === 0 ? (
                      <div className="px-4 py-6 text-center text-[12.5px] text-[var(--ink-tertiary)]">
                        {pick(
                          `在类型为“${inferReport.noteType}”的笔记中未发现字段。`,
                          `No fields observed across notes of type “${inferReport.noteType}”.`,
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-[12.5px]">
                          <thead>
                            <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wide text-[var(--ink-tertiary)]">
                              <th className="py-2 px-3.5 font-semibold">{pick('字段', 'Field')}</th>
                              <th className="py-2 px-3.5 font-semibold">{pick('来源', 'Source')}</th>
                              <th className="py-2 px-3.5 font-semibold">{pick('出现次数', 'Count')}</th>
                              <th className="py-2 px-3.5 font-semibold w-44">{pick('覆盖率', 'Coverage')}</th>
                              <th className="py-2 px-3.5 font-semibold">{pick('示例值', 'Sample Values')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--hairline)]">
                            {inferReport.fieldFrequencies.map((field) => {
                              const pct = normalizePercent(field.percentage);
                              return (
                                <tr key={`${field.source}:${field.name}`}>
                                  <td className="py-2 px-3.5 font-mono-code font-medium text-[var(--ink-primary)] whitespace-nowrap">
                                    <div className="flex items-center gap-1.5">
                                      <span>{field.name}</span>
                                      {field.isArray && (
                                        <Badge tone="sage">{pick('数组', 'array')}</Badge>
                                      )}
                                      {field.targetType && (
                                        <Badge tone="cobalt">{field.targetType}</Badge>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 px-3.5">
                                    <Badge tone={sourceTone(field.source)}>
                                      {field.source}
                                    </Badge>
                                  </td>
                                  <td className="py-2 px-3.5 tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                                    {field.count} / {field.total}
                                  </td>
                                  <td className="py-2 px-3.5">
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 h-1.5 rounded-full bg-[var(--parchment-inset)] overflow-hidden">
                                        <div
                                          className="h-full rounded-full bg-[var(--vermilion)]"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      <span className="text-[11.5px] tabular-nums text-[var(--ink-tertiary)] w-9 text-right">
                                        {pct}%
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-3.5">
                                    {field.sampleValues.length > 0 ? (
                                      <div className="flex flex-wrap gap-1">
                                        {field.sampleValues.slice(0, 4).map((val, idx) => (
                                          <span
                                            key={`${val}-${idx}`}
                                            className="px-1.5 py-0.5 rounded-[4px] bg-[var(--parchment-inset)] text-[11px] text-[var(--ink-secondary)] max-w-[180px] truncate"
                                            title={val}
                                          >
                                            {val}
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <span className="text-[var(--ink-muted)]">—</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* Generated Picoschema YAML Preview */}
                  <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {pick('生成的 Picoschema YAML 预览', 'Generated Picoschema YAML Preview')}
                      </span>
                      <span className="text-[11.5px] font-mono-code text-[var(--ink-tertiary)]">
                        {generatedInferPreview.defaultPath}
                      </span>
                    </div>
                    <pre className="m-0 p-4 overflow-x-auto text-[12px] leading-relaxed font-mono-code bg-[var(--parchment-inset)] text-[var(--ink-primary)]">
                      {generatedInferPreview.fullMarkdown}
                    </pre>
                  </section>
                </>
              )}
            </div>
          )}

          {activeTab === 'drift' && (
            <div className="space-y-4 max-w-5xl">
              <section className="rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] p-4 space-y-3">
                <div>
                  <h3 className="m-0 text-[14px] font-semibold text-[var(--ink-primary)]">
                    {pick('Schema 漂移分析', 'Schema Drift Analysis')}
                  </h3>
                  <p className="m-0 text-[12px] text-[var(--ink-tertiary)] mt-0.5">
                    {pick(
                      '将已声明的 Schema 笔记与项目中的实际笔记进行比对，识别新增字段、废弃字段及单值/数组基数变化。',
                      'Compares your declared schema note against real notes in the project to surface newly emerging fields, dropped fields, and cardinality shifts.',
                    )}
                  </p>
                </div>

                {driftCandidateTypes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-tertiary)] mr-1">
                      {pick('类型', 'Types')}
                    </span>
                    {driftCandidateTypes.map((nt) => (
                      <button
                        key={nt}
                        type="button"
                        onClick={() => setDriftNoteType(nt)}
                        className={`px-2 py-0.5 rounded-[4px] border text-[12px] cursor-pointer transition-colors ${
                          driftNoteType === nt
                            ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/35 text-[var(--vermilion)] font-medium'
                            : 'bg-[var(--parchment-rail)] border-[var(--hairline)] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]'
                        }`}
                      >
                        {nt}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = driftNoteType.trim();
                    if (!clean) return;
                    diffMutation.mutate(clean);
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <Input
                    value={driftNoteType}
                    onChange={(e) => setDriftNoteType(e.target.value)}
                    placeholder={pick(
                      '输入笔记类型（例如 person、project、decision）',
                      'Enter note type (e.g. person, project, decision)',
                    )}
                    className="flex-1 min-w-[220px] max-w-sm"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={!driftNoteType.trim() || diffMutation.isPending}
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" />
                    {pick('检测漂移', 'Check Drift')}
                  </Button>
                </form>

                {diffMutation.isPending && (
                  <Spinner
                    label={pick(
                      '正在比对 Schema 与项目笔记…',
                      'Comparing schema against project notes...',
                    )}
                  />
                )}
              </section>

              {driftReport && !diffMutation.isPending && (
                !driftReport.schemaFound ? (
                  <div className="rounded-[7px] border border-[var(--amber)]/30 bg-[var(--amber-soft)] px-4 py-3.5 text-[12.5px] text-[var(--amber)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          {pick(
                            `未找到“${driftReport.noteType}”对应的 Schema`,
                            `No schema found for “${driftReport.noteType}”`,
                          )}
                        </div>
                        <div className="opacity-90 mt-0.5">
                          {pick(
                            '请先创建 Schema 笔记，或从该类型的现有笔记推断一份。',
                            'Create a schema note first or infer one from existing notes of this type.',
                          )}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setInferNoteType(driftReport.noteType);
                        setActiveTab('infer');
                      }}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {pick(
                        `推断“${driftReport.noteType}”Schema`,
                        `Infer “${driftReport.noteType}” Schema`,
                      )}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-rail)] px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                        <span className="font-semibold text-[var(--ink-primary)]">
                          {driftReport.noteType}
                        </span>
                        <Badge tone="neutral">
                          {pick(
                            `已比对 ${driftReport.notesCompared} 篇笔记`,
                            `${driftReport.notesCompared} note${driftReport.notesCompared === 1 ? '' : 's'} compared`,
                          )}
                        </Badge>
                        {driftReport.newFields.length === 0 &&
                        driftReport.droppedFields.length === 0 &&
                        driftReport.cardinalityChanges.length === 0 ? (
                          <Badge tone="sage">{pick('未检测到漂移', 'No drift detected')}</Badge>
                        ) : (
                          <Badge tone="amber">{pick('检测到漂移', 'Drift detected')}</Badge>
                        )}
                      </div>

                      {matchingDriftSchema && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            handleOpenNote(
                              matchingDriftSchema.filePath || matchingDriftSchema.permalink,
                              matchingDriftSchema.title,
                              matchingDriftSchema.filePath,
                            )
                          }
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {pick('打开 Schema 笔记手动编辑', 'Open Schema Note to Edit Manually')}
                        </Button>
                      )}
                    </div>

                    {renderDriftFieldTable(
                      pick('笔记中发现的新增字段', 'New Fields Found in Notes'),
                      pick(
                        '现有笔记中未发现未声明字段。',
                        'No undeclared fields found in existing notes.',
                      ),
                      driftReport.newFields,
                      'sage',
                    )}

                    {renderDriftFieldTable(
                      pick('已不再使用的废弃字段', 'Dropped Fields No Longer Used'),
                      pick(
                        '所有已声明的 Schema 字段均在使用中。',
                        'All declared schema fields are currently in use.',
                      ),
                      driftReport.droppedFields,
                      'amber',
                    )}

                    <div className="rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] overflow-hidden">
                      <div className="px-3.5 py-2.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] flex items-center justify-between">
                        <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                          {pick('基数变化（单值 / 数组）', 'Cardinality Changes')}
                        </span>
                        <Badge
                          tone={
                            driftReport.cardinalityChanges.length > 0
                              ? 'cobalt'
                              : 'neutral'
                          }
                        >
                          {driftReport.cardinalityChanges.length}
                        </Badge>
                      </div>
                      {driftReport.cardinalityChanges.length === 0 ? (
                        <div className="px-3.5 py-3 text-[12px] text-[var(--ink-tertiary)]">
                          {pick(
                            '未检测到单值与数组之间的基数不一致。',
                            'No single-vs-array cardinality mismatches detected.',
                          )}
                        </div>
                      ) : (
                        <ul className="m-0 px-5 py-3 space-y-1 text-[12.5px] text-[var(--ink-primary)]">
                          {driftReport.cardinalityChanges.map((change, idx) => (
                            <li key={idx}>{change}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="flex items-start gap-2 text-[12px] text-[var(--ink-tertiary)] px-1">
                      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        {pick(
                          '漂移检测严格为只读操作。请核对上方新增、废弃或变更字段，如需调整请手动打开 Schema 笔记更新 Picoschema 定义。',
                          'Drift checks are strictly read-only. Review any new, dropped, or changed fields above and open the schema note if you want to update your Picoschema definition manually.',
                        )}
                      </span>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Modal for Saving Inferred Schema Note */}
      <Modal
        open={saveModalOpen}
        onClose={() => {
          if (!saveSchemaMutation.isPending) setSaveModalOpen(false);
        }}
        title={pick('保存推断的 Schema 笔记', 'Save Inferred Schema Note')}
        subtitle={pick(
          '写入前请确认目标路径与 Markdown YAML 内容。',
          'Review the target path and Markdown YAML before writing.',
        )}
        widthClass="max-w-2xl"
      >
        <div className="space-y-3.5">
          <div className="flex items-start gap-2 rounded-[6px] border border-[var(--cobalt)]/25 bg-[var(--cobalt-soft)] px-3 py-2 text-[12px] text-[var(--cobalt)]">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {pick(
                '此操作仅写入下方 Schema 定义笔记，绝不会自动改写任何现有知识笔记。',
                'This only writes the schema definition note below. Existing knowledge notes are never rewritten automatically.',
              )}
            </span>
          </div>

          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
              {pick('目标 Schema 文件路径', 'Target Schema File Path')}
            </label>
            <Input
              value={draftPath}
              onChange={(e) => setDraftPath(e.target.value)}
              placeholder="schemas/Entity.md"
              className="font-mono-code"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
              {pick(
                'Schema 笔记 Markdown 与 Picoschema YAML',
                'Schema Note Markdown & Picoschema YAML',
              )}
            </label>
            <TextArea
              value={draftMarkdown}
              onChange={(e) => setDraftMarkdown(e.target.value)}
              rows={14}
              className="font-mono-code text-[12px] leading-relaxed"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ink-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowOverwrite}
              onChange={(e) => setAllowOverwrite(e.target.checked)}
              className="accent-[var(--vermilion)] w-3.5 h-3.5"
            />
            <span>
              {pick(
                '若该路径已存在 Schema 笔记则覆盖写入',
                'Overwrite if a schema note already exists at this path',
              )}
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--hairline)]">
            <Button
              variant="ghost"
              size="md"
              disabled={saveSchemaMutation.isPending}
              onClick={() => setSaveModalOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={
                isReadOnly ||
                !draftPath.trim() ||
                !draftMarkdown.trim() ||
                saveSchemaMutation.isPending
              }
              onClick={() =>
                saveSchemaMutation.mutate({
                  path: draftPath.trim(),
                  content: draftMarkdown,
                  overwrite: allowOverwrite,
                })
              }
            >
              <Save className="w-3.5 h-3.5" />
              {saveSchemaMutation.isPending
                ? t('common.saving')
                : pick('确认并保存 Schema 笔记', 'Confirm & Save Schema Note')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
