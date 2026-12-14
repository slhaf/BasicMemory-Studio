import {
  StudioError,
  extractHeadings,
  normalizeProjectRelativePath,
  parseFrontmatterObject,
  parseObservations,
  parsePicoschema,
  parseRelationsAndLinks,
  type BmProject,
  type ConnectionHealth,
  type ContextObservationItem,
  type DirectoryNode,
  type DirectoryPage,
  type DirectorySort,
  type FrontmatterInventoryItem,
  type FrontmatterInventoryResponse,
  type GraphEdge,
  type GraphNode,
  type LocalGraphData,
  type NoteChangeResult,
  type NoteDocument,
  type NoteMetadataOnly,
  type ProjectGraphBatch,
  type ProjectInfoSummary,
  type ProjectListResult,
  type ReadNoteResult,
  type RecentActivityItem,
  type RecentActivityResponse,
  type SchemaDiffReport,
  type SchemaEntityValidation,
  type SchemaInferReport,
  type SchemaNoteSummary,
  type SchemaValidationReport,
  type SearchItemKind,
  type SearchMode,
  type SearchResponse,
  type SearchResultItem,
  type ServerCapabilities,
} from '@bms/shared';
import type { KnowledgeBackend } from './backend-interface.js';
import { extractBinaryAttachment, unwrapToolJson } from './envelope.js';
import { McpSessionManager, type McpSessionOptions } from './mcp-session.js';

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNullableString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function mapDirectoryNode(raw: unknown): DirectoryNode {
  const obj = asRecord(raw);
  return {
    name: asString(obj['name']),
    filePath: asNullableString(obj['file_path']),
    directoryPath: asString(obj['directory_path'], '/'),
    type: obj['type'] === 'directory' ? 'directory' : 'file',
    title: asNullableString(obj['title']),
    permalink: asNullableString(obj['permalink']),
    externalId: asNullableString(obj['external_id']),
    entityId: asNullableNumber(obj['entity_id']),
    noteType: asNullableString(obj['note_type']),
    contentType: asNullableString(obj['content_type']),
    updatedAt: asNullableString(obj['updated_at']),
  };
}

function classifyScoreKind(
  mode: SearchMode | undefined,
  score: number,
  hasMatchedChunk: boolean,
  hasQuery: boolean,
): 'hybrid' | 'semantic' | 'bm25' | 'none' {
  if (!hasQuery) return 'none';
  if (mode === 'permalink') return 'none';
  if (score === 0 && !hasMatchedChunk) return 'none';
  if (mode === 'semantic') return 'semantic';
  if (mode === 'text' || mode === 'title') return 'bm25';
  if (mode === 'hybrid') return 'hybrid';
  if (score < 0) return 'bm25';
  if (score === 0) return 'none';
  return 'hybrid';
}

export class McpKnowledgeBackend implements KnowledgeBackend {
  private readonly session: McpSessionManager;

  constructor(options: McpSessionOptions) {
    this.session = new McpSessionManager(options);
  }

  async connectAndInspect(): Promise<ConnectionHealth> {
    const started = Date.now();
    try {
      const capabilities = await this.session.inspectCapabilities(true);
      return {
        status: 'connected',
        latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
        capabilities,
      };
    } catch (err) {
      return {
        status: 'error',
        latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getCapabilities(): Promise<ServerCapabilities> {
    return this.session.inspectCapabilities(false);
  }

  async listProjects(): Promise<ProjectListResult> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_project_list', { output_format: 'json' }),
    );
    const projects: BmProject[] = asArray(raw['projects']).map((item) => {
      const p = asRecord(item);
      return {
        name: asString(p['name']),
        externalId: asNullableString(p['external_id']),
        id: asNullableNumber(p['id']),
        path: asString(p['path']),
        source: asString(p['source'], 'local'),
        isDefault: asBool(p['is_default']),
        isPrivate: asBool(p['is_private']),
        displayName: asNullableString(p['display_name']),
        workspaceName: asNullableString(p['workspace_name']),
        workspaceSlug: asNullableString(p['workspace_slug']),
        qualifiedName: asNullableString(p['qualified_name']),
      };
    });
    return {
      projects,
      defaultProject: asNullableString(raw['default_project']),
      constrainedProject: asNullableString(raw['constrained_project']),
    };
  }

  async createProject(input: {
    name: string;
    path: string;
    setDefault?: boolean;
    workspace?: string;
  }): Promise<{ name: string; path: string; project?: BmProject }> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool(
        'bm_project_create',
        {
          name: input.name,
          path: input.path,
          set_default: input.setDefault ?? false,
          workspace: input.workspace,
          output_format: 'json',
        },
        { retryOn404: false },
      ),
    );
    return {
      name: asString(raw['name'], input.name),
      path: asString(raw['path'], input.path),
    };
  }

  async deleteProject(
    name: string,
    options?: { deleteNotes?: boolean },
  ): Promise<void> {
    const caps = await this.getCapabilities();
    if (!caps.canDeleteProject) {
      throw new StudioError({
        code: 'UNSUPPORTED',
        message:
          'This Basic Memory server does not expose bm_project_delete (enable BASIC_MEMORY_ENABLE_PROJECT_DELETE=true on the server to allow project deletion).',
      });
    }
    unwrapToolJson(
      await this.session.callTool(
        'bm_project_delete',
        {
          name,
          delete_notes: options?.deleteNotes ?? false,
          output_format: 'json',
        },
        { retryOn404: false },
      ),
    );
  }

  async getProjectInfo(project: string): Promise<ProjectInfoSummary | null> {
    const res = await this.session.readResource(
      `memory://local/${encodeURIComponent(project)}/info`,
    );
    if (!res) return null;
    try {
      const parsed = asRecord(JSON.parse(res.text));
      const stats = asRecord(parsed['statistics']);
      const system = asRecord(parsed['system']);
      const watch = asRecord(system['watch_status']);
      const emb = asRecord(parsed['embedding_status']);

      const toCountMap = (rawMap: unknown): Record<string, number> => {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(asRecord(rawMap))) {
          if (typeof v === 'number') out[k] = v;
        }
        return out;
      };

      const mostConnected = asArray(stats['most_connected_entities']).map((e) => {
        const obj = asRecord(e);
        return {
          title: asString(obj['title']),
          permalink: asString(obj['permalink']),
          count: asNumber(obj['relation_count'] ?? obj['count'], 0),
        };
      });

      return {
        project,
        totalEntities: asNumber(stats['total_entities'], 0),
        totalObservations: asNumber(stats['total_observations'], 0),
        totalRelations: asNumber(stats['total_relations'], 0),
        totalUnresolvedRelations: asNumber(
          stats['total_unresolved_relations'],
          0,
        ),
        noteTypes: toCountMap(stats['note_types']),
        observationCategories: toCountMap(stats['observation_categories']),
        relationTypes: toCountMap(stats['relation_types']),
        isolatedEntities: asNumber(stats['isolated_entities'], 0),
        mostConnectedEntities: mostConnected,
        semanticSearchEnabled: asBool(emb['semantic_search_enabled'], false),
        embeddingModel: asNullableString(emb['embedding_model']),
        watchRunning:
          typeof watch['running'] === 'boolean' ? watch['running'] : null,
        systemVersion: asNullableString(system['version']),
      };
    } catch {
      return null;
    }
  }

  async listDirectory(input: {
    project: string;
    path?: string;
    glob?: string;
    sort?: DirectorySort;
    page?: number;
    pageSize?: number;
  }): Promise<DirectoryPage> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_list', {
        project: input.project,
        path: input.path ?? '/',
        glob: input.glob,
        sort: input.sort,
        page: input.page ?? 1,
        page_size: input.pageSize ?? 50,
        output_format: 'json',
      }),
    );

    return {
      nodes: asArray(raw['nodes']).map(mapDirectoryNode),
      page: asNumber(raw['page'], input.page ?? 1),
      pageSize: asNumber(raw['page_size'], input.pageSize ?? 50),
      total: asNumber(raw['total'], 0),
      hasMore: asBool(raw['has_more'], false),
    };
  }

  async findFiles(input: {
    project: string;
    path?: string;
    name?: string;
    depth?: number;
    page?: number;
    pageSize?: number;
  }): Promise<DirectoryPage> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_find', {
        project: input.project,
        path: input.path ?? '/',
        name: input.name,
        depth: input.depth ?? 10,
        page: input.page ?? 1,
        page_size: input.pageSize ?? 50,
        output_format: 'json',
      }),
    );

    return {
      nodes: asArray(raw['nodes']).map(mapDirectoryNode),
      page: asNumber(raw['page'], input.page ?? 1),
      pageSize: asNumber(raw['page_size'], input.pageSize ?? 50),
      total: asNumber(raw['total'], 0),
      hasMore: asBool(raw['has_more'], false),
    };
  }

  async findByFrontmatter(input: {
    project: string;
    path?: string;
    filters: Record<string, unknown>;
    fields?: string[];
    depth?: number;
    page?: number;
    pageSize?: number;
  }): Promise<FrontmatterInventoryResponse> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_find', {
        project: input.project,
        path: input.path ?? '/',
        filters: input.filters,
        fields: input.fields,
        depth: input.depth ?? 10,
        page: input.page ?? 1,
        page_size: input.pageSize ?? 50,
        output_format: 'json',
      }),
    );

    const results: FrontmatterInventoryItem[] = asArray(raw['results']).map(
      (item) => {
        const obj = asRecord(item);
        return {
          title: asString(obj['title']),
          permalink: asString(obj['permalink']),
          filePath: normalizeProjectRelativePath(
            asString(obj['file_path']),
            input.project,
          ),
          externalId: asNullableString(obj['external_id']),
          updatedAt: asNullableString(obj['updated_at']),
          fields: asRecord(obj['fields']),
        };
      },
    );

    return {
      results,
      currentPage: asNumber(raw['current_page'], input.page ?? 1),
      pageSize: asNumber(raw['page_size'], input.pageSize ?? 50),
      total: asNumber(raw['total'], results.length),
      totalIsExact: asBool(raw['total_is_exact'], false),
      hasMore: asBool(raw['has_more'], false),
    };
  }

  async readNote(input: {
    project: string;
    identifier: string;
    includeFrontmatter?: boolean;
  }): Promise<ReadNoteResult> {
    const rawResult = await this.session.callTool('bm_read', {
      project: input.project,
      identifier: input.identifier,
      include_frontmatter: input.includeFrontmatter ?? true,
      include_content: true,
      output_format: 'json',
    });

    if (rawResult.isError) {
      unwrapToolJson(rawResult);
    }

    const binary = extractBinaryAttachment(rawResult, input.identifier);
    if (binary) {
      return {
        ...binary,
        filePath: normalizeProjectRelativePath(binary.filePath, input.project),
      };
    }

    const data = unwrapToolJson<Record<string, unknown>>(rawResult);
    const content = asString(data['content']);
    const rawFilePath = asString(data['file_path'], input.identifier);
    const filePath = normalizeProjectRelativePath(rawFilePath, input.project);
    const frontmatterFromServer = asRecord(data['frontmatter']);
    const frontmatter =
      Object.keys(frontmatterFromServer).length > 0
        ? frontmatterFromServer
        : parseFrontmatterObject(content);
    const isMarkdown =
      /\.m(d|arkdown)$/i.test(filePath) ||
      Object.keys(frontmatter).length > 0 ||
      Boolean(data['permalink']);

    const doc: NoteDocument = {
      kind: isMarkdown ? 'markdown' : 'text',
      title: asString(data['title'], filePath),
      permalink: asString(data['permalink']),
      filePath,
      content,
      frontmatter,
      checksum: asString(data['checksum']),
      updatedAt: asNullableString(data['updated_at']),
      observations: isMarkdown ? parseObservations(content) : [],
      relations: isMarkdown ? parseRelationsAndLinks(content) : [],
      headings: isMarkdown ? extractHeadings(content) : [],
    };
    return doc;
  }

  async readNoteMetadata(input: {
    project: string;
    identifier: string;
  }): Promise<NoteMetadataOnly> {
    const data = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_read', {
        project: input.project,
        identifier: input.identifier,
        include_content: false,
        output_format: 'json',
      }),
    );

    return {
      title: asString(data['title']),
      permalink: asString(data['permalink']),
      filePath: normalizeProjectRelativePath(
        asString(data['file_path'], input.identifier),
        input.project,
      ),
      checksum: asString(data['checksum']),
      updatedAt: asNullableString(data['updated_at']),
    };
  }

  async writeNote(input: {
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
  }): Promise<NoteChangeResult> {
    const data = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool(
        'bm_write',
        {
          project: input.project,
          identifier: input.identifier,
          title: input.title,
          directory: input.directory,
          content: input.content,
          note_type: input.noteType,
          tags: input.tags,
          metadata: input.metadata,
          overwrite: input.expectedChecksum ? true : input.overwrite,
          expected_checksum: input.expectedChecksum,
          output_format: 'json',
        },
        { retryOn404: Boolean(input.expectedChecksum) },
      ),
    );

    const actionRaw = asString(data['action'], 'updated');
    const action =
      actionRaw === 'created' ||
      actionRaw === 'updated' ||
      actionRaw === 'edited'
        ? actionRaw
        : 'updated';

    return {
      action,
      title: asNullableString(data['title']),
      permalink: asNullableString(data['permalink']),
      filePath: normalizeProjectRelativePath(
        asString(data['file_path'], input.identifier ?? ''),
        input.project,
      ),
      checksum: asNullableString(data['checksum']),
    };
  }

  async editNote(input: {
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
  }): Promise<NoteChangeResult> {
    const data = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool(
        'bm_edit',
        {
          project: input.project,
          identifier: input.identifier,
          command: input.command,
          content: input.content,
          section: input.section,
          find_text: input.findText,
          expected_replacements: input.expectedReplacements,
          replace_subsections: input.replaceSubsections,
          metadata: input.metadata,
          expected_checksum: input.expectedChecksum,
          output_format: 'json',
        },
        { retryOn404: Boolean(input.expectedChecksum) },
      ),
    );

    return {
      action: 'edited',
      title: asNullableString(data['title']),
      permalink: asNullableString(data['permalink']),
      filePath: normalizeProjectRelativePath(
        asString(data['file_path'], input.identifier),
        input.project,
      ),
      checksum: asNullableString(data['checksum']),
    };
  }

  async moveItem(input: {
    project: string;
    identifier?: string;
    path?: string;
    destination: string;
    destinationProject?: string;
    expectedChecksum?: string;
  }): Promise<NoteChangeResult> {
    const data = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool(
        'bm_move',
        {
          project: input.project,
          identifier: input.identifier,
          path: input.path,
          destination: input.destination,
          destination_project: input.destinationProject,
          expected_checksum: input.expectedChecksum,
          output_format: 'json',
        },
        { retryOn404: Boolean(input.expectedChecksum) },
      ),
    );

    const targetProject = input.destinationProject ?? input.project;
    return {
      action: 'moved',
      title: asNullableString(data['title']),
      permalink: asNullableString(data['permalink']),
      filePath: normalizeProjectRelativePath(
        asString(data['file_path'], input.destination),
        targetProject,
      ),
      checksum: asNullableString(data['checksum']),
      previousFilePath: asNullableString(data['previous_file_path']),
    };
  }

  async deleteItem(input: {
    project: string;
    identifier?: string;
    path?: string;
    recursive?: boolean;
    expectedChecksum?: string;
  }): Promise<NoteChangeResult> {
    const data = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool(
        'bm_delete',
        {
          project: input.project,
          identifier: input.identifier,
          path: input.path,
          recursive: input.recursive,
          expected_checksum: input.expectedChecksum,
          output_format: 'json',
        },
        { retryOn404: Boolean(input.expectedChecksum) },
      ),
    );

    return {
      action: 'deleted',
      title: asNullableString(data['title']),
      permalink: asNullableString(data['permalink']),
      filePath: asString(
        data['file_path'],
        input.identifier ?? input.path ?? '',
      ),
      checksum: null,
    };
  }

  async search(input: {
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
  }): Promise<SearchResponse> {
    const trimmedQuery = input.query?.trim() || undefined;
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_search', {
        project: input.allProjects || input.projects?.length ? undefined : input.project,
        projects: input.projects?.length ? input.projects : undefined,
        all_projects: input.allProjects ? true : undefined,
        query: trimmedQuery,
        mode: input.mode,
        filters:
          input.filters && Object.keys(input.filters).length > 0
            ? input.filters
            : undefined,
        note_types: input.noteTypes?.length ? input.noteTypes : undefined,
        items: input.items?.length ? input.items : undefined,
        categories: input.categories?.length ? input.categories : undefined,
        since: input.since || undefined,
        path: input.path || undefined,
        lines: trimmedQuery && input.lines !== undefined ? input.lines : undefined,
        min_similarity: input.minSimilarity,
        compact: input.compact ?? false,
        page: input.page ?? 1,
        page_size: input.pageSize ?? 20,
        output_format: 'json',
      }),
    );

    const isMultiProject = Boolean(input.allProjects || input.projects?.length);

    const results: SearchResultItem[] = asArray(raw['results']).map((item) => {
      const obj = asRecord(item);
      const meta = asRecord(obj['metadata']);
      const projectName = asNullableString(obj['project']) ?? (input.project ?? null);
      const rawPath = asString(obj['file_path']);
      const normalizedPath =
        projectName && isMultiProject
          ? normalizeProjectRelativePath(rawPath, projectName)
          : rawPath;
      const rawKind = asString(obj['type'], 'entity');
      const kind: 'entity' | 'observation' | 'relation' =
        rawKind === 'observation'
          ? 'observation'
          : rawKind === 'relation'
            ? 'relation'
            : 'entity';
      const score = asNumber(obj['score'], 0);
      const matchedChunk = asNullableString(obj['matched_chunk']);

      const rawWindows = asArray(obj['windows']);
      const windows =
        rawWindows.length > 0
          ? rawWindows.map((w) => {
              const win = asRecord(w);
              return {
                startLine: asNumber(win['start_line'], 1),
                endLine: asNumber(win['end_line'], 1),
                matchLines: asArray(win['match_lines']).map((n) => asNumber(n, 1)),
                content: asString(win['content']),
              };
            })
          : undefined;

      const rawTags = meta['tags'];
      const tags = Array.isArray(rawTags)
        ? rawTags.map((t) => String(t))
        : [];

      return {
        kind,
        title: asString(obj['title']),
        score,
        scoreKind: classifyScoreKind(
          input.mode,
          score,
          Boolean(matchedChunk),
          Boolean(trimmedQuery),
        ),
        permalink: asString(obj['permalink']),
        filePath: normalizedPath,
        project: projectName,
        externalId: asNullableString(obj['external_id']),
        entityId: asNullableNumber(obj['entity_id']),
        content: asNullableString(obj['content']),
        matchedChunk,
        updatedAt: asNullableString(obj['updated_at']),
        noteType: asNullableString(meta['note_type']),
        category: asNullableString(obj['category']),
        tags,
        fromEntity: asNullableString(obj['from_entity']),
        toEntity: asNullableString(obj['to_entity']),
        relationType: asNullableString(obj['relation_type']),
        ...(windows ? { windows } : {}),
        ...(typeof obj['match_count'] === 'number'
          ? { matchCount: obj['match_count'] }
          : {}),
      };
    });

    return {
      results,
      currentPage: asNumber(raw['current_page'], input.page ?? 1),
      pageSize: asNumber(raw['page_size'], input.pageSize ?? 20),
      total: asNumber(raw['total'], results.length),
      totalIsExact: asBool(raw['total_is_exact'], false),
      hasMore: asBool(raw['has_more'], false),
    };
  }

  async getLocalGraph(input: {
    project: string;
    identifier: string;
    depth?: number;
    since?: string;
    maxRelated?: number;
  }): Promise<LocalGraphData> {
    const depth = Math.min(Math.max(input.depth ?? 1, 1), 5);
    const maxRelated = Math.min(Math.max(input.maxRelated ?? 100, 1), 100);
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_context', {
        project: input.project,
        identifier: input.identifier,
        depth,
        since: input.since ?? '365d',
        max_related: maxRelated,
        compact: false,
        page: 1,
        page_size: 20,
        output_format: 'json',
      }),
    );

    const nodesById = new Map<string, GraphNode>();
    const idByEntityId = new Map<number, string>();
    const idByTitle = new Map<string, string>();
    const edgesByKey = new Map<string, GraphEdge>();
    const observations: ContextObservationItem[] = [];
    let centerId = '';

    const upsertNode = (node: GraphNode) => {
      const existing = nodesById.get(node.id);
      if (!existing || (!existing.resolved && node.resolved)) {
        nodesById.set(node.id, { ...existing, ...node });
      } else if (existing.depth === undefined && node.depth !== undefined) {
        nodesById.set(node.id, { ...existing, depth: node.depth });
      }
      if (node.entityId !== null) idByEntityId.set(node.entityId, node.id);
      if (node.title) idByTitle.set(node.title, node.id);
    };

    const items = asArray(raw['results']);
    const pendingRelations: Array<Record<string, unknown>> = [];

    for (const entry of items) {
      const e = asRecord(entry);
      const primary = asRecord(e['primary_result']);
      const primaryPermalink = asString(primary['permalink']);
      const primaryEntityId = asNullableNumber(primary['entity_id']);
      const primaryId =
        primaryPermalink ||
        (primaryEntityId !== null ? `entity:${primaryEntityId}` : asString(primary['title']));

      if (primaryId) {
        if (!centerId) centerId = primaryId;
        upsertNode({
          id: primaryId,
          title: asString(primary['title'], primaryId),
          permalink: primaryPermalink,
          filePath: primary['file_path']
            ? normalizeProjectRelativePath(asString(primary['file_path']), input.project)
            : null,
          noteType: 'note',
          externalId: asNullableString(primary['external_id']),
          entityId: primaryEntityId,
          updatedAt: asNullableString(primary['updated_at']),
          resolved: true,
          depth: 0,
        });
      }

      for (const obsRaw of asArray(e['observations'])) {
        const obs = asRecord(obsRaw);
        observations.push({
          category: asNullableString(obs['category']),
          content: asString(obs['content']),
          permalink: asString(obs['permalink']),
          createdAt: asNullableString(obs['created_at']),
        });
      }

      for (const relRaw of asArray(e['related_results'])) {
        const rel = asRecord(relRaw);
        if (rel['type'] === 'entity') {
          const permalink = asString(rel['permalink']);
          const entityId = asNullableNumber(rel['entity_id']);
          const nodeId =
            permalink ||
            (entityId !== null ? `entity:${entityId}` : asString(rel['title']));
          if (nodeId) {
            upsertNode({
              id: nodeId,
              title: asString(rel['title'], nodeId),
              permalink,
              filePath: rel['file_path']
                ? normalizeProjectRelativePath(asString(rel['file_path']), input.project)
                : null,
              noteType: 'note',
              externalId: asNullableString(rel['external_id']),
              entityId,
              updatedAt: asNullableString(rel['updated_at']),
              resolved: true,
              depth: 1,
            });
          }
        } else if (rel['type'] === 'relation') {
          pendingRelations.push(rel);
        }
      }
    }

    for (const rel of pendingRelations) {
      const fromEntityId = asNullableNumber(rel['from_entity_id']);
      const toEntityId = asNullableNumber(rel['to_entity_id']);
      const fromTitle = asString(rel['from_entity']);
      const toTitle = asString(rel['to_entity'] ?? rel['to_name']);
      const relationType = asString(rel['relation_type'], 'links_to');

      const sourceId =
        (fromEntityId !== null ? idByEntityId.get(fromEntityId) : undefined) ??
        idByTitle.get(fromTitle) ??
        (fromEntityId !== null ? `entity:${fromEntityId}` : `unresolved:${fromTitle}`);

      if (!nodesById.has(sourceId) && fromTitle) {
        upsertNode({
          id: sourceId,
          title: fromTitle,
          permalink: '',
          filePath: rel['file_path']
            ? normalizeProjectRelativePath(asString(rel['file_path']), input.project)
            : null,
          noteType: 'note',
          externalId: asNullableString(rel['from_entity_external_id']),
          entityId: fromEntityId,
          updatedAt: null,
          resolved: fromEntityId !== null,
          depth: 1,
        });
      }

      const targetResolved = toEntityId !== null;
      const targetId =
        (toEntityId !== null ? idByEntityId.get(toEntityId) : undefined) ??
        idByTitle.get(toTitle) ??
        (toEntityId !== null ? `entity:${toEntityId}` : `unresolved:${toTitle}`);

      if (!nodesById.has(targetId) && toTitle) {
        upsertNode({
          id: targetId,
          title: toTitle,
          permalink: '',
          filePath: null,
          noteType: targetResolved ? 'note' : 'unresolved',
          externalId: asNullableString(rel['to_entity_external_id']),
          entityId: toEntityId,
          updatedAt: null,
          resolved: targetResolved,
          depth: 1,
        });
      }

      const edgeKey = `${sourceId}->${relationType}->${targetId}`;
      if (!edgesByKey.has(edgeKey) && sourceId && targetId) {
        edgesByKey.set(edgeKey, {
          id: edgeKey,
          source: sourceId,
          target: targetId,
          relationType,
          resolved: targetResolved,
        });
      }
    }

    const meta = asRecord(raw['metadata']);
    const relatedCount = asNumber(meta['related_count'], 0);
    return {
      centerId,
      nodes: Array.from(nodesById.values()),
      edges: Array.from(edgesByKey.values()),
      observations,
      metadata: {
        depth: asNumber(meta['depth'], depth),
        relatedCount,
        totalRelations: asNumber(meta['total_relations'], edgesByKey.size),
        totalObservations: asNumber(meta['total_observations'], observations.length),
        truncated: relatedCount >= maxRelated,
      },
    };
  }

  async getProjectGraphBatch(input: {
    project: string;
    nodesPage?: number;
    edgesPage?: number;
    pageSize?: number;
    path?: string;
  }): Promise<ProjectGraphBatch> {
    const pageSize = Math.min(Math.max(input.pageSize ?? 100, 1), 100);
    const nodesPage = input.nodesPage ?? 1;
    const edgesPage = input.edgesPage ?? 1;

    const [filesRes, edgesRes] = await Promise.all([
      nodesPage > 0
        ? this.findFiles({
            project: input.project,
            path: input.path ?? '/',
            depth: 10,
            page: nodesPage,
            pageSize,
          })
        : Promise.resolve({
            nodes: [],
            page: 0,
            pageSize,
            total: 0,
            hasMore: false,
          }),
      edgesPage > 0
        ? this.search({
            project: input.project,
            path: input.path,
            items: ['relation'],
            page: edgesPage,
            pageSize,
          })
        : Promise.resolve({
            results: [],
            currentPage: 0,
            pageSize,
            total: 0,
            totalIsExact: false,
            hasMore: false,
          }),
    ]);

    const nodes: GraphNode[] = filesRes.nodes
      .filter((n) => n.type === 'file')
      .map((n) => ({
        id: n.permalink ?? n.filePath ?? n.name,
        title: n.title ?? n.name,
        permalink: n.permalink ?? '',
        filePath: n.filePath,
        noteType: n.noteType ?? 'note',
        externalId: n.externalId,
        entityId: n.entityId,
        updatedAt: n.updatedAt,
        resolved: true,
      }));

    const edges: GraphEdge[] = [];
    for (const r of edgesRes.results) {
      if (r.kind !== 'relation') continue;
      const source = r.fromEntity ?? '';
      const target = r.toEntity ?? '';
      if (!source || !target) continue;
      const relationType = r.relationType ?? 'links_to';
      const resolved = target.includes('/') || !target.startsWith('unresolved:');
      edges.push({
        id: `${source}->${relationType}->${target}`,
        source,
        target,
        relationType,
        resolved,
      });
    }

    return {
      nodes,
      edges,
      nodesPage,
      nodesHasMore: filesRes.hasMore,
      edgesPage,
      edgesHasMore: edgesRes.hasMore,
      totalNodesKnown: filesRes.total,
    };
  }

  async listSchemas(project: string): Promise<SchemaNoteSummary[]> {
    const found = await this.findByFrontmatter({
      project,
      filters: { type: 'schema' },
      fields: ['title', 'entity', 'type', 'version'],
      page: 1,
      pageSize: 100,
    });

    const summaries = await Promise.all(
      found.results.map(async (item): Promise<SchemaNoteSummary> => {
        try {
          const note = await this.readNote({
            project,
            identifier: item.filePath || item.permalink,
          });
          if (note.kind === 'markdown' || note.kind === 'text') {
            const fm = note.frontmatter;
            const settings = asRecord(fm['settings']);
            return {
              title: note.title || item.title,
              entity: asString(fm['entity'], item.title),
              permalink: note.permalink || item.permalink,
              filePath: note.filePath || item.filePath,
              version: fm['version'] !== undefined ? String(fm['version']) : null,
              validationMode: asString(settings['validation'], 'warn'),
              updatedAt: item.updatedAt,
              fields: parsePicoschema(fm),
            };
          }
        } catch {
          // Fall back to inventory metadata if individual read fails
        }

        return {
          title: item.title,
          entity: asString(item.fields['entity'], item.title),
          permalink: item.permalink,
          filePath: item.filePath,
          version:
            item.fields['version'] !== undefined
              ? String(item.fields['version'])
              : null,
          validationMode: 'warn',
          updatedAt: item.updatedAt,
          fields: [],
        };
      }),
    );

    return summaries.sort((a, b) => a.entity.localeCompare(b.entity));
  }

  async validateSchema(input: {
    project: string;
    noteType?: string;
    identifier?: string;
  }): Promise<SchemaValidationReport> {
    try {
      const raw = unwrapToolJson<Record<string, unknown>>(
        await this.session.callTool('bm_schema_validate', {
          project: input.project,
          note_type: input.noteType,
          identifier: input.identifier,
          output_format: 'json',
        }),
      );

      const results: SchemaEntityValidation[] = asArray(raw['results']).map(
        (entry) => {
          const r = asRecord(entry);
          const unmatchedObs: Record<string, number> = {};
          for (const [k, v] of Object.entries(
            asRecord(r['unmatched_observations']),
          )) {
            if (typeof v === 'number') unmatchedObs[k] = v;
          }
          return {
            noteIdentifier: asString(r['note_identifier']),
            schemaEntity: asString(r['schema_entity']),
            passed: asBool(r['passed'], false),
            fieldResults: asArray(r['field_results']).map((fr) => {
              const f = asRecord(fr);
              return {
                fieldName: asString(f['field_name']),
                fieldType: asString(f['field_type']),
                required: asBool(f['required'], false),
                status: asString(f['status']),
                values: asArray(f['values']),
                message: asNullableString(f['message']),
              };
            }),
            unmatchedObservations: unmatchedObs,
            unmatchedRelations: asArray(r['unmatched_relations']).map(String),
            warnings: asArray(r['warnings']).map(String),
            errors: asArray(r['errors']).map(String),
          };
        },
      );

      const typeSummaries = asArray(raw['type_summaries']).map((ts) => {
        const s = asRecord(ts);
        return {
          noteType: asString(s['note_type']),
          totalNotes: asNumber(s['total_notes'] ?? s['total_entities'], 0),
          validCount: asNumber(s['valid_count'], 0),
          warningCount: asNumber(s['warning_count'], 0),
          errorCount: asNumber(s['error_count'], 0),
        };
      });

      return {
        noteType: asNullableString(raw['note_type']),
        totalNotes: asNumber(raw['total_notes'] ?? raw['total_entities'], results.length),
        validCount: asNumber(raw['valid_count'], 0),
        warningCount: asNumber(raw['warning_count'], 0),
        errorCount: asNumber(raw['error_count'], 0),
        results,
        typeSummaries,
        hasSchemas: true,
      };
    } catch (err) {
      if (err instanceof StudioError && err.code === 'NOT_FOUND') {
        return {
          noteType: input.noteType ?? null,
          totalNotes: 0,
          validCount: 0,
          warningCount: 0,
          errorCount: 0,
          results: [],
          typeSummaries: [],
          hasSchemas: false,
        };
      }
      throw err;
    }
  }

  async inferSchema(input: {
    project: string;
    noteType: string;
    threshold?: number;
  }): Promise<SchemaInferReport> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_schema_infer', {
        project: input.project,
        note_type: input.noteType,
        threshold: input.threshold ?? 0.25,
        output_format: 'json',
      }),
    );

    return {
      noteType: asString(raw['note_type'], input.noteType),
      notesAnalyzed: asNumber(raw['notes_analyzed'], 0),
      fieldFrequencies: asArray(raw['field_frequencies']).map((item) => {
        const f = asRecord(item);
        return {
          name: asString(f['name']),
          source: asString(f['source'], 'observation'),
          count: asNumber(f['count'], 0),
          total: asNumber(f['total'], 0),
          percentage: asNumber(f['percentage'], 0),
          sampleValues: asArray(f['sample_values']).map(String),
          isArray: asBool(f['is_array'], false),
          targetType: asNullableString(f['target_type']),
        };
      }),
      suggestedSchema: asRecord(raw['suggested_schema']),
      suggestedRequired: asArray(raw['suggested_required']).map(String),
      suggestedOptional: asArray(raw['suggested_optional']).map(String),
      excluded: asArray(raw['excluded']).map(String),
    };
  }

  async diffSchema(input: {
    project: string;
    noteType: string;
  }): Promise<SchemaDiffReport> {
    try {
      const raw = unwrapToolJson<Record<string, unknown>>(
        await this.session.callTool('bm_schema_diff', {
          project: input.project,
          note_type: input.noteType,
          output_format: 'json',
        }),
      );

      const mapFields = (list: unknown) =>
        asArray(list).map((item) => {
          const f = asRecord(item);
          return {
            name: asString(f['name']),
            source: asString(f['source'], 'observation'),
            count: asNumber(f['count'], 0),
            total: asNumber(f['total'], 0),
            percentage: asNumber(f['percentage'], 0),
          };
        });

      return {
        noteType: asString(raw['note_type'], input.noteType),
        schemaFound: asBool(raw['schema_found'], true),
        newFields: mapFields(raw['new_fields']),
        droppedFields: mapFields(raw['dropped_fields']),
        cardinalityChanges: asArray(raw['cardinality_changes']).map(String),
        notesCompared: asNumber(raw['notes_compared'], 0),
      };
    } catch (err) {
      if (err instanceof StudioError && err.code === 'NOT_FOUND') {
        return {
          noteType: input.noteType,
          schemaFound: false,
          newFields: [],
          droppedFields: [],
          cardinalityChanges: [],
          notesCompared: 0,
        };
      }
      throw err;
    }
  }

  async getRecentActivity(input: {
    project: string;
    since?: string;
    items?: SearchItemKind[];
    page?: number;
    pageSize?: number;
  }): Promise<RecentActivityResponse> {
    const raw = unwrapToolJson<Record<string, unknown>>(
      await this.session.callTool('bm_recent', {
        project: input.project,
        since: input.since ?? '7d',
        items: input.items?.length ? input.items : undefined,
        page: input.page ?? 1,
        page_size: input.pageSize ?? 25,
        output_format: 'json',
      }),
    );

    const results: RecentActivityItem[] = asArray(raw['results']).map((item) => {
      const obj = asRecord(item);
      const rawType = asString(obj['type'], 'entity');
      const kind: 'entity' | 'observation' | 'relation' =
        rawType === 'observation'
          ? 'observation'
          : rawType === 'relation'
            ? 'relation'
            : 'entity';
      return {
        kind,
        title: asString(obj['title']),
        permalink: asString(obj['permalink']),
        filePath: normalizeProjectRelativePath(
          asString(obj['file_path']),
          input.project,
        ),
        createdAt: asNullableString(obj['created_at']),
        category: asNullableString(obj['category']),
        content: asNullableString(obj['content']),
        relationType: asNullableString(obj['relation_type']),
        fromEntity: asNullableString(obj['from_entity']),
        toEntity: asNullableString(obj['to_entity']),
      };
    });

    return {
      results,
      page: asNumber(raw['page'], input.page ?? 1),
      pageSize: asNumber(raw['page_size'], input.pageSize ?? 25),
      hasMore: asBool(raw['has_more'], false),
    };
  }

  async dispose(): Promise<void> {
    await this.session.dispose();
  }
}
