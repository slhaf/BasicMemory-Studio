import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { DirectoryNode, DirectorySort } from '@bms/shared';
import { api, ApiClientError } from '../../api/client';
import { useI18n } from '../../i18n';
import { makeScopeKey, useWorkbenchStore } from '../../store/workbench';
import {
  Badge,
  Button,
  Input,
  Modal,
  Select,
  Spinner,
} from '../ui/Primitives';

interface TreeBranchProps {
  connectionId: string;
  project: string;
  dirPath: string;
  depth: number;
  sort: DirectorySort;
  glob: string;
  isReadOnly: boolean;
  activeFilePath: string | null;
  virtualFolders: string[];
  onOpenNote: (node: DirectoryNode) => void;
  onCreateNoteIn: (folderPath: string) => void;
  onRequestMove: (target: { kind: 'file' | 'directory'; path: string; name: string }) => void;
  onRequestDelete: (target: { kind: 'file' | 'directory'; path: string; name: string; isVirtual?: boolean }) => void;
}

function normalizeDir(p: string): string {
  const clean = p.replace(/^\/+|\/+$/g, '');
  return clean ? `/${clean}` : '/';
}

function directVirtualChildren(virtualFolders: string[], dirPath: string): string[] {
  const cleanDir = dirPath.replace(/^\/+|\/+$/g, '');
  const prefix = cleanDir ? `${cleanDir}/` : '';
  const names = new Set<string>();
  for (const vf of virtualFolders) {
    if (!vf.startsWith(prefix)) continue;
    const remainder = vf.slice(prefix.length);
    const firstSegment = remainder.split('/')[0];
    if (firstSegment) names.add(firstSegment);
  }
  return Array.from(names).sort();
}

function DirectoryBranch({
  connectionId,
  project,
  dirPath,
  depth,
  sort,
  glob,
  isReadOnly,
  activeFilePath,
  virtualFolders,
  onOpenNote,
  onCreateNoteIn,
  onRequestMove,
  onRequestDelete,
}: TreeBranchProps) {
  const { t, pick } = useI18n();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pagesLoaded, setPagesLoaded] = useState(1);

  const pageSize = 50;
  const query = useQuery({
    queryKey: ['tree', connectionId, project, dirPath, sort, glob, pagesLoaded],
    queryFn: async () => {
      const allNodes: DirectoryNode[] = [];
      let hasMore = false;
      let total = 0;
      for (let p = 1; p <= pagesLoaded; p += 1) {
        const res = await api.listDirectory(connectionId, project, {
          path: dirPath,
          sort,
          glob: glob.trim() || undefined,
          page: p,
          pageSize,
        });
        allNodes.push(...res.nodes);
        hasMore = res.hasMore;
        total = res.total;
        if (!res.hasMore) break;
      }
      return { nodes: allNodes, hasMore, total };
    },
  });

  const serverNodes = query.data?.nodes ?? [];
  const serverDirNames = new Set(
    serverNodes.filter((n) => n.type === 'directory').map((n) => n.name),
  );
  const virtualNames = directVirtualChildren(virtualFolders, dirPath).filter(
    (name) => !serverDirNames.has(name),
  );

  if (query.isLoading) {
    return (
      <div
        className="py-1.5 text-[11.5px] text-[var(--ink-muted)]"
        style={{ paddingLeft: `${depth * 14 + 12}px` }}
      >
        <Spinner label={t('common.loading')} />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div
        className="py-1.5 px-2 text-[11.5px] text-[var(--crimson)]"
        style={{ paddingLeft: `${depth * 14 + 12}px` }}
      >
        {query.error instanceof Error
          ? query.error.message
          : pick('加载失败', 'Load failed')}
      </div>
    );
  }

  if (serverNodes.length === 0 && virtualNames.length === 0) {
    return depth === 0 ? (
      <div className="px-3 py-8 text-center text-[12px] text-[var(--ink-tertiary)]">
        {glob ? t('explorer.noMatches') : t('explorer.emptyProject')}
      </div>
    ) : (
      <div
        className="py-1 text-[11.5px] text-[var(--ink-muted)] italic"
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        {t('explorer.emptyFolder')}
      </div>
    );
  }

  return (
    <div>
      {virtualNames.map((vName) => {
        const fullDir = normalizeDir(
          dirPath === '/' ? vName : `${dirPath}/${vName}`,
        );
        const relDir = fullDir.replace(/^\/+/, '');
        const isOpen = Boolean(expanded[fullDir]);
        return (
          <div key={`virtual:${fullDir}`}>
            <div
              className="group flex items-center gap-1 pr-2 h-7 rounded-[4px] hover:bg-[var(--parchment-hover)] cursor-pointer select-none text-[12.5px]"
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
              onClick={() =>
                setExpanded((e) => ({ ...e, [fullDir]: !e[fullDir] }))
              }
            >
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              )}
              <Folder className="w-3.5 h-3.5 text-[var(--amber)] shrink-0" />
              <span className="truncate text-[var(--ink-secondary)] flex-1">
                {vName}
              </span>
              <Badge tone="amber" className="text-[10px] py-0">
                {t('explorer.virtualBadge')}
              </Badge>
              {!isReadOnly && (
                <div
                  className="hidden group-hover:flex items-center gap-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    title={t('explorer.newNote')}
                    onClick={() => onCreateNoteIn(relDir)}
                    className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--ink-tertiary)] cursor-pointer"
                  >
                    <FilePlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={pick('移除虚拟目录', 'Remove virtual folder')}
                    onClick={() =>
                      onRequestDelete({
                        kind: 'directory',
                        path: relDir,
                        name: vName,
                        isVirtual: true,
                      })
                    }
                    className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--crimson)] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
            {isOpen && (
              <div
                className="py-1 text-[11px] text-[var(--ink-muted)]"
                style={{ paddingLeft: `${(depth + 1) * 14 + 22}px` }}
              >
                {t('explorer.virtualHint')}
              </div>
            )}
          </div>
        );
      })}

      {serverNodes.map((node) => {
        if (node.type === 'directory') {
          const fullDir = normalizeDir(node.directoryPath);
          const relDir = fullDir.replace(/^\/+/, '');
          const isOpen = Boolean(expanded[fullDir]);
          return (
            <div key={fullDir}>
              <div
                className="group flex items-center gap-1 pr-2 h-7 rounded-[4px] hover:bg-[var(--parchment-hover)] cursor-pointer select-none text-[12.5px]"
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                onClick={() =>
                  setExpanded((e) => ({ ...e, [fullDir]: !e[fullDir] }))
                }
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                )}
                {isOpen ? (
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--vermilion)] shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
                )}
                <span className="truncate text-[var(--ink-primary)] font-medium flex-1">
                  {node.name}
                </span>
                {!isReadOnly && (
                  <div
                    className="hidden group-hover:flex items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title="New note here"
                      onClick={() => onCreateNoteIn(relDir)}
                      className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--ink-tertiary)] cursor-pointer"
                    >
                      <FilePlus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Move / rename folder"
                      onClick={() =>
                        onRequestMove({
                          kind: 'directory',
                          path: relDir,
                          name: node.name,
                        })
                      }
                      className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--ink-tertiary)] cursor-pointer"
                    >
                      <FolderInput className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete folder recursively"
                      onClick={() =>
                        onRequestDelete({
                          kind: 'directory',
                          path: relDir,
                          name: node.name,
                        })
                      }
                      className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--crimson)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
              {isOpen && (
                <DirectoryBranch
                  connectionId={connectionId}
                  project={project}
                  dirPath={fullDir}
                  depth={depth + 1}
                  sort={sort}
                  glob={glob}
                  isReadOnly={isReadOnly}
                  activeFilePath={activeFilePath}
                  virtualFolders={virtualFolders}
                  onOpenNote={onOpenNote}
                  onCreateNoteIn={onCreateNoteIn}
                  onRequestMove={onRequestMove}
                  onRequestDelete={onRequestDelete}
                />
              )}
            </div>
          );
        }

        const isImage = node.contentType?.startsWith('image/');
        const isActive =
          Boolean(activeFilePath) && node.filePath === activeFilePath;
        const displayName = node.title || node.name.replace(/\.md$/i, '');

        return (
          <div
            key={node.filePath || node.directoryPath}
            className={`group flex items-center gap-1.5 pr-2 h-7 rounded-[4px] cursor-pointer select-none text-[12.5px] transition-colors ${
              isActive
                ? 'bg-[var(--parchment-active)] text-[var(--vermilion)] font-medium'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
            }`}
            style={{ paddingLeft: `${depth * 14 + 22}px` }}
            onClick={() => onOpenNote(node)}
            title={node.filePath ?? node.name}
          >
            {isImage ? (
              <ImageIcon className="w-3.5 h-3.5 shrink-0 opacity-75" />
            ) : (
              <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
            )}
            <span className="truncate flex-1">{displayName}</span>
            {node.noteType && node.noteType !== 'note' && (
              <span className="text-[10px] font-mono-code text-[var(--ink-muted)] shrink-0 group-hover:hidden">
                {node.noteType}
              </span>
            )}
            {!isReadOnly && node.filePath && (
              <div
                className="hidden group-hover:flex items-center gap-0.5"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  title="Move / rename note"
                  onClick={() =>
                    onRequestMove({
                      kind: 'file',
                      path: node.filePath!,
                      name: displayName,
                    })
                  }
                  className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--ink-tertiary)] cursor-pointer"
                >
                  <FolderInput className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Delete note"
                  onClick={() =>
                    onRequestDelete({
                      kind: 'file',
                      path: node.filePath!,
                      name: displayName,
                    })
                  }
                  className="p-0.5 rounded hover:bg-[var(--parchment-inset)] text-[var(--crimson)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        );
      })}

      {query.data?.hasMore && (
        <div style={{ paddingLeft: `${depth * 14 + 22}px` }} className="py-1">
          <button
            type="button"
            onClick={() => setPagesLoaded((p) => p + 1)}
            className="text-[11.5px] text-[var(--vermilion)] hover:underline cursor-pointer"
          >
            {t('explorer.loadMore', {
              loaded: serverNodes.length,
              total: query.data.total,
            })}
          </button>
        </div>
      )}
    </div>
  );
}

export function FileExplorer({
  connectionId,
  project,
  isReadOnly,
  activeFilePath,
}: {
  connectionId: string;
  project: string;
  isReadOnly: boolean;
  activeFilePath: string | null;
}) {
  const { t, pick } = useI18n();
  const queryClient = useQueryClient();
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const virtualFoldersMap = useWorkbenchStore((s) => s.virtualFolders);
  const addVirtualFolder = useWorkbenchStore((s) => s.addVirtualFolder);
  const removeVirtualFolder = useWorkbenchStore((s) => s.removeVirtualFolder);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const scopeKey = makeScopeKey(connectionId, project);
  const virtualFolders = useMemo(
    () => virtualFoldersMap[scopeKey] ?? [],
    [virtualFoldersMap, scopeKey],
  );

  const [sort, setSort] = useState<DirectorySort>('title_asc');
  const [glob, setGlob] = useState('');

  // Create Note modal state
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteDir, setNoteDir] = useState('');
  const [noteType, setNoteType] = useState('note');
  const [noteTags, setNoteTags] = useState('');

  // Create Folder modal state
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderPath, setFolderPath] = useState('');
  const [createIndexNote, setCreateIndexNote] = useState(false);

  // Move / Delete modal state
  const [moveTarget, setMoveTarget] = useState<{
    kind: 'file' | 'directory';
    path: string;
    name: string;
  } | null>(null);
  const [moveDest, setMoveDest] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'file' | 'directory';
    path: string;
    name: string;
    isVirtual?: boolean;
  } | null>(null);

  const invalidateTree = () =>
    queryClient.invalidateQueries({
      queryKey: ['tree', connectionId, project],
    });

  const createNoteMutation = useMutation({
    mutationFn: async () => {
      const cleanTitle = noteTitle.trim();
      const cleanDir = noteDir.trim().replace(/^\/+|\/+$/g, '');
      const tags = noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const body = `# ${cleanTitle}\n\n## Observations\n\n## Relations\n`;
      return api.writeNote(connectionId, project, {
        title: cleanTitle,
        directory: cleanDir || undefined,
        noteType: noteType.trim() || 'note',
        tags: tags.length ? tags : undefined,
        content: body,
        overwrite: false,
      });
    },
    onSuccess: async (res) => {
      const cleanDir = noteDir.trim().replace(/^\/+|\/+$/g, '');
      if (cleanDir) removeVirtualFolder(scopeKey, cleanDir);
      await invalidateTree();
      setNewNoteOpen(false);
      setNoteTitle('');
      setNoteTags('');
      openNoteTab({
        connectionId,
        project,
        identifier: res.filePath,
        title: res.title ?? noteTitle,
        filePath: res.filePath,
      });
      pushToast({ kind: 'success', title: `Created "${res.filePath}"` });
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: 'Could not create note',
        detail: err instanceof ApiClientError ? err.message : String(err),
      });
    },
  });

  const moveMutation = useMutation({
    mutationFn: async () => {
      if (!moveTarget) return;
      if (moveTarget.kind === 'file') {
        return api.moveItem(connectionId, project, {
          identifier: moveTarget.path,
          destination: moveDest.trim(),
        });
      }
      return api.moveItem(connectionId, project, {
        path: moveTarget.path,
        destination: moveDest.trim(),
      });
    },
    onSuccess: async (res) => {
      await invalidateTree();
      setMoveTarget(null);
      pushToast({
        kind: 'success',
        title: `Moved to "${res?.filePath ?? moveDest}"`,
      });
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: 'Move failed',
        detail: err instanceof ApiClientError ? err.message : String(err),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!deleteTarget) return;
      if (deleteTarget.isVirtual) {
        removeVirtualFolder(scopeKey, deleteTarget.path);
        return;
      }
      if (deleteTarget.kind === 'file') {
        return api.deleteItem(connectionId, project, {
          identifier: deleteTarget.path,
        });
      }
      return api.deleteItem(connectionId, project, {
        path: deleteTarget.path,
        recursive: true,
      });
    },
    onSuccess: async () => {
      await invalidateTree();
      setDeleteTarget(null);
      pushToast({ kind: 'info', title: 'Deleted item' });
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: 'Delete failed',
        detail: err instanceof ApiClientError ? err.message : String(err),
      });
    },
  });

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = folderPath.trim().replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    if (createIndexNote) {
      const folderName = clean.split('/').pop() || clean;
      try {
        const res = await api.writeNote(connectionId, project, {
          identifier: `${clean}/index.md`,
          content: `---\ntitle: ${folderName}\ntype: note\n---\n\n# ${folderName}\n`,
          overwrite: false,
        });
        await invalidateTree();
        setNewFolderOpen(false);
        setFolderPath('');
        openNoteTab({
          connectionId,
          project,
          identifier: res.filePath,
          title: folderName,
          filePath: res.filePath,
        });
        pushToast({
          kind: 'success',
          title: `Created folder "${clean}" with index.md`,
        });
      } catch (err) {
        pushToast({
          kind: 'error',
          title: 'Could not create index note',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      addVirtualFolder(scopeKey, clean);
      setNewFolderOpen(false);
      setFolderPath('');
      pushToast({
        kind: 'info',
        title: `Added virtual folder "${clean}"`,
        detail: 'Basic Memory indexes directories once they contain a note.',
      });
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--parchment-rail)]">
      {/* Explorer Header */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-[var(--hairline)] space-y-2">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)] truncate">
            {t('explorer.filesTitle', { project })}
          </span>
          <div className="flex items-center gap-0.5">
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setNoteDir('');
                    setNewNoteOpen(true);
                  }}
                  title={t('explorer.newNote')}
                  className="p-1 rounded-[4px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setNewFolderOpen(true)}
                  title={t('explorer.newFolder')}
                  className="p-1 rounded-[4px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void invalidateTree()}
              title={t('explorer.refreshTree')}
              className="p-1 rounded-[4px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={glob}
              onChange={(e) => setGlob(e.target.value)}
              placeholder={t('explorer.filterGlob')}
              className="w-full h-7.5 rounded-lg bg-[var(--parchment-inset)] pl-8 pr-2.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] border border-transparent focus:outline-none focus:border-[var(--vermilion)] focus:bg-[var(--parchment-elevated)] transition-all"
            />
          </div>
          <Select
            aria-label={pick('排序方式', 'Sort files')}
            className="h-7.5 text-[11.5px] px-2 rounded-lg"
            value={sort}
            onChange={(e) => setSort(e.target.value as DirectorySort)}
          >
            <option value="title_asc">{t('explorer.sortAsc')}</option>
            <option value="title_desc">{t('explorer.sortDesc')}</option>
            <option value="updated_desc">{t('explorer.sortRecent')}</option>
            <option value="updated_asc">{t('explorer.sortOldest')}</option>
          </Select>
        </div>
      </div>

      {/* Tree body */}
      <div className="flex-1 overflow-y-auto py-1.5 px-1">
        <DirectoryBranch
          connectionId={connectionId}
          project={project}
          dirPath="/"
          depth={0}
          sort={sort}
          glob={glob}
          isReadOnly={isReadOnly}
          activeFilePath={activeFilePath}
          virtualFolders={virtualFolders}
          onOpenNote={(node) => {
            if (!node.filePath && !node.permalink) return;
            openNoteTab({
              connectionId,
              project,
              identifier: node.filePath ?? node.permalink!,
              title: node.title ?? node.name,
              filePath: node.filePath ?? undefined,
            });
          }}
          onCreateNoteIn={(dir) => {
            setNoteDir(dir);
            setNewNoteOpen(true);
          }}
          onRequestMove={(target) => {
            setMoveTarget(target);
            setMoveDest(target.path);
          }}
          onRequestDelete={(target) => setDeleteTarget(target)}
        />
      </div>

      {/* Create Note Modal */}
      <Modal
        open={newNoteOpen}
        onClose={() => setNewNoteOpen(false)}
        title={t('explorer.newNoteModal')}
        subtitle={`${t('shell.project')}: ${project}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createNoteMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {t('explorer.titleLabel')}
            </label>
            <Input
              required
              autoFocus
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder={pick('例如：图谱索引方案', 'e.g. Graph Indexing Strategy')}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                {t('explorer.dirLabel')}
              </label>
              <Input
                value={noteDir}
                onChange={(e) => setNoteDir(e.target.value)}
                placeholder="e.g. concepts, decisions"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                {t('explorer.noteTypeLabel')}
              </label>
              <Input
                value={noteType}
                onChange={(e) => setNoteType(e.target.value)}
                placeholder="note, concept, decision, task"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {t('explorer.tagsLabel')}
            </label>
            <Input
              value={noteTags}
              onChange={(e) => setNoteTags(e.target.value)}
              placeholder="architecture, mcp"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--hairline)]">
            <Button variant="ghost" onClick={() => setNewNoteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={createNoteMutation.isPending}
            >
              {createNoteMutation.isPending
                ? t('common.creating')
                : t('explorer.createNoteBtn')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Folder Modal */}
      <Modal
        open={newFolderOpen}
        onClose={() => setNewFolderOpen(false)}
        title={t('explorer.newFolderModal')}
        subtitle={t('explorer.newFolderSub')}
      >
        <form onSubmit={handleCreateFolder} className="space-y-3">
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {t('explorer.folderPathLabel')}
            </label>
            <Input
              required
              autoFocus
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="e.g. architecture/specs"
            />
          </div>
          <label className="flex items-start gap-2 text-[12px] text-[var(--ink-secondary)] cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={createIndexNote}
              onChange={(e) => setCreateIndexNote(e.target.checked)}
            />
            <span>{t('explorer.createIndexOption')}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--hairline)]">
            <Button variant="ghost" onClick={() => setNewFolderOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary">
              {t('explorer.createFolderBtn')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Move / Rename Modal */}
      <Modal
        open={Boolean(moveTarget)}
        onClose={() => setMoveTarget(null)}
        title={
          moveTarget?.kind === 'directory'
            ? t('explorer.moveFolderModal')
            : t('explorer.moveNoteModal')
        }
        subtitle={`${pick('源路径', 'Source')}: ${moveTarget?.path ?? ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            moveMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {t('explorer.destPathLabel')}
            </label>
            <Input
              required
              autoFocus
              value={moveDest}
              onChange={(e) => setMoveDest(e.target.value)}
              placeholder={
                moveTarget?.kind === 'directory'
                  ? 'e.g. archive/old-folder'
                  : 'e.g. concepts/renamed.md or archive/'
              }
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--hairline)]">
            <Button variant="ghost" onClick={() => setMoveTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={moveMutation.isPending}
            >
              {moveMutation.isPending ? t('common.moving') : t('common.move')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={
          deleteTarget?.kind === 'directory'
            ? t('explorer.deleteFolderModal')
            : t('explorer.deleteNoteModal')
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-[var(--ink-secondary)] m-0 leading-relaxed">
            {deleteTarget?.isVirtual ? (
              pick(
                <>
                  确认移除本地虚拟目录{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget.path}
                  </code>
                  ？
                </>,
                <>
                  Remove local virtual folder{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget.path}
                  </code>
                  ?
                </>,
              )
            ) : deleteTarget?.kind === 'directory' ? (
              pick(
                <>
                  确认从 Basic Memory 永久删除目录{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget.path}
                  </code>{' '}
                  及其中的<strong>所有笔记</strong>？该操作不可撤销。
                </>,
                <>
                  Permanently delete folder{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget.path}
                  </code>{' '}
                  and <strong>all notes inside it</strong> from Basic Memory? This cannot be undone.
                </>,
              )
            ) : (
              pick(
                <>
                  确认从 Basic Memory 永久删除笔记{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget?.path}
                  </code>
                  ？该操作不可撤销。
                </>,
                <>
                  Permanently delete note{' '}
                  <code className="font-mono-code text-[var(--ink-primary)]">
                    {deleteTarget?.path}
                  </code>{' '}
                  from Basic Memory? This cannot be undone.
                </>,
              )
            )}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate()}
            >
              {deleteMutation.isPending
                ? t('common.deleting')
                : t('explorer.deletePermanently')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
