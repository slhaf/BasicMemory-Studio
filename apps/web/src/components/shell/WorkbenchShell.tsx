import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Command,
  FileText,
  FolderTree,
  GitBranch,
  Languages,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  PanelRight,
  Search,
  Server,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type { NoteDocument } from '@bms/shared';
import { api, type AuthStatusResponse } from '../../api/client';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/messages';
import {
  useWorkbenchStore,
  type ActivityView,
} from '../../store/workbench';
import { RecentActivityView } from '../activity/RecentActivityView';
import { ConnectionsView } from '../connections/ConnectionsView';
import { FileExplorer } from '../explorer/FileExplorer';
import { GlobalGraphView } from '../graph/GlobalGraphView';
import { ContextInspector } from '../inspector/ContextInspector';
import { NoteWorkspace } from '../note/NoteWorkspace';
import { SchemasView } from '../schemas/SchemasView';
import { SearchView } from '../search/SearchView';
import {
  Badge,
  Button,
  EmptyState,
  Select,
  Spinner,
  ToastStack,
} from '../ui/Primitives';
import { CommandPalette } from './CommandPalette';

const NAV_ITEMS: Array<{
  id: ActivityView;
  labelKey: MessageKey;
  shortLabelKey: MessageKey;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'explorer', labelKey: 'nav.explorer', shortLabelKey: 'nav.explorerShort', icon: FolderTree },
  { id: 'search', labelKey: 'nav.search', shortLabelKey: 'nav.searchShort', icon: Search },
  { id: 'graph', labelKey: 'nav.graph', shortLabelKey: 'nav.graphShort', icon: GitBranch },
  { id: 'schemas', labelKey: 'nav.schemas', shortLabelKey: 'nav.schemasShort', icon: ShieldCheck },
  { id: 'recent', labelKey: 'nav.recent', shortLabelKey: 'nav.recentShort', icon: Activity },
  { id: 'connections', labelKey: 'nav.connections', shortLabelKey: 'nav.connectionsShort', icon: Server },
];

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  );

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function WorkbenchShell({
  authStatus,
  onLoggedOut,
}: {
  authStatus: AuthStatusResponse;
  onLoggedOut: () => void;
}) {
  const isDesktop = useIsDesktop();
  const { locale, toggleLocale, t } = useI18n();
  const queryClient = useQueryClient();
  const theme = useWorkbenchStore((s) => s.theme);
  const toggleTheme = useWorkbenchStore((s) => s.toggleTheme);
  const activeConnectionId = useWorkbenchStore((s) => s.activeConnectionId);
  const activeProject = useWorkbenchStore((s) => s.activeProject);
  const activeView = useWorkbenchStore((s) => s.activeView);
  const leftSidebarOpen = useWorkbenchStore((s) => s.leftSidebarOpen);
  const leftSidebarWidth = useWorkbenchStore((s) => s.leftSidebarWidth);
  const rightInspectorOpen = useWorkbenchStore((s) => s.rightInspectorOpen);
  const rightInspectorWidth = useWorkbenchStore((s) => s.rightInspectorWidth);
  const tabs = useWorkbenchStore((s) => s.tabs);
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  const mobileSheet = useWorkbenchStore((s) => s.mobileSheet);

  const setActiveConnection = useWorkbenchStore((s) => s.setActiveConnection);
  const setActiveProject = useWorkbenchStore((s) => s.setActiveProject);
  const setActiveView = useWorkbenchStore((s) => s.setActiveView);
  const toggleLeftSidebar = useWorkbenchStore((s) => s.toggleLeftSidebar);
  const setLeftSidebarWidth = useWorkbenchStore((s) => s.setLeftSidebarWidth);
  const toggleRightInspector = useWorkbenchStore((s) => s.toggleRightInspector);
  const setRightInspectorWidth = useWorkbenchStore((s) => s.setRightInspectorWidth);
  const openNoteTab = useWorkbenchStore((s) => s.openNoteTab);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const setCommandPaletteOpen = useWorkbenchStore((s) => s.setCommandPaletteOpen);
  const setMobileSheet = useWorkbenchStore((s) => s.setMobileSheet);

  const [loadedNote, setLoadedNote] = useState<NoteDocument | null>(null);
  const [mobilePanel, setMobilePanel] = useState<'files' | 'note' | 'search' | 'graph' | 'more'>('files');
  const draggingRef = useRef<'left' | 'right' | null>(null);

  // Apply light/dark root class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Global workbench shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        toggleLeftSidebar();
      } else if (key === '\\') {
        e.preventDefault();
        toggleRightInspector();
      } else if (e.shiftKey && key === 'f') {
        e.preventDefault();
        setActiveView('search');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleLeftSidebar, toggleRightInspector, setActiveView]);

  // Resizable panel pointer listeners
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current === 'left') {
        setLeftSidebarWidth(e.clientX - 52);
      } else if (draggingRef.current === 'right') {
        setRightInspectorWidth(window.innerWidth - e.clientX);
      }
    };
    const onUp = () => {
      draggingRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [setLeftSidebarWidth, setRightInspectorWidth]);

  const connectionsQuery = useQuery({
    queryKey: ['connections'],
    queryFn: api.listConnections,
  });

  const connections = useMemo(
    () => connectionsQuery.data ?? [],
    [connectionsQuery.data],
  );

  // Auto-select first connection if none selected or saved ID disappeared
  useEffect(() => {
    if (connectionsQuery.isLoading) return;
    if (connections.length === 0) {
      if (activeConnectionId !== null) setActiveConnection(null, null);
      return;
    }
    const valid = connections.find((c) => c.id === activeConnectionId);
    if (!valid) {
      const first = connections[0]!;
      setActiveConnection(first.id, first.defaultProject);
    }
  }, [connections, connectionsQuery.isLoading, activeConnectionId, setActiveConnection]);

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === activeConnectionId) ?? null,
    [connections, activeConnectionId],
  );

  // Inspect active connection capabilities without tearing down active sessions
  const healthQuery = useQuery({
    queryKey: ['connection-health', activeConnectionId],
    queryFn: () => api.testConnection(activeConnectionId!),
    enabled: Boolean(activeConnectionId),
    staleTime: 120_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const projectsQuery = useQuery({
    queryKey: ['projects', activeConnectionId],
    queryFn: () => api.listProjects(activeConnectionId!),
    enabled: Boolean(activeConnectionId),
    retry: 1,
  });

  const projects = useMemo(
    () => projectsQuery.data?.projects ?? [],
    [projectsQuery.data],
  );

  // Auto-select default or first project when projects load
  useEffect(() => {
    if (!projectsQuery.data || projects.length === 0) return;
    const valid = projects.find((p) => p.name === activeProject);
    if (!valid) {
      const preferred =
        projects.find((p) => p.name === activeConnection?.defaultProject) ??
        projects.find((p) => p.name === projectsQuery.data.defaultProject) ??
        projects[0];
      if (preferred) setActiveProject(preferred.name);
    }
  }, [projectsQuery.data, projects, activeProject, activeConnection, setActiveProject]);

  const projectInfoQuery = useQuery({
    queryKey: ['project-info', activeConnectionId, activeProject],
    queryFn: () => api.getProjectInfo(activeConnectionId!, activeProject!),
    enabled: Boolean(activeConnectionId && activeProject),
    staleTime: 45_000,
  });

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  // Switch mobile view to note automatically when a tab opens
  useEffect(() => {
    if (activeTabId && activeView === 'explorer') {
      setMobilePanel('note');
    }
  }, [activeTabId, activeView]);

  const isReadOnly = Boolean(healthQuery.data?.capabilities?.isReadOnly);

  const handleCloseTab = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (
      tab?.dirty &&
      !window.confirm(t('shell.discardChanges', { title: tab.title }))
    ) {
      return;
    }
    closeTab(tabId);
  };

  const handleLogout = async () => {
    await api.logout();
    queryClient.clear();
    onLoggedOut();
  };

  const renderEmptyNoteHome = () => {
    const info = projectInfoQuery.data;
    return (
      <div className="h-full overflow-y-auto p-6 md:p-10 max-w-2xl mx-auto">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)]">
          {activeConnection?.name} · {activeProject}
        </div>
        <h1 className="text-[22px] font-semibold text-[var(--ink-primary)] mt-1 mb-2 tracking-[-0.02em]">
          {activeProject}
        </h1>
        <p className="text-[13px] text-[var(--ink-secondary)] m-0 leading-relaxed">
          {t('shell.homeIntro')}
        </p>

        {info && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--ink-secondary)] tabular-nums">
              <Badge tone="neutral">{t('shell.notesCount', { n: info.totalEntities })}</Badge>
              <Badge tone="neutral">{t('shell.observationsCount', { n: info.totalObservations })}</Badge>
              <Badge tone="neutral">{t('shell.relationsCount', { n: info.totalRelations })}</Badge>
              {info.semanticSearchEnabled && (
                <Badge tone="cobalt">
                  {t('shell.semanticEnabled', { model: info.embeddingModel || 'on' })}
                </Badge>
              )}
              {info.watchRunning !== null && (
                <Badge tone={info.watchRunning ? 'sage' : 'amber'}>
                  {t('shell.watcherStatus', {
                    status: info.watchRunning
                      ? t('shell.watcherActive')
                      : t('shell.watcherIdle'),
                  })}
                </Badge>
              )}
            </div>

            {info.mostConnectedEntities.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)] mb-2">
                  {t('shell.mostConnected')}
                </div>
                <div className="divide-y divide-[var(--hairline)] rounded-[6px] border border-[var(--hairline)] bg-[var(--parchment-elevated)]">
                  {info.mostConnectedEntities.slice(0, 6).map((hub) => (
                    <button
                      key={hub.permalink}
                      type="button"
                      onClick={() => {
                        if (activeConnectionId && activeProject) {
                          openNoteTab({
                            connectionId: activeConnectionId,
                            project: activeProject,
                            identifier: hub.permalink,
                            title: hub.title,
                          });
                        }
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[var(--parchment-hover)] cursor-pointer"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-[var(--vermilion)] shrink-0" />
                        <span className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                          {hub.title}
                        </span>
                      </div>
                      <span className="text-[11.5px] font-mono-code text-[var(--ink-tertiary)] shrink-0 tabular-nums">
                        {t('shell.linksCount', { n: hub.count })}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setActiveView('search')}>
            <Search className="w-3.5 h-3.5" />
            {t('nav.search')}
          </Button>
          <Button variant="secondary" onClick={() => setActiveView('graph')}>
            <GitBranch className="w-3.5 h-3.5" />
            {t('nav.graph')}
          </Button>
          <Button variant="secondary" onClick={() => setActiveView('schemas')}>
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('nav.schemas')}
          </Button>
          <Button variant="secondary" onClick={() => setActiveView('recent')}>
            <Activity className="w-3.5 h-3.5" />
            {t('nav.recent')}
          </Button>
        </div>
      </div>
    );
  };

  const renderMainView = () => {
    if (connectionsQuery.isLoading) {
      return (
        <div className="h-full flex items-center justify-center">
          <Spinner label={t('shell.loadingWorkspace')} />
        </div>
      );
    }

    if (activeView === 'connections' || !activeConnection) {
      return (
        <ConnectionsView connections={connections} authStatus={authStatus} />
      );
    }

    if (activeView === 'search') {
      return (
        <SearchView
          connectionId={activeConnection.id}
          activeProject={activeProject}
          projects={projects}
          projectInfo={projectInfoQuery.data}
        />
      );
    }

    if (activeView === 'recent') {
      return (
        <RecentActivityView
          connectionId={activeConnection.id}
          activeProject={activeProject}
          projects={projects}
        />
      );
    }

    if (!activeProject) {
      return (
        <EmptyState
          icon={<BookOpen className="w-9 h-9" />}
          title={
            projectsQuery.isLoading
              ? t('shell.loadingProjects')
              : t('shell.selectProjectTitle')
          }
          description={
            projectsQuery.isError
              ? projectsQuery.error instanceof Error
                ? projectsQuery.error.message
                : t('shell.selectProjectDesc')
              : t('shell.selectProjectDesc')
          }
          action={
            <Button
              variant="primary"
              onClick={() => setActiveView('connections')}
            >
              {t('shell.openConnections')}
            </Button>
          }
        />
      );
    }

    if (activeView === 'graph') {
      return (
        <GlobalGraphView
          connectionId={activeConnection.id}
          project={activeProject}
          onOpenNote={(identifier, title, filePath) =>
            openNoteTab({
              connectionId: activeConnection.id,
              project: activeProject,
              identifier,
              title,
              filePath,
            })
          }
        />
      );
    }

    if (activeView === 'schemas') {
      return (
        <SchemasView
          connectionId={activeConnection.id}
          project={activeProject}
          projectInfo={projectInfoQuery.data}
          isReadOnly={isReadOnly}
        />
      );
    }

    if (!activeTab) {
      return renderEmptyNoteHome();
    }

    return (
      <NoteWorkspace
        key={activeTab.id}
        connectionId={activeTab.connectionId}
        project={activeTab.project}
        tabId={activeTab.id}
        identifier={activeTab.identifier}
        isReadOnly={isReadOnly}
        onNoteLoaded={setLoadedNote}
      />
    );
  };

  const healthStatus = healthQuery.data?.status;
  const showDesktopInspector =
    activeView === 'explorer' &&
    Boolean(activeTab) &&
    rightInspectorOpen;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--parchment-canvas)] text-[var(--ink-primary)]">
      {/* DESKTOP TOP RIBBON (hidden on mobile) */}
      <header className="hidden md:flex items-center h-11 shrink-0 bg-[var(--parchment-rail)] border-b border-[var(--hairline)] px-3 gap-2.5 select-none">
        {/* Connection + Project Scope Pill */}
        <div className="flex items-center gap-1 shrink-0 h-8 px-2 rounded-lg bg-[var(--parchment-elevated)] border border-[var(--hairline)] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ml-0.5 ${
              healthStatus === 'connected'
                ? 'bg-[var(--sage)] shadow-[0_0_0_3px_var(--sage-soft)]'
                : healthStatus === 'error'
                  ? 'bg-[var(--crimson)]'
                  : 'bg-[var(--ink-muted)]'
            }`}
            title={
              healthStatus === 'connected'
                ? `Connected (${healthQuery.data?.capabilities?.serverVersion ?? 'MCP'})`
                : healthQuery.data?.error ?? 'Connection status'
            }
          />
          <Select
            aria-label={t('shell.serverConnection')}
            className="!h-6 text-[12px] font-medium bg-transparent border-transparent hover:bg-[var(--parchment-hover)] focus:ring-0 px-1.5 max-w-[140px]"
            value={activeConnectionId ?? ''}
            onChange={(e) => {
              const target = connections.find((c) => c.id === e.target.value);
              if (target) setActiveConnection(target.id, target.defaultProject);
            }}
          >
            {connections.length === 0 ? (
              <option value="">{t('shell.noServer')}</option>
            ) : (
              connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))
            )}
          </Select>

          <span className="text-[var(--ink-muted)] text-[11px]">/</span>

          <Select
            aria-label={t('shell.project')}
            className="!h-6 text-[12px] font-semibold bg-transparent border-transparent hover:bg-[var(--parchment-hover)] focus:ring-0 px-1.5 max-w-[140px]"
            value={activeProject ?? ''}
            disabled={projects.length === 0}
            onChange={(e) => setActiveProject(e.target.value || null)}
          >
            {projects.length === 0 ? (
              <option value="">{t('shell.noProject')}</option>
            ) : (
              projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.displayName || p.name}
                </option>
              ))
            )}
          </Select>

          {isReadOnly && <Badge tone="amber">{t('common.readOnly')}</Badge>}
        </div>

        {/* Multi-Tab Strip */}
        <div
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }}
          className="flex-1 h-full flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0"
        >
          {tabs.map((tab) => {
            const isCurrent =
              activeView === 'explorer' && tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    handleCloseTab(tab.id);
                  }
                }}
                title={`${tab.project} · ${tab.filePath || tab.identifier}`}
                className={`group shrink-0 flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] cursor-pointer max-w-[210px] border transition-all ${
                  isCurrent
                    ? 'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] border-[var(--hairline-strong)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] font-medium'
                    : 'bg-transparent text-[var(--ink-tertiary)] border-transparent hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab.conflict ? (
                  <AlertTriangle className="w-3 h-3 text-[var(--crimson)] shrink-0" />
                ) : tab.dirty ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--vermilion)] shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 opacity-60 shrink-0" />
                )}
                <span className="truncate">{tab.title}</span>
                {tab.project !== activeProject && (
                  <span className="text-[10px] font-mono-code text-[var(--ink-muted)] shrink-0">
                    {tab.project}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(tab.id);
                  }}
                  className="p-0.5 rounded-md opacity-0 group-hover:opacity-100 hover:bg-[var(--parchment-inset)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer transition-opacity"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--parchment-elevated)] border border-[var(--hairline)] shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--hairline-strong)] cursor-pointer transition-colors"
            title="⌘K"
          >
            <Command className="w-3.5 h-3.5 text-[var(--ink-tertiary)]" />
            <span>{t('shell.jump')}</span>
            <kbd className="font-mono-code text-[10px] text-[var(--ink-muted)] bg-[var(--parchment-inset)] px-1 py-0.2 rounded">⌘K</kbd>
          </button>

          <button
            type="button"
            onClick={toggleLeftSidebar}
            title={t('shell.toggleExplorer')}
            className={`w-8 h-8 flex items-center justify-center rounded-lg cursor-pointer transition-colors ${
              leftSidebarOpen
                ? 'text-[var(--ink-primary)] bg-[var(--parchment-hover)]'
                : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)]'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleRightInspector}
            title={t('shell.toggleInspector')}
            className={`w-8 h-8 flex items-center justify-center rounded-lg cursor-pointer transition-colors ${
              rightInspectorOpen
                ? 'text-[var(--ink-primary)] bg-[var(--parchment-hover)]'
                : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)]'
            }`}
          >
            <PanelRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleLocale}
            title={t('shell.switchLanguage')}
            aria-label={t('shell.switchLanguage')}
            className="h-8 px-2 rounded-lg font-mono-code text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)] cursor-pointer transition-colors"
          >
            {locale === 'zh' ? 'EN' : '中'}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'light' ? t('shell.switchToDark') : t('shell.switchToLight')}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)] cursor-pointer transition-colors"
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </button>

          {authStatus.required && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              title={t('shell.lockSession')}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--ink-tertiary)] hover:text-[var(--crimson)] hover:bg-[var(--parchment-hover)] cursor-pointer transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* MOBILE TOP BAR (< 768px) */}
      <header className="flex md:hidden items-center justify-between h-12 shrink-0 px-3 bg-[var(--parchment-rail)] border-b border-[var(--hairline)] gap-2">
        <button
          type="button"
          onClick={() => setMobileSheet('switcher')}
          className="flex items-center gap-1.5 min-w-0 h-9 px-2 rounded-[6px] bg-[var(--parchment-elevated)] border border-[var(--hairline)] text-left cursor-pointer"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              healthStatus === 'connected'
                ? 'bg-[var(--sage)]'
                : 'bg-[var(--ink-muted)]'
            }`}
          />
          <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] truncate max-w-[160px]">
            {activeProject || activeConnection?.name || t('shell.connect')}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-tertiary)] shrink-0" />
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleLocale}
            aria-label={t('shell.switchLanguage')}
            className="h-9 px-2 rounded-[6px] font-mono-code text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]"
          >
            {locale === 'zh' ? 'EN' : '中'}
          </button>
          {mobilePanel === 'note' && activeTab && (
            <button
              type="button"
              onClick={() => setMobileSheet('inspector')}
              aria-label="Open context inspector"
              className="w-10 h-10 flex items-center justify-center rounded-[6px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]"
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Quick search"
            className="w-10 h-10 flex items-center justify-center rounded-[6px] text-[var(--ink-secondary)] hover:bg-[var(--parchment-hover)]"
          >
            <Search className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* DESKTOP BODY (only mounted on desktop viewports) */}
      {isDesktop && (
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* 52px Activity Rail */}
        <nav
          aria-label="Primary workbench views"
          className="w-[52px] shrink-0 flex flex-col items-center py-2.5 gap-1.5 bg-[var(--parchment-rail)] border-r border-[var(--hairline)]"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            const label = t(item.labelKey);
            return (
              <button
                key={item.id}
                type="button"
                title={label}
                aria-label={label}
                onClick={() => setActiveView(item.id)}
                className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[var(--vermilion-soft)] text-[var(--vermilion)] shadow-[inset_0_0_0_1px_rgba(79,70,229,0.18)]'
                    : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)]'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
              </button>
            );
          })}
        </nav>

        {/* Left Explorer Drawer */}
        {leftSidebarOpen &&
          activeView === 'explorer' &&
          activeConnection &&
          activeProject && (
            <>
              <aside
                style={{ width: `${leftSidebarWidth}px` }}
                className="shrink-0 h-full overflow-hidden border-r border-[var(--hairline)]"
              >
                <FileExplorer
                  connectionId={activeConnection.id}
                  project={activeProject}
                  isReadOnly={isReadOnly}
                  activeFilePath={activeTab?.filePath ?? null}
                />
              </aside>
              <div
                role="separator"
                aria-orientation="vertical"
                onPointerDown={() => {
                  draggingRef.current = 'left';
                  document.body.style.cursor = 'col-resize';
                  document.body.style.userSelect = 'none';
                }}
                className="w-1 -ml-0.5 cursor-col-resize hover:bg-[var(--vermilion)]/40 transition-colors shrink-0 z-10"
              />
            </>
          )}

        {/* Central Workspace */}
        <main className="flex-1 min-w-0 h-full overflow-hidden bg-[var(--parchment-canvas)]">
          {renderMainView()}
        </main>

        {/* Right Context Inspector */}
        {showDesktopInspector && activeTab && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={() => {
                draggingRef.current = 'right';
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
              }}
              className="w-1 -mr-0.5 cursor-col-resize hover:bg-[var(--vermilion)]/40 transition-colors shrink-0 z-10"
            />
            <aside
              style={{ width: `${rightInspectorWidth}px` }}
              className="shrink-0 h-full overflow-hidden border-l border-[var(--hairline)] bg-[var(--parchment-rail)]"
            >
              <ContextInspector
                connectionId={activeTab.connectionId}
                project={activeTab.project}
                identifier={activeTab.filePath || activeTab.identifier}
                note={
                  loadedNote &&
                  (loadedNote.filePath === activeTab.filePath ||
                    loadedNote.permalink === activeTab.identifier)
                    ? loadedNote
                    : null
                }
                onNavigateNote={(targetId) =>
                  openNoteTab({
                    connectionId: activeTab.connectionId,
                    project: activeTab.project,
                    identifier: targetId,
                  })
                }
              />
            </aside>
          </>
        )}
      </div>
      )}

      {/* MOBILE DEDICATED TOUCH LAYOUT (only mounted on < 768px viewports) */}
      {!isDesktop && (
      <div className="flex flex-1 min-h-0 overflow-hidden flex-col">
        <div className="flex-1 min-h-0 overflow-hidden">
          {!activeConnection ? (
            <ConnectionsView connections={connections} authStatus={authStatus} />
          ) : mobilePanel === 'files' && activeProject ? (
            <FileExplorer
              connectionId={activeConnection.id}
              project={activeProject}
              isReadOnly={isReadOnly}
              activeFilePath={activeTab?.filePath ?? null}
            />
          ) : mobilePanel === 'search' ? (
            <SearchView
              connectionId={activeConnection.id}
              activeProject={activeProject}
              projects={projects}
              projectInfo={projectInfoQuery.data}
            />
          ) : mobilePanel === 'graph' && activeProject ? (
            <GlobalGraphView
              connectionId={activeConnection.id}
              project={activeProject}
              onOpenNote={(identifier, title, filePath) => {
                openNoteTab({
                  connectionId: activeConnection.id,
                  project: activeProject,
                  identifier,
                  title,
                  filePath,
                });
                setMobilePanel('note');
              }}
            />
          ) : mobilePanel === 'more' ? (
            <div className="h-full overflow-y-auto p-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant={activeView === 'schemas' ? 'primary' : 'secondary'}
                  size="md"
                  className="h-11"
                  onClick={() => setActiveView('schemas')}
                >
                  <ShieldCheck className="w-4 h-4" />
                  {t('nav.schemas')}
                </Button>
                <Button
                  variant={activeView === 'recent' ? 'primary' : 'secondary'}
                  size="md"
                  className="h-11"
                  onClick={() => setActiveView('recent')}
                >
                  <Activity className="w-4 h-4" />
                  {t('nav.recent')}
                </Button>
                <Button
                  variant={activeView === 'connections' ? 'primary' : 'secondary'}
                  size="md"
                  className="h-11"
                  onClick={() => setActiveView('connections')}
                >
                  <Server className="w-4 h-4" />
                  {t('nav.connections')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="h-11"
                  onClick={toggleTheme}
                >
                  {theme === 'light' ? (
                    <Moon className="w-4 h-4" />
                  ) : (
                    <Sun className="w-4 h-4" />
                  )}
                  {theme === 'light' ? t('shell.darkMode') : t('shell.lightMode')}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="h-11 col-span-2"
                  onClick={toggleLocale}
                >
                  <Languages className="w-4 h-4" />
                  {t('shell.switchLanguage')}
                </Button>
              </div>
              <div className="pt-2 border-t border-[var(--hairline)] min-h-[60vh]">
                {activeView === 'schemas' && activeProject ? (
                  <SchemasView
                    connectionId={activeConnection.id}
                    project={activeProject}
                    projectInfo={projectInfoQuery.data}
                    isReadOnly={isReadOnly}
                  />
                ) : activeView === 'recent' ? (
                  <RecentActivityView
                    connectionId={activeConnection.id}
                    activeProject={activeProject}
                    projects={projects}
                  />
                ) : (
                  <ConnectionsView
                    connections={connections}
                    authStatus={authStatus}
                  />
                )}
              </div>
            </div>
          ) : activeTab ? (
            <NoteWorkspace
              key={activeTab.id}
              connectionId={activeTab.connectionId}
              project={activeTab.project}
              tabId={activeTab.id}
              identifier={activeTab.identifier}
              isReadOnly={isReadOnly}
              onNoteLoaded={setLoadedNote}
            />
          ) : (
            renderEmptyNoteHome()
          )}
        </div>

        {/* Mobile Bottom Tab Bar */}
        <nav
          aria-label="Mobile navigation"
          className="h-14 shrink-0 grid grid-cols-5 bg-[var(--parchment-rail)] border-t border-[var(--hairline)]"
        >
          {(
            [
              { id: 'files', label: t('nav.explorerShort'), icon: FolderTree },
              { id: 'note', label: t('nav.noteShort'), icon: FileText },
              { id: 'search', label: t('nav.searchShort'), icon: Search },
              { id: 'graph', label: t('nav.graphShort'), icon: GitBranch },
              { id: 'more', label: t('nav.moreShort'), icon: Menu },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mobilePanel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMobilePanel(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                  active
                    ? 'text-[var(--vermilion)]'
                    : 'text-[var(--ink-tertiary)]'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Mobile Slide-Over Sheets */}
        {mobileSheet !== 'none' && (
          <div
            className="fixed inset-0 z-50 bg-black/50 flex flex-col justify-end"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setMobileSheet('none');
            }}
          >
            <div className="bg-[var(--parchment-elevated)] rounded-t-[12px] border-t border-[var(--hairline-strong)] max-h-[82vh] flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--hairline)]">
                <span className="font-semibold text-[14px]">
                  {mobileSheet === 'inspector'
                    ? t('shell.contextInspector')
                    : t('shell.switchServerProject')}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileSheet('none')}
                  className="p-1.5 rounded-[5px] text-[var(--ink-tertiary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                {mobileSheet === 'inspector' && activeTab ? (
                  <ContextInspector
                    connectionId={activeTab.connectionId}
                    project={activeTab.project}
                    identifier={activeTab.filePath || activeTab.identifier}
                    note={loadedNote}
                    onNavigateNote={(targetId) => {
                      openNoteTab({
                        connectionId: activeTab.connectionId,
                        project: activeTab.project,
                        identifier: targetId,
                      });
                      setMobileSheet('none');
                      setMobilePanel('note');
                    }}
                  />
                ) : (
                  <div className="p-4 space-y-4">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)] mb-1.5">
                        {t('shell.serverConnection')}
                      </div>
                      <div className="space-y-1.5">
                        {connections.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setActiveConnection(c.id, c.defaultProject)
                            }
                            className={`w-full text-left px-3 py-2.5 rounded-[6px] border ${
                              c.id === activeConnectionId
                                ? 'border-[var(--vermilion)] bg-[var(--vermilion-soft)]'
                                : 'border-[var(--hairline)] bg-[var(--parchment-rail)]'
                            }`}
                          >
                            <div className="font-medium text-[13px]">{c.name}</div>
                            <div className="font-mono-code text-[11px] text-[var(--ink-tertiary)] truncate">
                              {c.url}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                    {projects.length > 0 && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)] mb-1.5">
                          {t('shell.project')}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {projects.map((p) => (
                            <Button
                              key={p.name}
                              variant={
                                p.name === activeProject
                                  ? 'primary'
                                  : 'secondary'
                              }
                              size="md"
                              onClick={() => {
                                setActiveProject(p.name);
                                setMobileSheet('none');
                              }}
                            >
                              {p.displayName || p.name}
                            </Button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      <CommandPalette connections={connections} projects={projects} />
      <ToastStack />
    </div>
  );
}
