import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ActivityView =
  | 'explorer'
  | 'search'
  | 'graph'
  | 'schemas'
  | 'recent'
  | 'connections';

export type EditorMode = 'read' | 'split' | 'source';
export type ThemeMode = 'light' | 'dark';
export type Locale = 'zh' | 'en';

function detectDefaultLocale(): Locale {
  if (typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language)) {
    return 'zh';
  }
  return 'en';
}

export interface OpenNoteTab {
  id: string;
  connectionId: string;
  project: string;
  identifier: string;
  title: string;
  filePath?: string;
  dirty?: boolean;
  conflict?: boolean;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

interface WorkbenchState {
  theme: ThemeMode;
  locale: Locale;
  activeConnectionId: string | null;
  activeProject: string | null;
  activeView: ActivityView;
  leftSidebarOpen: boolean;
  leftSidebarWidth: number;
  rightInspectorOpen: boolean;
  rightInspectorWidth: number;
  editorMode: EditorMode;
  tabs: OpenNoteTab[];
  activeTabId: string | null;
  unsavedDrafts: Record<string, string>;
  virtualFolders: Record<string, string[]>;
  commandPaletteOpen: boolean;
  mobileSheet: 'none' | 'inspector' | 'switcher';
  toasts: ToastMessage[];

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setActiveConnection: (connId: string | null, defaultProject?: string | null) => void;
  setActiveProject: (project: string | null) => void;
  setActiveView: (view: ActivityView) => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarWidth: (width: number) => void;
  toggleRightInspector: () => void;
  setRightInspectorWidth: (width: number) => void;
  setEditorMode: (mode: EditorMode) => void;
  openNoteTab: (params: {
    connectionId: string;
    project: string;
    identifier: string;
    title?: string;
    filePath?: string;
  }) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string | null) => void;
  updateTabMeta: (
    tabId: string,
    patch: Partial<Pick<OpenNoteTab, 'title' | 'filePath' | 'identifier' | 'dirty' | 'conflict'>>,
  ) => void;
  setDraft: (tabId: string, content: string) => void;
  clearDraft: (tabId: string) => void;
  addVirtualFolder: (scopeKey: string, folderPath: string) => void;
  removeVirtualFolder: (scopeKey: string, folderPath: string) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setMobileSheet: (sheet: 'none' | 'inspector' | 'switcher') => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export function makeTabId(
  connectionId: string,
  project: string,
  identifier: string,
): string {
  return `${connectionId}::${project}::${identifier.replace(/^\/+/, '')}`;
}

export function makeScopeKey(connectionId: string, project: string): string {
  return `${connectionId}::${project}`;
}

export const useWorkbenchStore = create<WorkbenchState>()(
  persist(
    (set, get) => ({
      theme: 'light',
      locale: detectDefaultLocale(),
      activeConnectionId: null,
      activeProject: null,
      activeView: 'explorer',
      leftSidebarOpen: true,
      leftSidebarWidth: 268,
      rightInspectorOpen: true,
      rightInspectorWidth: 308,
      editorMode: 'read',
      tabs: [],
      activeTabId: null,
      unsavedDrafts: {},
      virtualFolders: {},
      commandPaletteOpen: false,
      mobileSheet: 'none',
      toasts: [],

      setTheme: (theme) => set({ theme }),
      toggleTheme: () =>
        set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
      setLocale: (locale) => set({ locale }),
      toggleLocale: () =>
        set((s) => ({ locale: s.locale === 'zh' ? 'en' : 'zh' })),

      setActiveConnection: (connId, defaultProject) =>
        set((s) => ({
          activeConnectionId: connId,
          activeProject:
            connId === s.activeConnectionId
              ? s.activeProject
              : (defaultProject ?? null),
        })),

      setActiveProject: (project) => set({ activeProject: project }),

      setActiveView: (view) =>
        set((s) => ({
          activeView: view,
          leftSidebarOpen: view === 'explorer' ? true : s.leftSidebarOpen,
        })),

      toggleLeftSidebar: () =>
        set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
      setLeftSidebarWidth: (width) =>
        set({ leftSidebarWidth: Math.min(Math.max(width, 200), 460) }),

      toggleRightInspector: () =>
        set((s) => ({ rightInspectorOpen: !s.rightInspectorOpen })),
      setRightInspectorWidth: (width) =>
        set({ rightInspectorWidth: Math.min(Math.max(width, 240), 520) }),

      setEditorMode: (mode) => set({ editorMode: mode }),

      openNoteTab: ({ connectionId, project, identifier, title, filePath }) => {
        const cleanId = identifier.replace(/^memory:\/\//, '').replace(/^\/+/, '');
        const existing = get().tabs.find(
          (t) =>
            t.connectionId === connectionId &&
            t.project === project &&
            (t.identifier === cleanId ||
              (filePath && t.filePath === filePath)),
        );
        if (existing) {
          set({
            activeConnectionId: connectionId,
            activeProject: project,
            activeTabId: existing.id,
            activeView: 'explorer',
          });
          return;
        }
        const id = makeTabId(connectionId, project, cleanId);
        const tab: OpenNoteTab = {
          id,
          connectionId,
          project,
          identifier: cleanId,
          title: title || cleanId.split('/').pop() || cleanId,
          filePath,
          dirty: false,
          conflict: false,
        };
        set((s) => ({
          activeConnectionId: connectionId,
          activeProject: project,
          tabs: [...s.tabs, tab],
          activeTabId: id,
          activeView: 'explorer',
        }));
      },

      closeTab: (tabId) =>
        set((s) => {
          const idx = s.tabs.findIndex((t) => t.id === tabId);
          if (idx === -1) return s;
          const nextTabs = s.tabs.filter((t) => t.id !== tabId);
          let nextActive = s.activeTabId;
          if (s.activeTabId === tabId) {
            nextActive =
              nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null;
          }
          const { [tabId]: _removed, ...restDrafts } = s.unsavedDrafts;
          return { tabs: nextTabs, activeTabId: nextActive, unsavedDrafts: restDrafts };
        }),

      setActiveTab: (tabId) =>
        set((s) => {
          const tab = s.tabs.find((t) => t.id === tabId);
          return {
            activeTabId: tabId,
            activeView: tab ? 'explorer' : s.activeView,
            ...(tab
              ? {
                  activeConnectionId: tab.connectionId,
                  activeProject: tab.project,
                }
              : {}),
          };
        }),

      updateTabMeta: (tabId, patch) =>
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)),
        })),

      setDraft: (tabId, content) =>
        set((s) => ({
          unsavedDrafts: { ...s.unsavedDrafts, [tabId]: content },
        })),

      clearDraft: (tabId) =>
        set((s) => {
          if (!(tabId in s.unsavedDrafts)) return s;
          const { [tabId]: _removed, ...rest } = s.unsavedDrafts;
          return { unsavedDrafts: rest };
        }),

      addVirtualFolder: (scopeKey, folderPath) =>
        set((s) => {
          const clean = folderPath.replace(/^\/+|\/+$/g, '');
          if (!clean) return s;
          const prev = s.virtualFolders[scopeKey] ?? [];
          if (prev.includes(clean)) return s;
          return {
            virtualFolders: {
              ...s.virtualFolders,
              [scopeKey]: [...prev, clean].sort(),
            },
          };
        }),

      removeVirtualFolder: (scopeKey, folderPath) =>
        set((s) => {
          const clean = folderPath.replace(/^\/+|\/+$/g, '');
          const prev = s.virtualFolders[scopeKey] ?? [];
          return {
            virtualFolders: {
              ...s.virtualFolders,
              [scopeKey]: prev.filter(
                (p) => p !== clean && !p.startsWith(`${clean}/`),
              ),
            },
          };
        }),

      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      setMobileSheet: (sheet) => set({ mobileSheet: sheet }),

      pushToast: (toast) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }));
        setTimeout(() => {
          get().dismissToast(id);
        }, 5000);
      },

      dismissToast: (id) =>
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: 'bms-workbench-v1',
      partialize: (state) => ({
        theme: state.theme,
        locale: state.locale,
        activeConnectionId: state.activeConnectionId,
        activeProject: state.activeProject,
        leftSidebarOpen: state.leftSidebarOpen,
        leftSidebarWidth: state.leftSidebarWidth,
        rightInspectorOpen: state.rightInspectorOpen,
        rightInspectorWidth: state.rightInspectorWidth,
        editorMode: state.editorMode,
        tabs: state.tabs.map((t) => ({ ...t, dirty: false, conflict: false })),
        activeTabId: state.activeTabId,
        virtualFolders: state.virtualFolders,
      }),
    },
  ),
);
