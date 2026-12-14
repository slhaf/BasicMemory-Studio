import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  FileText,
  Folder,
  GitBranch,
  Languages,
  Moon,
  Search,
  Server,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { BmProject, PublicConnectionProfile } from '@bms/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';

export function CommandPalette({
  connections,
  projects,
}: {
  connections: PublicConnectionProfile[];
  projects: BmProject[];
}) {
  const { t, toggleLocale } = useI18n();
  const open = useWorkbenchStore((s) => s.commandPaletteOpen);
  const setOpen = useWorkbenchStore((s) => s.setCommandPaletteOpen);
  const activeConnectionId = useWorkbenchStore((s) => s.activeConnectionId);
  const activeProject = useWorkbenchStore((s) => s.activeProject);
  const theme = useWorkbenchStore((s) => s.theme);
  const toggleTheme = useWorkbenchStore((s) => s.toggleTheme);
  const setActiveView = useWorkbenchStore((s) => s.setActiveView);
  const setActiveProject = useWorkbenchStore((s) => s.setActiveProject);
  const setActiveConnection = useWorkbenchStore((s) => s.setActiveConnection);
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);

  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const noteSearch = useQuery({
    queryKey: ['palette-notes', activeConnectionId, activeProject, query],
    enabled: open && Boolean(activeConnectionId && activeProject),
    queryFn: async () => {
      if (!activeConnectionId || !activeProject) return [];
      if (query.trim().length > 0) {
        const res = await api.search(activeConnectionId, {
          project: activeProject,
          query: query.trim(),
          mode: 'hybrid',
          items: ['note'],
          compact: true,
          pageSize: 10,
        });
        return res.results.map((r) => ({
          title: r.title,
          filePath: r.filePath,
          permalink: r.permalink,
          noteType: r.noteType,
        }));
      }
      const files = await api.findFiles(activeConnectionId, activeProject, {
        path: '/',
        depth: 4,
        pageSize: 12,
      });
      return files.nodes
        .filter((n) => n.type === 'file')
        .map((n) => ({
          title: n.title ?? n.name,
          filePath: n.filePath ?? n.name,
          permalink: n.permalink ?? '',
          noteType: n.noteType,
        }));
    },
  });

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const quickCommands = [
    {
      id: 'view-search',
      label: t('palette.openSearch'),
      icon: Search,
      run: () => setActiveView('search'),
    },
    {
      id: 'view-graph',
      label: t('palette.openGraph'),
      icon: GitBranch,
      run: () => setActiveView('graph'),
    },
    {
      id: 'view-schemas',
      label: t('palette.openSchemas'),
      icon: ShieldCheck,
      run: () => setActiveView('schemas'),
    },
    {
      id: 'view-recent',
      label: t('palette.openRecent'),
      icon: Activity,
      run: () => setActiveView('recent'),
    },
    {
      id: 'view-connections',
      label: t('palette.openConnections'),
      icon: Server,
      run: () => setActiveView('connections'),
    },
    {
      id: 'toggle-theme',
      label: theme === 'light' ? t('palette.themeDark') : t('palette.themeLight'),
      icon: theme === 'light' ? Moon : Sun,
      run: () => toggleTheme(),
    },
    {
      id: 'toggle-locale',
      label: t('palette.toggleLanguage'),
      icon: Languages,
      run: () => toggleLocale(),
    },
  ].filter((c) => !q || c.label.toLowerCase().includes(q));

  const matchingProjects = projects.filter(
    (p) => !q || p.name.toLowerCase().includes(q),
  );

  const matchingConnections = connections.filter(
    (c) => !q || c.name.toLowerCase().includes(q),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 backdrop-blur-[3px] pt-[12vh] px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl rounded-2xl glass-panel-strong border border-[var(--hairline-strong)] shadow-[var(--shadow-popover)] overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 h-11 border-b border-[var(--hairline)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('palette.placeholder')}
            className="w-full bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          <kbd className="text-[10.5px] font-mono-code text-[var(--ink-muted)] border border-[var(--hairline)] rounded px-1.5 py-0.5">
            ESC
          </kbd>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-1.5 space-y-2">
          {(noteSearch.data?.length ?? 0) > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {t('palette.notesIn', { project: activeProject ?? '' })}
              </div>
              {noteSearch.data?.map((n) => (
                <button
                  key={n.filePath}
                  type="button"
                  onClick={() => {
                    if (activeConnectionId && activeProject) {
                      openNoteTab({
                        connectionId: activeConnectionId,
                        project: activeProject,
                        identifier: n.filePath,
                        title: n.title,
                        filePath: n.filePath,
                      });
                    }
                    setOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[5px] text-left hover:bg-[var(--parchment-hover)] cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[var(--vermilion)] shrink-0" />
                  <span className="text-[13px] text-[var(--ink-primary)] truncate flex-1">
                    {n.title}
                  </span>
                  <span className="font-mono-code text-[11px] text-[var(--ink-muted)] truncate max-w-[40%]">
                    {n.filePath}
                  </span>
                </button>
              ))}
            </div>
          )}

          {quickCommands.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {t('palette.actions')}
              </div>
              {quickCommands.map((cmd) => {
                const Icon = cmd.icon;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onClick={() => {
                      cmd.run();
                      setOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[5px] text-left hover:bg-[var(--parchment-hover)] cursor-pointer text-[13px] text-[var(--ink-primary)]"
                  >
                    <Icon className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
                    <span>{cmd.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {matchingProjects.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {t('palette.switchProject')}
              </div>
              {matchingProjects.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setActiveProject(p.name);
                    setActiveView('explorer');
                    setOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[5px] text-left hover:bg-[var(--parchment-hover)] cursor-pointer text-[13px] text-[var(--ink-primary)]"
                >
                  <Folder className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
                  <span>{p.displayName || p.name}</span>
                  {p.name === activeProject && (
                    <span className="ml-auto text-[11px] text-[var(--vermilion)]">
                      {t('palette.current')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {matchingConnections.length > 1 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {t('palette.switchConnection')}
              </div>
              {matchingConnections.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveConnection(c.id, c.defaultProject);
                    setOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[5px] text-left hover:bg-[var(--parchment-hover)] cursor-pointer text-[13px] text-[var(--ink-primary)]"
                >
                  <Server className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
                  <span>{c.name}</span>
                  <span className="ml-auto font-mono-code text-[11px] text-[var(--ink-muted)]">
                    {c.url}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
