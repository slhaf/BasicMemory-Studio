import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Code2,
  Columns2,
  Copy,
  FileWarning,
  FolderInput,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  buildMemoryUrl,
  extractHeadings,
  parseFrontmatterObject,
  parseObservations,
  parseRelationsAndLinks,
  type NoteDocument,
} from '@bms/shared';
import {
  ApiClientError,
  api,
  type AttachmentNoteSummary,
  type NoteFetchResponse,
} from '../../api/client';
import { useWorkbenchStore, type EditorMode } from '../../store/workbench';
import { useI18n } from '../../i18n';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Modal,
  Spinner,
  formatRelativeTime,
} from '../ui/Primitives';
import { AttachmentPreview, MarkdownPreview } from './MarkdownPreview';
import { CodeMirrorEditor } from './CodeMirrorEditor';
import { FrontmatterBar } from './FrontmatterBar';
import { StructuredBmBar } from './StructuredBmBar';
import { ConflictModal } from './ConflictModal';

export interface NoteWorkspaceProps {
  connectionId: string;
  project: string;
  tabId: string;
  identifier: string;
  isReadOnly?: boolean;
  onNoteLoaded?: (note: NoteDocument | null) => void;
}

function isAttachmentNote(res: NoteFetchResponse): res is AttachmentNoteSummary {
  return res.kind === 'image' || res.kind === 'binary';
}

export function NoteWorkspace({
  connectionId,
  project,
  tabId,
  identifier,
  isReadOnly = false,
  onNoteLoaded,
}: NoteWorkspaceProps) {
  const { t, pick } = useI18n();
  const queryClient = useQueryClient();
  const theme = useWorkbenchStore((s) => s.theme);
  const editorMode = useWorkbenchStore((s) => s.editorMode);
  const setEditorMode = useWorkbenchStore((s) => s.setEditorMode);
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const updateTabMeta = useWorkbenchStore((s) => s.updateTabMeta);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const pushToast = useWorkbenchStore((s) => s.pushToast);
  const savedDraft = useWorkbenchStore((s) => s.unsavedDrafts[tabId]);
  const setStoreDraft = useWorkbenchStore((s) => s.setDraft);
  const clearStoreDraft = useWorkbenchStore((s) => s.clearDraft);

  const [draft, setDraftState] = useState(() => savedDraft ?? '');
  const setDraft = useCallback(
    (next: string) => {
      setDraftState(next);
      setStoreDraft(tabId, next);
    },
    [tabId, setStoreDraft],
  );
  const [baseContent, setBaseContent] = useState('');
  const [currentChecksum, setCurrentChecksum] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);
  const [conflictChecksum, setConflictChecksum] = useState<string | undefined>(
    undefined,
  );
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Move/Rename modal state
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDestination, setMoveDestination] = useState('');
  const [moving, setMoving] = useState(false);

  // Delete modal state
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadedKeyRef = useRef<string | null>(null);
  const onNoteLoadedRef = useRef(onNoteLoaded);
  onNoteLoadedRef.current = onNoteLoaded;

  const noteQueryKey = useMemo(
    () => ['note', connectionId, project, identifier] as const,
    [connectionId, project, identifier],
  );

  const noteQuery = useQuery({
    queryKey: noteQueryKey,
    queryFn: () => api.readNote(connectionId, project, identifier),
    staleTime: 15_000,
    retry: 1,
  });

  const remoteNote =
    noteQuery.data && !isAttachmentNote(noteQuery.data) ? noteQuery.data : null;
  const attachmentNote =
    noteQuery.data && isAttachmentNote(noteQuery.data) ? noteQuery.data : null;

  // Fetch optional metadata for updatedAt when missing on the NoteDocument
  const metaQuery = useQuery({
    queryKey: ['note-meta', connectionId, project, identifier] as const,
    queryFn: () => api.readNoteMetadata(connectionId, project, identifier),
    enabled: Boolean(remoteNote && !remoteNote.updatedAt),
    staleTime: 60_000,
    retry: false,
  });

  const effectiveUpdatedAt =
    remoteNote?.updatedAt ?? metaQuery.data?.updatedAt ?? null;

  const isDirty = remoteNote !== null && draft !== baseContent;

  // Sync fetched remote note into local draft state
  const instanceKey = `${tabId}::${identifier}`;
  useEffect(() => {
    if (!remoteNote) return;

    const isNewTarget = loadedKeyRef.current !== instanceKey;
    if (isNewTarget) {
      loadedKeyRef.current = instanceKey;
      const persistedDraft = useWorkbenchStore.getState().unsavedDrafts[tabId];
      setDraftState(
        persistedDraft !== undefined ? persistedDraft : remoteNote.content,
      );
      setBaseContent(remoteNote.content);
      setCurrentChecksum(remoteNote.checksum || null);
      setHasConflict(false);
      setConflictChecksum(undefined);
      setConflictModalOpen(false);
      return;
    }

    // Same note refreshed from server: update automatically if no unsaved edits
    if (draft === baseContent && remoteNote.content !== baseContent) {
      setDraftState(remoteNote.content);
      clearStoreDraft(tabId);
      setBaseContent(remoteNote.content);
      setCurrentChecksum(remoteNote.checksum || null);
      setHasConflict(false);
    } else if (draft === baseContent && remoteNote.checksum !== currentChecksum) {
      setCurrentChecksum(remoteNote.checksum || null);
    }
  }, [remoteNote, instanceKey, tabId, draft, baseContent, currentChecksum, clearStoreDraft]);

  // Reset loaded key if switched to an attachment
  useEffect(() => {
    if (!attachmentNote) return;
    loadedKeyRef.current = instanceKey;
    setDraft('');
    setBaseContent('');
    setCurrentChecksum(attachmentNote.checksum);
    setHasConflict(false);
    setConflictModalOpen(false);
  }, [attachmentNote, instanceKey]);

  // Build live NoteDocument reflecting current draft for inspector / callbacks
  const liveNoteDoc = useMemo<NoteDocument | null>(() => {
    if (!remoteNote) return null;
    if (draft === remoteNote.content) {
      return {
        ...remoteNote,
        checksum: currentChecksum ?? remoteNote.checksum,
        updatedAt: effectiveUpdatedAt,
      };
    }
    const frontmatter = parseFrontmatterObject(draft);
    const fmTitle =
      typeof frontmatter['title'] === 'string' && frontmatter['title'].trim()
        ? frontmatter['title'].trim()
        : remoteNote.title;
    return {
      ...remoteNote,
      title: fmTitle,
      content: draft,
      frontmatter,
      checksum: currentChecksum ?? remoteNote.checksum,
      updatedAt: effectiveUpdatedAt,
      observations: parseObservations(draft),
      relations: parseRelationsAndLinks(draft),
      headings: extractHeadings(draft),
    };
  }, [remoteNote, draft, currentChecksum, effectiveUpdatedAt]);

  // Notify parent when note is loaded or updated
  useEffect(() => {
    onNoteLoadedRef.current?.(liveNoteDoc);
  }, [liveNoteDoc]);

  // Sync tab metadata into Zustand store
  const activeTitle = liveNoteDoc?.title ??
    (attachmentNote
      ? attachmentNote.filePath.split('/').pop() ?? attachmentNote.filePath
      : undefined);
  const activeFilePath = liveNoteDoc?.filePath ?? attachmentNote?.filePath;

  useEffect(() => {
    if (!activeTitle && !activeFilePath) return;
    updateTabMeta(tabId, {
      ...(activeTitle ? { title: activeTitle } : {}),
      ...(activeFilePath ? { filePath: activeFilePath } : {}),
      dirty: isDirty,
      conflict: hasConflict,
    });
  }, [tabId, activeTitle, activeFilePath, isDirty, hasConflict, updateTabMeta]);

  const handleSave = useCallback(
    async (checksumOverride?: string) => {
      if (isReadOnly || !remoteNote || saving) return;

      const expected = checksumOverride || currentChecksum || undefined;
      setSaving(true);
      try {
        const res = await api.writeNote(connectionId, project, {
          identifier: remoteNote.filePath || remoteNote.permalink || identifier,
          content: draft,
          overwrite: true,
          expectedChecksum: expected,
        });

        const nextChecksum = res.checksum || currentChecksum;
        setBaseContent(draft);
        clearStoreDraft(tabId);
        setCurrentChecksum(nextChecksum);
        setHasConflict(false);
        setConflictChecksum(undefined);
        setConflictModalOpen(false);

        const nextFrontmatter = parseFrontmatterObject(draft);
        const updatedDoc: NoteDocument = {
          ...remoteNote,
          title:
            res.title ||
            (typeof nextFrontmatter['title'] === 'string'
              ? nextFrontmatter['title']
              : remoteNote.title),
          permalink: res.permalink || remoteNote.permalink,
          filePath: res.filePath || remoteNote.filePath,
          content: draft,
          frontmatter: nextFrontmatter,
          checksum: nextChecksum ?? remoteNote.checksum,
          updatedAt: new Date().toISOString(),
          observations: parseObservations(draft),
          relations: parseRelationsAndLinks(draft),
          headings: extractHeadings(draft),
        };
        queryClient.setQueryData(noteQueryKey, updatedDoc);
        void queryClient.invalidateQueries({
          queryKey: ['tree', connectionId, project],
        });
        void queryClient.invalidateQueries({
          queryKey: ['recent-activity', connectionId, project],
        });

        pushToast({
          kind: 'success',
          title: pick('笔记已保存', 'Note saved'),
          detail: updatedDoc.filePath,
        });
      } catch (err: unknown) {
        if (err instanceof ApiClientError && err.code === 'REVISION_CONFLICT') {
          setHasConflict(true);
          setConflictChecksum(err.currentChecksum);
          setConflictModalOpen(true);
          pushToast({
            kind: 'warning',
            title: pick('版本冲突', 'Revision conflict'),
            detail: pick(
              '该笔记已在服务端被修改，请查看差异并解决冲突。',
              'The note was modified on the server. Review the diff to resolve.',
            ),
          });
          return;
        }
        pushToast({
          kind: 'error',
          title: pick('保存笔记失败', 'Failed to save note'),
          detail:
            err instanceof Error ? err.message : pick('未知错误', 'Unknown error'),
        });
      } finally {
        setSaving(false);
      }
    },
    [
      isReadOnly,
      remoteNote,
      saving,
      currentChecksum,
      connectionId,
      project,
      identifier,
      draft,
      queryClient,
      noteQueryKey,
      pushToast,
      pick,
    ],
  );

  // Global Cmd/Ctrl+S fallback when focus is outside CodeMirror
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!isReadOnly && isDirty) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, isReadOnly, isDirty]);

  const handleRefresh = async () => {
    if (isDirty) {
      // Check latest remote without clobbering unsaved local draft
      try {
        const latest = await api.readNote(connectionId, project, identifier);
        if (!isAttachmentNote(latest)) {
          if (latest.checksum !== currentChecksum) {
            setHasConflict(true);
            setConflictChecksum(latest.checksum);
            setConflictModalOpen(true);
          } else {
            pushToast({
              kind: 'info',
              title: pick('服务端已是最新版本', 'Server is up to date'),
              detail: pick(
                '未检测到远端变更，你的本地修改完好保留。',
                'No remote changes detected; your local edits are intact.',
              ),
            });
          }
        }
      } catch (err: unknown) {
        pushToast({
          kind: 'error',
          title: pick('刷新失败', 'Refresh failed'),
          detail:
            err instanceof Error ? err.message : pick('未知错误', 'Unknown error'),
        });
      }
      return;
    }

    await noteQuery.refetch();
  };

  const handleReloadRemote = (remoteDoc: NoteDocument) => {
    setDraftState(remoteDoc.content);
    clearStoreDraft(tabId);
    setBaseContent(remoteDoc.content);
    setCurrentChecksum(remoteDoc.checksum || null);
    setHasConflict(false);
    setConflictChecksum(undefined);
    setConflictModalOpen(false);
    queryClient.setQueryData(noteQueryKey, remoteDoc);
    pushToast({
      kind: 'info',
      title: pick('已重新加载远端版本', 'Reloaded remote version'),
      detail: remoteDoc.filePath,
    });
  };

  const handleNavigateLink = useCallback(
    (target: string) => {
      const cleaned = target.replace(/^memory:\/\//, '').trim();
      if (!cleaned) return;
      openNoteTab({
        connectionId,
        project,
        identifier: cleaned,
      });
    },
    [connectionId, project, openNoteTab],
  );

  const handleCopyMemoryUrl = async () => {
    if (!liveNoteDoc) return;
    const url = buildMemoryUrl(liveNoteDoc.permalink || liveNoteDoc.filePath);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1600);
      pushToast({
        kind: 'info',
        title: pick('已复制 memory:// 链接', 'Copied memory URL'),
        detail: url,
      });
    } catch {
      // Clipboard unavailable
    }
  };

  const openMoveModal = () => {
    if (!remoteNote) return;
    setMoveDestination(remoteNote.filePath);
    setMoveOpen(true);
  };

  const handleMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteNote || isReadOnly || moving) return;
    const dest = moveDestination.trim().replace(/^\/+/, '');
    if (!dest || dest === remoteNote.filePath) {
      setMoveOpen(false);
      return;
    }

    setMoving(true);
    try {
      const res = await api.moveItem(connectionId, project, {
        identifier: remoteNote.permalink || remoteNote.filePath,
        destination: dest,
        expectedChecksum: currentChecksum || undefined,
      });

      const nextIdentifier = res.permalink || res.filePath || dest;
      updateTabMeta(tabId, {
        identifier: nextIdentifier,
        filePath: res.filePath || dest,
        ...(res.title ? { title: res.title } : {}),
      });
      setMoveOpen(false);

      void queryClient.invalidateQueries({
        queryKey: ['tree', connectionId, project],
      });
      void queryClient.invalidateQueries({
        queryKey: ['recent-activity', connectionId, project],
      });
      void queryClient.invalidateQueries({
        queryKey: ['note', connectionId, project],
      });
      pushToast({
        kind: 'success',
        title: pick('笔记已移动', 'Note moved'),
        detail: res.filePath || dest,
      });
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.code === 'REVISION_CONFLICT') {
        setMoveOpen(false);
        setHasConflict(true);
        setConflictChecksum(err.currentChecksum);
        pushToast({
          kind: 'warning',
          title: pick('冲突导致无法移动', 'Move blocked by conflict'),
          detail: pick(
            '该笔记已在服务端变更，请先刷新查看最新版本后再移动。',
            'The note changed on the server. Refresh to review the latest version before moving.',
          ),
        });
        return;
      }
      pushToast({
        kind: 'error',
        title: pick('移动失败', 'Move failed'),
        detail:
          err instanceof Error ? err.message : pick('未知错误', 'Unknown error'),
      });
    } finally {
      setMoving(false);
    }
  };

  const handleDelete = async () => {
    const targetIdentifier =
      remoteNote?.permalink ||
      remoteNote?.filePath ||
      attachmentNote?.filePath;
    if (!targetIdentifier || isReadOnly || deleting) return;

    setDeleting(true);
    try {
      await api.deleteItem(connectionId, project, {
        identifier: targetIdentifier,
        expectedChecksum: currentChecksum || undefined,
      });
      setDeleteOpen(false);
      closeTab(tabId);
      void queryClient.invalidateQueries({
        queryKey: ['tree', connectionId, project],
      });
      void queryClient.invalidateQueries({
        queryKey: ['recent-activity', connectionId, project],
      });
      pushToast({
        kind: 'success',
        title: pick('笔记已删除', 'Note deleted'),
        detail: activeFilePath ?? targetIdentifier,
      });
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.code === 'REVISION_CONFLICT') {
        setDeleteOpen(false);
        setHasConflict(true);
        setConflictChecksum(err.currentChecksum);
        pushToast({
          kind: 'warning',
          title: pick('冲突导致无法删除', 'Delete blocked by conflict'),
          detail: pick(
            '该条目已在服务端变更，请先刷新后再删除。',
            'The item changed on the server. Refresh before deleting.',
          ),
        });
        return;
      }
      pushToast({
        kind: 'error',
        title: pick('删除失败', 'Delete failed'),
        detail:
          err instanceof Error ? err.message : pick('未知错误', 'Unknown error'),
      });
    } finally {
      setDeleting(false);
    }
  };

  // Loading state
  if (noteQuery.isPending) {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner
          label={pick(`正在加载 ${identifier}…`, `Loading ${identifier}…`)}
        />
      </div>
    );
  }

  // Error state
  if (noteQuery.isError) {
    const err = noteQuery.error;
    const isNotFound =
      err instanceof ApiClientError && err.code === 'NOT_FOUND';
    return (
      <div className="h-full flex items-center justify-center">
        <EmptyState
          icon={<FileWarning className="w-8 h-8" />}
          title={
            isNotFound
              ? pick('未找到该笔记', 'Note not found')
              : pick('无法加载笔记', 'Unable to load note')
          }
          description={
            err instanceof Error
              ? err.message
              : pick(
                  '读取该笔记时发生意外错误。',
                  'An unexpected error occurred while reading this note.',
                )
          }
          action={
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void noteQuery.refetch()}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {pick('重试', 'Retry')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => closeTab(tabId)}
              >
                {pick('关闭标签页', 'Close Tab')}
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  // Attachment view
  if (attachmentNote) {
    const segments = attachmentNote.filePath.split('/').filter(Boolean);
    return (
      <div className="h-full flex flex-col min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 text-[12px] text-[var(--ink-secondary)]">
            {segments.map((seg, i) => (
              <React.Fragment key={`${seg}-${i}`}>
                {i > 0 && <span className="text-[var(--ink-muted)]">/</span>}
                <span
                  className={
                    i === segments.length - 1
                      ? 'font-medium text-[var(--ink-primary)] truncate'
                      : 'text-[var(--ink-tertiary)] truncate'
                  }
                >
                  {seg}
                </span>
              </React.Fragment>
            ))}
            <Badge tone="cobalt">
              {attachmentNote.kind === 'image'
                ? pick('图片', 'image')
                : pick('二进制', 'binary')}
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void noteQuery.refetch()}
              title={pick('刷新附件', 'Refresh attachment')}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${noteQuery.isFetching ? 'animate-spin' : ''}`}
              />
            </Button>
            {!isReadOnly && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setDeleteOpen(true)}
                title={pick('删除附件', 'Delete attachment')}
                className="hover:text-[var(--crimson)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <AttachmentPreview attachment={attachmentNote} />
        </div>

        <Modal
          open={deleteOpen}
          onClose={() => setDeleteOpen(false)}
          title={pick('删除附件', 'Delete Attachment')}
          subtitle={pick(
            '此操作将从 Basic Memory 项目中移除该文件。',
            'This action removes the file from the Basic Memory project.',
          )}
          widthClass="max-w-md"
        >
          <div className="space-y-4">
            <p className="text-[13px] text-[var(--ink-secondary)] m-0">
              {pick(
                <>
                  确定要删除{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {attachmentNote.filePath}
                  </code>{' '}
                  吗？
                </>,
                <>
                  Delete{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {attachmentNote.filePath}
                  </code>
                  ?
                </>,
              )}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeleteOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={deleting}
                onClick={() => void handleDelete()}
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('common.delete')}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  if (!liveNoteDoc) return null;

  const pathSegments = liveNoteDoc.filePath.split('/').filter(Boolean);
  const noteType =
    typeof liveNoteDoc.frontmatter['type'] === 'string' &&
    liveNoteDoc.frontmatter['type'].trim()
      ? liveNoteDoc.frontmatter['type'].trim()
      : 'note';
  const memoryUrl = buildMemoryUrl(
    liveNoteDoc.permalink || liveNoteDoc.filePath,
  );
  const shortChecksum = (currentChecksum ?? liveNoteDoc.checksum).slice(0, 7);

  const modes: Array<{
    id: EditorMode;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'read',
      label: t('editor.read'),
      icon: <BookOpen className="w-3.5 h-3.5" />,
    },
    {
      id: 'split',
      label: t('editor.split'),
      icon: <Columns2 className="w-3.5 h-3.5" />,
    },
    {
      id: 'source',
      label: t('editor.source'),
      icon: <Code2 className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="h-full flex flex-col min-h-0 bg-[var(--parchment-canvas)]">
      {/* Compact Document Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--hairline)] bg-[var(--parchment-rail)] shrink-0">
        {/* Left: Breadcrumb + type + memory:// URL + checksum + status */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <nav
            aria-label={pick('笔记路径', 'Note path')}
            className="flex items-center gap-1 text-[12px] min-w-0 max-w-[320px] truncate"
          >
            {pathSegments.map((seg, i) => (
              <React.Fragment key={`${seg}-${i}`}>
                {i > 0 && <span className="text-[var(--ink-muted)]">/</span>}
                <span
                  className={
                    i === pathSegments.length - 1
                      ? 'font-medium text-[var(--ink-primary)] truncate'
                      : 'text-[var(--ink-tertiary)] truncate'
                  }
                >
                  {seg}
                </span>
              </React.Fragment>
            ))}
          </nav>

          <Badge tone="accent">{noteType}</Badge>

          <button
            type="button"
            onClick={handleCopyMemoryUrl}
            title={pick(`复制 ${memoryUrl}`, `Copy ${memoryUrl}`)}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] px-1.5 py-0.5 text-[11px] font-mono-code text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--hairline-strong)] cursor-pointer max-w-[210px] truncate"
          >
            <span className="truncate">{memoryUrl}</span>
            {copiedUrl ? (
              <Check className="w-3 h-3 shrink-0 text-[var(--sage)]" />
            ) : (
              <Copy className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
            )}
          </button>

          {shortChecksum && (
            <span
              title={pick(
                `Checksum：${currentChecksum ?? liveNoteDoc.checksum}${
                  effectiveUpdatedAt
                    ? ` · 更新于 ${formatRelativeTime(effectiveUpdatedAt)}`
                    : ''
                }`,
                `Checksum: ${currentChecksum ?? liveNoteDoc.checksum}${
                  effectiveUpdatedAt
                    ? ` · Updated ${formatRelativeTime(effectiveUpdatedAt)}`
                    : ''
                }`,
              )}
              className="hidden xl:inline-flex items-center rounded-[4px] bg-[var(--parchment-inset)] px-1.5 py-0.5 text-[11px] font-mono-code text-[var(--ink-tertiary)] tabular-nums"
            >
              #{shortChecksum}…
            </span>
          )}

          {isReadOnly ? (
            <Badge tone="neutral">
              <Lock className="w-2.5 h-2.5" />
              {t('common.readOnly')}
            </Badge>
          ) : hasConflict ? (
            <button
              type="button"
              onClick={() => setConflictModalOpen(true)}
              className="bg-transparent border-0 p-0 cursor-pointer"
              title={pick(
                '点击解决版本冲突',
                'Click to resolve revision conflict',
              )}
            >
              <Badge tone="crimson">
                <AlertTriangle className="w-3 h-3" />
                {t('common.conflict')}
              </Badge>
            </button>
          ) : isDirty ? (
            <Badge tone="amber">{t('common.unsaved')}</Badge>
          ) : (
            <Badge tone="sage">{t('common.saved')}</Badge>
          )}
        </div>

        {/* Right: Mode segmented control + Save / Refresh / Move / Delete */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label={pick('编辑器视图模式', 'Editor view mode')}
            className="inline-flex items-center rounded-[5px] border border-[var(--hairline-strong)] bg-[var(--parchment-inset)] p-0.5"
          >
            {modes.map((m) => {
              const active = editorMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEditorMode(m.id)}
                  className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer border-0 ${
                    active
                      ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] shadow-xs'
                      : 'bg-transparent text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {m.icon}
                  <span className="hidden sm:inline">{m.label}</span>
                </button>
              );
            })}
          </div>

          {!isReadOnly && (
            <Button
              variant={isDirty ? 'primary' : 'secondary'}
              size="xs"
              disabled={!isDirty || saving}
              onClick={() => void handleSave()}
              title={pick('保存笔记 (⌘S / Ctrl+S)', 'Save note (⌘S / Ctrl+S)')}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{t('common.save')}</span>
              <kbd className="hidden md:inline text-[10px] opacity-75 font-sans">
                ⌘S
              </kbd>
            </Button>
          )}

          <Button
            variant="ghost"
            size="xs"
            onClick={() => void handleRefresh()}
            title={pick('从服务端刷新', 'Refresh from server')}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${noteQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>

          {!isReadOnly && (
            <>
              <Button
                variant="ghost"
                size="xs"
                onClick={openMoveModal}
                title={pick('移动或重命名笔记', 'Move or rename note')}
              >
                <FolderInput className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setDeleteOpen(true)}
                title={pick('删除笔记', 'Delete note')}
                className="hover:text-[var(--crimson)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible Frontmatter Bar */}
      <FrontmatterBar
        content={draft}
        onChange={setDraft}
        readOnly={isReadOnly}
      />

      {/* Main Content Area: Read / Split / Source */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {(editorMode === 'source' || editorMode === 'split') && (
          <div
            className={`${
              editorMode === 'split'
                ? 'w-1/2 border-r border-[var(--hairline)]'
                : 'w-full'
            } h-full min-w-0`}
          >
            <CodeMirrorEditor
              value={draft}
              onChange={setDraft}
              onSave={() => {
                if (!isReadOnly && isDirty) {
                  void handleSave();
                }
              }}
              theme={theme}
              readOnly={isReadOnly}
              connectionId={connectionId}
              project={project}
            />
          </div>
        )}

        {(editorMode === 'read' || editorMode === 'split') && (
          <div
            className={`${
              editorMode === 'split' ? 'w-1/2' : 'w-full'
            } h-full min-w-0 overflow-y-auto px-6 sm:px-10 py-6`}
          >
            <div className="mx-auto max-w-[74ch]">
              <MarkdownPreview
                content={draft}
                onNavigateLink={handleNavigateLink}
              />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Collapsible Structured Memory Drawer */}
      <StructuredBmBar
        connectionId={connectionId}
        project={project}
        content={draft}
        onChange={setDraft}
        onNavigateLink={handleNavigateLink}
        readOnly={isReadOnly}
      />

      {/* Revision Conflict Modal */}
      <ConflictModal
        open={conflictModalOpen}
        connectionId={connectionId}
        project={project}
        identifier={remoteNote?.filePath || identifier}
        localDraft={draft}
        expectedChecksum={currentChecksum}
        conflictChecksum={conflictChecksum}
        onClose={() => setConflictModalOpen(false)}
        onReloadRemote={handleReloadRemote}
        onOverwriteWithDraft={(latestChecksum) => handleSave(latestChecksum)}
      />

      {/* Move / Rename Modal */}
      <Modal
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title={pick('移动或重命名笔记', 'Move or Rename Note')}
        subtitle={pick(
          '移动笔记时，Basic Memory 会自动更新关联链接与 Permalink。',
          'Basic Memory updates links and permalinks automatically when moving notes.',
        )}
        widthClass="max-w-md"
      >
        <form onSubmit={handleMove} className="space-y-3">
          <div>
            <div className="text-[11.5px] text-[var(--ink-tertiary)] mb-1">
              {pick('当前路径', 'Current path')}
            </div>
            <div className="rounded-[5px] bg-[var(--parchment-inset)] px-2.5 py-1.5 font-mono-code text-[12px] text-[var(--ink-secondary)] break-all">
              {liveNoteDoc.filePath}
            </div>
          </div>

          <label className="block">
            <span className="text-[12px] font-medium text-[var(--ink-primary)] block mb-1">
              {t('explorer.destPathLabel')}
            </span>
            <Input
              value={moveDestination}
              onChange={(e) => setMoveDestination(e.target.value)}
              placeholder="folder/new-note-name.md"
              className="font-mono-code text-[12.5px]"
              autoFocus
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setMoveOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={
                moving ||
                !moveDestination.trim() ||
                moveDestination.trim() === liveNoteDoc.filePath
              }
            >
              {moving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {pick('移动笔记', 'Move Note')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('explorer.deleteNoteModal')}
        subtitle={pick(
          '此操作将从 Basic Memory 项目中永久删除该笔记。',
          'This permanently deletes the note from the Basic Memory project.',
        )}
        widthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="rounded-[6px] border border-[var(--crimson)]/25 bg-[var(--crimson-soft)] px-3 py-2.5 text-[12.5px] text-[var(--ink-primary)]">
            <div className="font-medium">{liveNoteDoc.title}</div>
            <div className="font-mono-code text-[11.5px] text-[var(--ink-secondary)] mt-0.5 break-all">
              {liveNoteDoc.filePath}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('explorer.deletePermanently')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
