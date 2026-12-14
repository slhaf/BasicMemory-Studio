import type {
  BmProject,
  ConnectionHealth,
  DirectoryPage,
  DirectorySort,
  FrontmatterInventoryResponse,
  LocalGraphData,
  NoteChangeResult,
  NoteMetadataOnly,
  ProjectGraphBatch,
  ProjectInfoSummary,
  ProjectListResult,
  ReadNoteResult,
  RecentActivityResponse,
  SchemaDiffReport,
  SchemaInferReport,
  SchemaNoteSummary,
  SchemaValidationReport,
  SearchItemKind,
  SearchMode,
  SearchResponse,
  ServerCapabilities,
} from '@bms/shared';

export interface KnowledgeBackend {
  connectAndInspect(): Promise<ConnectionHealth>;
  getCapabilities(): Promise<ServerCapabilities>;
  listProjects(): Promise<ProjectListResult>;
  createProject(input: {
    name: string;
    path: string;
    setDefault?: boolean;
    workspace?: string;
  }): Promise<{ name: string; path: string; project?: BmProject }>;
  deleteProject(name: string, options?: { deleteNotes?: boolean }): Promise<void>;
  getProjectInfo(project: string): Promise<ProjectInfoSummary | null>;

  listDirectory(input: {
    project: string;
    path?: string;
    glob?: string;
    sort?: DirectorySort;
    page?: number;
    pageSize?: number;
  }): Promise<DirectoryPage>;

  findFiles(input: {
    project: string;
    path?: string;
    name?: string;
    depth?: number;
    page?: number;
    pageSize?: number;
  }): Promise<DirectoryPage>;

  findByFrontmatter(input: {
    project: string;
    path?: string;
    filters: Record<string, unknown>;
    fields?: string[];
    depth?: number;
    page?: number;
    pageSize?: number;
  }): Promise<FrontmatterInventoryResponse>;

  readNote(input: {
    project: string;
    identifier: string;
    includeFrontmatter?: boolean;
  }): Promise<ReadNoteResult>;

  readNoteMetadata(input: {
    project: string;
    identifier: string;
  }): Promise<NoteMetadataOnly>;

  writeNote(input: {
    project: string;
    identifier?: string;
    title?: string;
    directory?: string;
    content: string;
    noteType?: string;
    tags?: string[];
    metadata?: Record<string, unknown>;
    overwrite?: boolean;
    expectedChecksum?: string;
  }): Promise<NoteChangeResult>;

  editNote(input: {
    project: string;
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
  }): Promise<NoteChangeResult>;

  moveItem(input: {
    project: string;
    identifier?: string;
    path?: string;
    destination: string;
    destinationProject?: string;
    expectedChecksum?: string;
  }): Promise<NoteChangeResult>;

  deleteItem(input: {
    project: string;
    identifier?: string;
    path?: string;
    recursive?: boolean;
    expectedChecksum?: string;
  }): Promise<NoteChangeResult>;

  search(input: {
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
  }): Promise<SearchResponse>;

  getLocalGraph(input: {
    project: string;
    identifier: string;
    depth?: number;
    since?: string;
    maxRelated?: number;
  }): Promise<LocalGraphData>;

  getProjectGraphBatch(input: {
    project: string;
    nodesPage?: number;
    edgesPage?: number;
    pageSize?: number;
    path?: string;
  }): Promise<ProjectGraphBatch>;

  listSchemas(project: string): Promise<SchemaNoteSummary[]>;

  validateSchema(input: {
    project: string;
    noteType?: string;
    identifier?: string;
  }): Promise<SchemaValidationReport>;

  inferSchema(input: {
    project: string;
    noteType: string;
    threshold?: number;
  }): Promise<SchemaInferReport>;

  diffSchema(input: {
    project: string;
    noteType: string;
  }): Promise<SchemaDiffReport>;

  getRecentActivity(input: {
    project: string;
    since?: string;
    items?: SearchItemKind[];
    page?: number;
    pageSize?: number;
  }): Promise<RecentActivityResponse>;

  dispose(): Promise<void>;
}
