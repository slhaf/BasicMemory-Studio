import type {
  ConnectionAuth,
  ConnectionHealth,
  ConnectionInput,
  DirectoryPage,
  DirectorySort,
  FrontmatterInventoryResponse,
  LocalGraphData,
  NoteChangeResult,
  NoteDocument,
  NoteMetadataOnly,
  ProjectGraphBatch,
  ProjectInfoSummary,
  ProjectListResult,
  PublicConnectionProfile,
  RecentActivityResponse,
  SchemaDiffReport,
  SchemaInferReport,
  SchemaNoteSummary,
  SchemaValidationReport,
  SearchItemKind,
  SearchMode,
  SearchResponse,
  StudioErrorPayload,
} from '@bms/shared';

export interface AttachmentNoteSummary {
  kind: 'image' | 'binary';
  filePath: string;
  mimeType: string;
  checksum: string | null;
  sizeBytes: number;
  attachmentUrl: string;
  inlinePreviewSafe: boolean;
}

export type NoteFetchResponse = NoteDocument | AttachmentNoteSummary;

export interface AuthStatusResponse {
  required: boolean;
  authenticated: boolean;
  isLoopback: boolean;
  exposedWithoutAuth: boolean;
}

export class ApiClientError extends Error {
  readonly code: StudioErrorPayload['code'];
  readonly status: number;
  readonly tryInstead?: string;
  readonly currentChecksum?: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, payload: StudioErrorPayload) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = payload.code;
    this.tryInstead = payload.tryInstead;
    this.currentChecksum = payload.currentChecksum;
    this.details = payload.details;
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    let payload: StudioErrorPayload = {
      code: 'INTERNAL_ERROR',
      message: `HTTP ${res.status}`,
    };
    try {
      const json = (await res.json()) as { error?: StudioErrorPayload };
      if (json.error && typeof json.error.message === 'string') {
        payload = json.error;
      }
    } catch {
      // Non-JSON error body
    }
    throw new ApiClientError(res.status, payload);
  }

  return (await res.json()) as T;
}

function enc(segment: string): string {
  return encodeURIComponent(segment);
}

export const api = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),
  login: (token: string) =>
    requestJson<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  logout: () =>
    requestJson<{ authenticated: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  listConnections: async () => {
    const res = await requestJson<{ connections: PublicConnectionProfile[] }>(
      '/api/connections',
    );
    return res.connections;
  },
  createConnection: async (input: ConnectionInput) => {
    const res = await requestJson<{ connection: PublicConnectionProfile }>(
      '/api/connections',
      { method: 'POST', body: JSON.stringify(input) },
    );
    return res.connection;
  },
  updateConnection: async (id: string, input: ConnectionInput) => {
    const res = await requestJson<{ connection: PublicConnectionProfile }>(
      `/api/connections/${enc(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
    );
    return res.connection;
  },
  deleteConnection: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/connections/${enc(id)}`, {
      method: 'DELETE',
    }),
  testConnection: async (id: string) => {
    const res = await requestJson<{ health: ConnectionHealth }>(
      `/api/connections/${enc(id)}/test`,
      { method: 'POST' },
    );
    return res.health;
  },
  testDraftConnection: async (input: {
    url: string;
    auth: ConnectionAuth;
    timeoutMs: number;
  }) => {
    const res = await requestJson<{ health: ConnectionHealth }>(
      '/api/connections/test-draft',
      { method: 'POST', body: JSON.stringify(input) },
    );
    return res.health;
  },

  listProjects: (connId: string) =>
    requestJson<ProjectListResult>(`/api/connections/${enc(connId)}/projects`),
  createProject: (
    connId: string,
    input: { name: string; path: string; setDefault?: boolean; workspace?: string },
  ) =>
    requestJson<{ name: string; path: string }>(
      `/api/connections/${enc(connId)}/projects`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  deleteProject: (connId: string, project: string, deleteNotes = false) =>
    requestJson<{ deleted: boolean }>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}?deleteNotes=${deleteNotes}`,
      { method: 'DELETE' },
    ),
  getProjectInfo: async (connId: string, project: string) => {
    const res = await requestJson<{ info: ProjectInfoSummary | null }>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/info`,
    );
    return res.info;
  },

  listDirectory: (
    connId: string,
    project: string,
    params: {
      path?: string;
      glob?: string;
      sort?: DirectorySort;
      page?: number;
      pageSize?: number;
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.path) q.set('path', params.path);
    if (params.glob) q.set('glob', params.glob);
    if (params.sort) q.set('sort', params.sort);
    if (params.page) q.set('page', String(params.page));
    if (params.pageSize) q.set('pageSize', String(params.pageSize));
    return requestJson<DirectoryPage>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/tree?${q.toString()}`,
    );
  },

  findFiles: (
    connId: string,
    project: string,
    params: {
      path?: string;
      name?: string;
      depth?: number;
      page?: number;
      pageSize?: number;
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.path) q.set('path', params.path);
    if (params.name) q.set('name', params.name);
    if (params.depth) q.set('depth', String(params.depth));
    if (params.page) q.set('page', String(params.page));
    if (params.pageSize) q.set('pageSize', String(params.pageSize));
    return requestJson<DirectoryPage>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/files?${q.toString()}`,
    );
  },

  findInventory: (
    connId: string,
    project: string,
    body: {
      path?: string;
      filters: Record<string, unknown>;
      fields?: string[];
      depth?: number;
      page?: number;
      pageSize?: number;
    },
  ) =>
    requestJson<FrontmatterInventoryResponse>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/inventory`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  readNote: (connId: string, project: string, identifier: string) =>
    requestJson<NoteFetchResponse>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/note?identifier=${enc(identifier)}`,
    ),

  readNoteMetadata: (connId: string, project: string, identifier: string) =>
    requestJson<NoteMetadataOnly>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/note/meta?identifier=${enc(identifier)}`,
    ),

  writeNote: (
    connId: string,
    project: string,
    body: {
      identifier?: string;
      title?: string;
      directory?: string;
      content: string;
      noteType?: string;
      tags?: string[];
      metadata?: Record<string, unknown>;
      overwrite?: boolean;
      expectedChecksum?: string;
    },
  ) =>
    requestJson<NoteChangeResult>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/note`,
      { method: 'PUT', body: JSON.stringify(body) },
    ),

  editNote: (
    connId: string,
    project: string,
    body: {
      identifier: string;
      command:
        | 'append'
        | 'prepend'
        | 'find_replace'
        | 'replace_section'
        | 'insert_before_section'
        | 'insert_after_section'
        | 'set_metadata';
      content?: string;
      section?: string;
      findText?: string;
      expectedReplacements?: number;
      replaceSubsections?: boolean;
      metadata?: Record<string, unknown>;
      expectedChecksum?: string;
    },
  ) =>
    requestJson<NoteChangeResult>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/note`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),

  moveItem: (
    connId: string,
    project: string,
    body: {
      identifier?: string;
      path?: string;
      destination: string;
      destinationProject?: string;
      expectedChecksum?: string;
    },
  ) =>
    requestJson<NoteChangeResult>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/move`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  deleteItem: (
    connId: string,
    project: string,
    body: {
      identifier?: string;
      path?: string;
      recursive?: boolean;
      expectedChecksum?: string;
    },
  ) =>
    requestJson<NoteChangeResult>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/item`,
      { method: 'DELETE', body: JSON.stringify(body) },
    ),

  search: (
    connId: string,
    body: {
      project?: string;
      projects?: string[];
      allProjects?: boolean;
      query?: string;
      mode?: SearchMode;
      filters?: Record<string, unknown>;
      noteTypes?: string[];
      items?: SearchItemKind[];
      categories?: string[];
      since?: string;
      path?: string;
      lines?: number;
      minSimilarity?: number;
      compact?: boolean;
      page?: number;
      pageSize?: number;
    },
  ) =>
    requestJson<SearchResponse>(`/api/connections/${enc(connId)}/search`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getLocalGraph: (
    connId: string,
    project: string,
    params: {
      identifier: string;
      depth?: number;
      since?: string;
      maxRelated?: number;
    },
  ) => {
    const q = new URLSearchParams({ identifier: params.identifier });
    if (params.depth) q.set('depth', String(params.depth));
    if (params.since) q.set('since', params.since);
    if (params.maxRelated) q.set('maxRelated', String(params.maxRelated));
    return requestJson<LocalGraphData>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/graph/local?${q.toString()}`,
    );
  },

  getProjectGraphBatch: (
    connId: string,
    project: string,
    params: {
      nodesPage?: number;
      edgesPage?: number;
      pageSize?: number;
      path?: string;
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.nodesPage !== undefined)
      q.set('nodesPage', String(params.nodesPage));
    if (params.edgesPage !== undefined)
      q.set('edgesPage', String(params.edgesPage));
    if (params.pageSize) q.set('pageSize', String(params.pageSize));
    if (params.path) q.set('path', params.path);
    return requestJson<ProjectGraphBatch>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/graph/project?${q.toString()}`,
    );
  },

  listSchemas: async (connId: string, project: string) => {
    const res = await requestJson<{ schemas: SchemaNoteSummary[] }>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/schemas`,
    );
    return res.schemas;
  },

  validateSchema: (
    connId: string,
    project: string,
    body: { noteType?: string; identifier?: string } = {},
  ) =>
    requestJson<SchemaValidationReport>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/schemas/validate`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  inferSchema: (
    connId: string,
    project: string,
    body: { noteType: string; threshold?: number },
  ) =>
    requestJson<SchemaInferReport>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/schemas/infer`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  diffSchema: (
    connId: string,
    project: string,
    body: { noteType: string },
  ) =>
    requestJson<SchemaDiffReport>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/schemas/diff`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  getRecentActivity: (
    connId: string,
    project: string,
    params: {
      since?: string;
      items?: SearchItemKind[];
      page?: number;
      pageSize?: number;
    } = {},
  ) => {
    const q = new URLSearchParams();
    if (params.since) q.set('since', params.since);
    if (params.items?.length) q.set('items', params.items.join(','));
    if (params.page) q.set('page', String(params.page));
    if (params.pageSize) q.set('pageSize', String(params.pageSize));
    return requestJson<RecentActivityResponse>(
      `/api/connections/${enc(connId)}/projects/${enc(project)}/recent?${q.toString()}`,
    );
  },
};
