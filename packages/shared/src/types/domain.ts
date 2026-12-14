import { z } from 'zod';

export const ConnectionAuthSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('bearer'), token: z.string().min(1) }),
  z.object({
    kind: z.literal('basic'),
    username: z.string().min(1),
    password: z.string(),
  }),
  z.object({
    kind: z.literal('headers'),
    headers: z.record(z.string().min(1), z.string()),
  }),
]);

export type ConnectionAuth = z.infer<typeof ConnectionAuthSchema>;

export const PublicConnectionAuthSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none'), configured: z.literal(false) }),
  z.object({
    kind: z.literal('bearer'),
    configured: z.boolean(),
    preview: z.string().optional(),
  }),
  z.object({
    kind: z.literal('basic'),
    configured: z.boolean(),
    username: z.string(),
  }),
  z.object({
    kind: z.literal('headers'),
    configured: z.boolean(),
    headerNames: z.array(z.string()),
  }),
]);

export type PublicConnectionAuth = z.infer<typeof PublicConnectionAuthSchema>;

export function isSafeMcpEndpointUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    // Block cloud link-local metadata ranges while allowing loopback and LAN self-hosting
    if (host.startsWith('169.254.') || host.startsWith('fe80:') || host === 'fd00:ec2::254') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const ConnectionInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  url: z
    .string()
    .trim()
    .url()
    .refine(isSafeMcpEndpointUrl, {
      message:
        'URL must be http(s):// without embedded credentials or link-local metadata hosts',
    }),
  auth: ConnectionAuthSchema.default({ kind: 'none' }),
  keepExistingAuth: z.boolean().optional(),
  defaultProject: z.string().trim().min(1).optional().nullable(),
  timeoutMs: z.number().int().min(1000).max(120000).default(20000),
});

export type ConnectionInput = z.infer<typeof ConnectionInputSchema>;

export interface ServerCapabilities {
  serverName: string;
  serverVersion: string;
  protocolVersion: string;
  availableTools: string[];
  isReadOnly: boolean;
  canDeleteProject: boolean;
  supportsVersions: boolean;
  supportsProjectInfoResource: boolean;
}

export interface ConnectionHealth {
  status: 'connected' | 'error' | 'untested';
  latencyMs?: number;
  checkedAt?: string;
  error?: string;
  capabilities?: ServerCapabilities;
}

export interface PublicConnectionProfile {
  id: string;
  name: string;
  url: string;
  auth: PublicConnectionAuth;
  defaultProject: string | null;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  health?: ConnectionHealth;
}

export interface BmProject {
  name: string;
  externalId: string | null;
  id: number | null;
  path: string;
  source: string;
  isDefault: boolean;
  isPrivate: boolean;
  displayName: string | null;
  workspaceName: string | null;
  workspaceSlug: string | null;
  qualifiedName: string | null;
}

export interface ProjectListResult {
  projects: BmProject[];
  defaultProject: string | null;
  constrainedProject: string | null;
}

export type DirectorySort =
  | 'title_asc'
  | 'title_desc'
  | 'updated_asc'
  | 'updated_desc';

export interface DirectoryNode {
  name: string;
  filePath: string | null;
  directoryPath: string;
  type: 'directory' | 'file';
  title: string | null;
  permalink: string | null;
  externalId: string | null;
  entityId: number | null;
  noteType: string | null;
  contentType: string | null;
  updatedAt: string | null;
}

export interface DirectoryPage {
  nodes: DirectoryNode[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface ParsedObservation {
  line: number;
  raw: string;
  category: string | null;
  content: string;
  tags: string[];
  effective: string | null;
  context: string | null;
}

export interface ParsedRelation {
  line: number;
  raw: string;
  relationType: string;
  target: string;
  alias: string | null;
  context: string | null;
  isExplicit: boolean;
}

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
  slug: string;
}

export interface NoteDocument {
  kind: 'markdown' | 'text';
  title: string;
  permalink: string;
  filePath: string;
  content: string;
  frontmatter: Record<string, unknown>;
  checksum: string;
  updatedAt: string | null;
  observations: ParsedObservation[];
  relations: ParsedRelation[];
  headings: HeadingItem[];
}

export interface NoteMetadataOnly {
  title: string;
  permalink: string;
  filePath: string;
  checksum: string;
  updatedAt: string | null;
}

export interface BinaryAttachment {
  kind: 'image' | 'binary';
  filePath: string;
  mimeType: string;
  checksum: string | null;
  sizeBytes: number;
  base64Data: string;
}

export type ReadNoteResult = NoteDocument | BinaryAttachment;

export interface NoteChangeResult {
  action: 'created' | 'updated' | 'edited' | 'moved' | 'deleted';
  title: string | null;
  permalink: string | null;
  filePath: string;
  checksum: string | null;
  previousFilePath?: string | null;
}

export type SearchMode = 'hybrid' | 'text' | 'semantic' | 'title' | 'permalink';
export type SearchItemKind = 'note' | 'observation' | 'relation';

export interface SearchMatchWindow {
  startLine: number;
  endLine: number;
  matchLines: number[];
  content: string;
}

export interface SearchResultItem {
  kind: 'entity' | 'observation' | 'relation';
  title: string;
  score: number;
  scoreKind: 'hybrid' | 'semantic' | 'bm25' | 'none';
  permalink: string;
  filePath: string;
  project: string | null;
  externalId: string | null;
  entityId: number | null;
  content: string | null;
  matchedChunk: string | null;
  updatedAt: string | null;
  noteType: string | null;
  category: string | null;
  tags: string[];
  fromEntity: string | null;
  toEntity: string | null;
  relationType: string | null;
  windows?: SearchMatchWindow[];
  matchCount?: number;
}

export interface SearchResponse {
  results: SearchResultItem[];
  currentPage: number;
  pageSize: number;
  total: number;
  totalIsExact: boolean;
  hasMore: boolean;
}

export interface FrontmatterInventoryItem {
  title: string;
  permalink: string;
  filePath: string;
  externalId: string | null;
  updatedAt: string | null;
  fields: Record<string, unknown>;
}

export interface FrontmatterInventoryResponse {
  results: FrontmatterInventoryItem[];
  currentPage: number;
  pageSize: number;
  total: number;
  totalIsExact: boolean;
  hasMore: boolean;
}

export interface GraphNode {
  id: string;
  title: string;
  permalink: string;
  filePath: string | null;
  noteType: string;
  externalId: string | null;
  entityId: number | null;
  updatedAt: string | null;
  resolved: boolean;
  depth?: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relationType: string;
  resolved: boolean;
}

export interface ContextObservationItem {
  category: string | null;
  content: string;
  permalink: string;
  createdAt: string | null;
}

export interface LocalGraphData {
  centerId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  observations: ContextObservationItem[];
  metadata: {
    depth: number;
    relatedCount: number;
    totalRelations: number;
    totalObservations: number;
    truncated: boolean;
  };
}

export interface ProjectGraphBatch {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodesPage: number;
  nodesHasMore: boolean;
  edgesPage: number;
  edgesHasMore: boolean;
  totalNodesKnown: number;
}

export interface SchemaFieldDef {
  name: string;
  rawSpec: string;
  type: string;
  required: boolean;
  isArray: boolean;
  isEnum: boolean;
  isRelation: boolean;
  enumValues: string[];
  description: string;
}

export interface SchemaNoteSummary {
  title: string;
  entity: string;
  permalink: string;
  filePath: string;
  version: string | null;
  validationMode: string;
  updatedAt: string | null;
  fields: SchemaFieldDef[];
}

export interface SchemaFieldValidation {
  fieldName: string;
  fieldType: string;
  required: boolean;
  status: string;
  values: unknown[];
  message?: string | null;
}

export interface SchemaEntityValidation {
  noteIdentifier: string;
  schemaEntity: string;
  passed: boolean;
  fieldResults: SchemaFieldValidation[];
  unmatchedObservations: Record<string, number>;
  unmatchedRelations: string[];
  warnings: string[];
  errors: string[];
}

export interface SchemaTypeSummary {
  noteType: string;
  totalNotes: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
}

export interface SchemaValidationReport {
  noteType: string | null;
  totalNotes: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  results: SchemaEntityValidation[];
  typeSummaries: SchemaTypeSummary[];
  hasSchemas: boolean;
}

export interface SchemaInferField {
  name: string;
  source: 'frontmatter' | 'observation' | 'relation' | string;
  count: number;
  total: number;
  percentage: number;
  sampleValues: string[];
  isArray: boolean;
  targetType?: string | null;
}

export interface SchemaInferReport {
  noteType: string;
  notesAnalyzed: number;
  fieldFrequencies: SchemaInferField[];
  suggestedSchema: Record<string, unknown>;
  suggestedRequired: string[];
  suggestedOptional: string[];
  excluded: string[];
}

export interface SchemaDiffField {
  name: string;
  source: string;
  count: number;
  total: number;
  percentage: number;
}

export interface SchemaDiffReport {
  noteType: string;
  schemaFound: boolean;
  newFields: SchemaDiffField[];
  droppedFields: SchemaDiffField[];
  cardinalityChanges: string[];
  notesCompared: number;
}

export interface RecentActivityItem {
  kind: 'entity' | 'observation' | 'relation';
  title: string;
  permalink: string;
  filePath: string;
  createdAt: string | null;
  category?: string | null;
  content?: string | null;
  relationType?: string | null;
  fromEntity?: string | null;
  toEntity?: string | null;
}

export interface RecentActivityResponse {
  results: RecentActivityItem[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface ProjectInfoSummary {
  project: string;
  totalEntities: number;
  totalObservations: number;
  totalRelations: number;
  totalUnresolvedRelations: number;
  noteTypes: Record<string, number>;
  observationCategories: Record<string, number>;
  relationTypes: Record<string, number>;
  isolatedEntities: number;
  mostConnectedEntities: Array<{ title: string; permalink: string; count: number }>;
  semanticSearchEnabled: boolean;
  embeddingModel: string | null;
  watchRunning: boolean | null;
  systemVersion: string | null;
}
