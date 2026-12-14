import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { ZodError, z } from 'zod';
import {
  ConnectionAuthSchema,
  ConnectionInputSchema,
  StudioError,
  isSafeMcpEndpointUrl,
  type DirectorySort,
} from '@bms/shared';
import type { ServerConfig } from './config.js';
import {
  loadOrCreateMasterKey,
  signAccessSessionCookie,
  timingSafeStringEqual,
  verifyAccessSessionCookie,
} from './security/crypto.js';
import {
  BackendPool,
  type BackendFactory,
} from './services/backend-pool.js';
import { ConnectionStore } from './storage/connection-store.js';

const ACCESS_COOKIE_NAME = 'bms_session';
const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const CreateProjectBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  path: z.string().trim().min(1).max(500),
  setDefault: z.boolean().optional(),
  workspace: z.string().trim().min(1).optional(),
});

const WriteNoteBodySchema = z.object({
  identifier: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).optional(),
  directory: z.string().trim().optional(),
  content: z.string(),
  noteType: z.string().trim().min(1).optional(),
  tags: z.array(z.string()).optional(),
  metadata: z.record(z.unknown()).optional(),
  overwrite: z.boolean().optional(),
  expectedChecksum: z.string().trim().min(1).optional(),
});

const EditNoteBodySchema = z.object({
  identifier: z.string().trim().min(1),
  command: z.enum([
    'append',
    'prepend',
    'find_replace',
    'replace_section',
    'insert_before_section',
    'insert_after_section',
    'set_metadata',
  ]),
  content: z.string().optional(),
  section: z.string().optional(),
  findText: z.string().optional(),
  expectedReplacements: z.number().int().min(1).optional(),
  replaceSubsections: z.boolean().optional(),
  metadata: z.record(z.unknown()).optional(),
  expectedChecksum: z.string().trim().min(1).optional(),
});

const MoveItemBodySchema = z
  .object({
    identifier: z.string().trim().min(1).optional(),
    path: z.string().trim().min(1).optional(),
    destination: z.string().trim().min(1),
    destinationProject: z.string().trim().min(1).optional(),
    expectedChecksum: z.string().trim().min(1).optional(),
  })
  .refine((v) => Boolean(v.identifier) !== Boolean(v.path), {
    message: 'Provide exactly one of identifier (note) or path (directory)',
  });

const DeleteItemBodySchema = z
  .object({
    identifier: z.string().trim().min(1).optional(),
    path: z.string().trim().min(1).optional(),
    recursive: z.boolean().optional(),
    expectedChecksum: z.string().trim().min(1).optional(),
  })
  .refine((v) => Boolean(v.identifier) !== Boolean(v.path), {
    message: 'Provide exactly one of identifier (note) or path (directory)',
  });

const SearchBodySchema = z.object({
  project: z.string().trim().min(1).optional(),
  projects: z.array(z.string().trim().min(1)).optional(),
  allProjects: z.boolean().optional(),
  query: z.string().optional(),
  mode: z.enum(['hybrid', 'text', 'semantic', 'title', 'permalink']).optional(),
  filters: z.record(z.unknown()).optional(),
  noteTypes: z.array(z.string()).optional(),
  items: z.array(z.enum(['note', 'observation', 'relation'])).optional(),
  categories: z.array(z.string()).optional(),
  since: z.string().trim().optional(),
  path: z.string().trim().optional(),
  lines: z.number().int().min(0).max(10).optional(),
  minSimilarity: z.number().min(0).max(1).optional(),
  compact: z.boolean().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

const InventoryBodySchema = z.object({
  path: z.string().optional(),
  filters: z.record(z.unknown()),
  fields: z.array(z.string()).optional(),
  depth: z.number().int().min(1).max(10).default(10),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
});

const TestDraftBodySchema = z.object({
  url: z
    .string()
    .trim()
    .url()
    .refine(isSafeMcpEndpointUrl, {
      message:
        'URL must be http(s):// without embedded credentials or link-local metadata hosts',
    }),
  auth: ConnectionAuthSchema.default({ kind: 'none' }),
  timeoutMs: z.number().int().min(1000).max(120000).default(15000),
});

const SchemaValidateBodySchema = z.object({
  noteType: z.string().trim().min(1).optional(),
  identifier: z.string().trim().min(1).optional(),
});

const SchemaInferBodySchema = z.object({
  noteType: z.string().trim().min(1),
  threshold: z.number().min(0).max(1).default(0.25),
});

const SchemaDiffBodySchema = z.object({
  noteType: z.string().trim().min(1),
});

function parseIntQuery(
  val: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const num = Number.parseInt(String(val ?? ''), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, min), max);
}

const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/login',
  '/api/auth/logout',
]);

function decodeNormalizedPathname(rawUrl: string): string | null {
  const pathOnly = rawUrl.split('?')[0] ?? '';
  try {
    return decodeURIComponent(pathOnly).replace(/\/+$/, '') || '/';
  } catch {
    return null;
  }
}

function isRequestAuthenticated(
  req: FastifyRequest,
  accessToken: string,
  masterKey: Buffer,
  sessionEpoch: number,
): boolean {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (timingSafeStringEqual(token, accessToken)) {
      return true;
    }
  }
  const cookieVal = req.cookies[ACCESS_COOKIE_NAME];
  return verifyAccessSessionCookie(cookieVal, accessToken, masterKey, sessionEpoch);
}

export async function buildServer(params: {
  config: ServerConfig;
  backendFactory?: BackendFactory;
  logger?: boolean;
}): Promise<FastifyInstance> {
  const { config } = params;
  const masterKey = await loadOrCreateMasterKey({
    dataDir: config.dataDir,
    masterKeyHex: config.masterKeyHex,
  });

  const store = new ConnectionStore({
    dataDir: config.dataDir,
    masterKey,
  });
  await store.init();

  const pool = new BackendPool({
    store,
    factory: params.backendFactory,
  });

  const app = Fastify({
    logger: params.logger ?? true,
    bodyLimit: 8 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  if (config.corsOrigins.length > 0) {
    await app.register(cors, {
      origin: config.corsOrigins,
      credentials: true,
    });
  }

  app.addHook('onClose', async () => {
    await pool.disposeAll();
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof StudioError) {
      return reply.status(err.httpStatus).send({ error: err.toPayload() });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: err.issues
            .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
            .join('; '),
        },
      });
    }
    app.log.error(err);
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Unexpected server error',
      },
    });
  });

  let sessionEpoch = 1;

  // Self-hosted Access Gate for /api/* when STUDIO_ACCESS_TOKEN is configured
  app.addHook('onRequest', async (req, reply) => {
    if (!config.accessToken) return;
    const pathname = decodeNormalizedPathname(req.url);
    if (pathname === null) {
      return reply.status(400).send({
        error: {
          code: 'INVALID_ARGUMENTS',
          message: 'Malformed URL path encoding',
        },
      });
    }
    const routeUrl = req.routeOptions?.url;
    const isApiRoute =
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      Boolean(routeUrl && (routeUrl === '/api' || routeUrl.startsWith('/api/')));

    if (!isApiRoute) return;
    if (PUBLIC_API_PATHS.has(pathname)) return;

    if (!isRequestAuthenticated(req, config.accessToken, masterKey, sessionEpoch)) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_REQUIRED',
          message: 'Studio access token required',
        },
      });
    }
  });

  // Health & Auth
  app.get('/api/health', async () => ({
    status: 'ok',
    version: '0.1.0',
    security: {
      accessGateEnabled: Boolean(config.accessToken),
      isLoopback: config.isLoopback,
      exposedWithoutAuth: !config.isLoopback && !config.accessToken,
    },
  }));

  app.get('/api/auth/status', async (req) => {
    const required = Boolean(config.accessToken);
    const authenticated =
      !required ||
      isRequestAuthenticated(req, config.accessToken!, masterKey, sessionEpoch);
    return {
      required,
      authenticated,
      isLoopback: config.isLoopback,
      exposedWithoutAuth: !config.isLoopback && !required,
    };
  });

  app.post('/api/auth/login', async (req, reply) => {
    if (!config.accessToken) {
      return { authenticated: true };
    }
    const body = z
      .object({ token: z.string().min(1) })
      .parse(req.body ?? {});

    if (!timingSafeStringEqual(body.token, config.accessToken)) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_REQUIRED',
          message: 'Invalid access token',
        },
      });
    }

    const signed = signAccessSessionCookie(
      config.accessToken,
      masterKey,
      sessionEpoch,
    );
    reply.setCookie(ACCESS_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.cookieSecure,
      path: '/',
      maxAge: 60 * 60 * 24 * 14,
    });
    return { authenticated: true };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    sessionEpoch += 1;
    reply.clearCookie(ACCESS_COOKIE_NAME, { path: '/' });
    return { authenticated: !config.accessToken };
  });

  // Connection profiles
  app.get('/api/connections', async () => ({
    connections: await store.listPublic(),
  }));

  app.post('/api/connections', async (req, reply) => {
    const input = ConnectionInputSchema.parse(req.body ?? {});
    const created = await store.create(input);
    return reply.status(201).send({ connection: created });
  });

  app.put<{ Params: { id: string } }>('/api/connections/:id', async (req) => {
    const input = ConnectionInputSchema.parse(req.body ?? {});
    const updated = await store.update(req.params.id, input);
    await pool.invalidate(req.params.id);
    return { connection: updated };
  });

  app.delete<{ Params: { id: string } }>(
    '/api/connections/:id',
    async (req) => {
      await pool.invalidate(req.params.id);
      await store.remove(req.params.id);
      return { deleted: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/connections/:id/test',
    async (req) => {
      const health = await pool.testConnection(req.params.id);
      return { health };
    },
  );

  app.post('/api/connections/test-draft', async (req) => {
    const body = TestDraftBodySchema.parse(req.body ?? {});
    const health = await pool.testDraft(body);
    return { health };
  });

  // Projects
  app.get<{ Params: { id: string } }>(
    '/api/connections/:id/projects',
    async (req) => {
      const { backend } = await pool.get(req.params.id);
      return backend.listProjects();
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/connections/:id/projects',
    async (req, reply) => {
      const body = CreateProjectBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      const created = await backend.createProject(body);
      return reply.status(201).send(created);
    },
  );

  app.delete<{
    Params: { id: string; project: string };
    Querystring: { deleteNotes?: string };
  }>('/api/connections/:id/projects/:project', async (req) => {
    const { backend } = await pool.get(req.params.id);
    await backend.deleteProject(req.params.project, {
      deleteNotes: req.query.deleteNotes === 'true',
    });
    return { deleted: true };
  });

  app.get<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/info',
    async (req) => {
      const { backend } = await pool.get(req.params.id);
      const info = await backend.getProjectInfo(req.params.project);
      return { info };
    },
  );

  // File tree & inventory
  app.get<{
    Params: { id: string; project: string };
    Querystring: {
      path?: string;
      glob?: string;
      sort?: DirectorySort;
      page?: string;
      pageSize?: string;
    };
  }>('/api/connections/:id/projects/:project/tree', async (req) => {
    const { backend } = await pool.get(req.params.id);
    const sortAllowed = new Set<DirectorySort>([
      'title_asc',
      'title_desc',
      'updated_asc',
      'updated_desc',
    ]);
    const sort =
      req.query.sort && sortAllowed.has(req.query.sort)
        ? req.query.sort
        : undefined;
    return backend.listDirectory({
      project: req.params.project,
      path: req.query.path || '/',
      glob: req.query.glob || undefined,
      sort,
      page: parseIntQuery(req.query.page, 1, 1, 10000),
      pageSize: parseIntQuery(req.query.pageSize, 50, 1, 100),
    });
  });

  app.get<{
    Params: { id: string; project: string };
    Querystring: {
      path?: string;
      name?: string;
      depth?: string;
      page?: string;
      pageSize?: string;
    };
  }>('/api/connections/:id/projects/:project/files', async (req) => {
    const { backend } = await pool.get(req.params.id);
    return backend.findFiles({
      project: req.params.project,
      path: req.query.path || '/',
      name: req.query.name || undefined,
      depth: parseIntQuery(req.query.depth, 10, 1, 10),
      page: parseIntQuery(req.query.page, 1, 1, 10000),
      pageSize: parseIntQuery(req.query.pageSize, 50, 1, 100),
    });
  });

  app.post<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/inventory',
    async (req) => {
      const body = InventoryBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.findByFrontmatter({
        project: req.params.project,
        ...body,
      });
    },
  );

  // Notes & safe attachments
  app.get<{
    Params: { id: string; project: string };
    Querystring: { identifier?: string; includeFrontmatter?: string };
  }>('/api/connections/:id/projects/:project/note', async (req) => {
    const identifier = req.query.identifier?.trim();
    if (!identifier) {
      throw new StudioError({
        code: 'INVALID_ARGUMENTS',
        message: 'Query parameter identifier is required',
      });
    }
    const { backend } = await pool.get(req.params.id);
    const note = await backend.readNote({
      project: req.params.project,
      identifier,
      includeFrontmatter: req.query.includeFrontmatter !== 'false',
    });

    if (note.kind === 'image' || note.kind === 'binary') {
      const attachmentUrl = `/api/connections/${encodeURIComponent(req.params.id)}/projects/${encodeURIComponent(req.params.project)}/attachment?identifier=${encodeURIComponent(identifier)}`;
      return {
        kind: note.kind,
        filePath: note.filePath,
        mimeType: note.mimeType,
        checksum: note.checksum,
        sizeBytes: note.sizeBytes,
        attachmentUrl,
        inlinePreviewSafe: SAFE_INLINE_IMAGE_MIMES.has(note.mimeType),
      };
    }

    return note;
  });

  app.get<{
    Params: { id: string; project: string };
    Querystring: { identifier?: string };
  }>('/api/connections/:id/projects/:project/note/meta', async (req) => {
    const identifier = req.query.identifier?.trim();
    if (!identifier) {
      throw new StudioError({
        code: 'INVALID_ARGUMENTS',
        message: 'Query parameter identifier is required',
      });
    }
    const { backend } = await pool.get(req.params.id);
    return backend.readNoteMetadata({
      project: req.params.project,
      identifier,
    });
  });

  app.get<{
    Params: { id: string; project: string };
    Querystring: { identifier?: string };
  }>(
    '/api/connections/:id/projects/:project/attachment',
    async (req, reply) => {
      const identifier = req.query.identifier?.trim();
      if (!identifier) {
        throw new StudioError({
          code: 'INVALID_ARGUMENTS',
          message: 'Query parameter identifier is required',
        });
      }
      const { backend } = await pool.get(req.params.id);
      const result = await backend.readNote({
        project: req.params.project,
        identifier,
      });

      if (result.kind !== 'image' && result.kind !== 'binary') {
        throw new StudioError({
          code: 'UNSUPPORTED',
          message: 'Requested note is not a binary attachment',
        });
      }

      const buf = Buffer.from(result.base64Data, 'base64');
      const safeName = path
        .basename(result.filePath || 'attachment')
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      const disposition = SAFE_INLINE_IMAGE_MIMES.has(result.mimeType)
        ? `inline; filename="${safeName}"`
        : `attachment; filename="${safeName}"`;

      return reply
        .header('Content-Type', result.mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Content-Disposition', disposition)
        .header('Cache-Control', 'private, no-store')
        .send(buf);
    },
  );

  app.put<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/note',
    async (req) => {
      const body = WriteNoteBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.writeNote({
        project: req.params.project,
        ...body,
      });
    },
  );

  app.patch<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/note',
    async (req) => {
      const body = EditNoteBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.editNote({
        project: req.params.project,
        ...body,
      });
    },
  );

  app.post<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/move',
    async (req) => {
      const body = MoveItemBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.moveItem({
        project: req.params.project,
        ...body,
      });
    },
  );

  app.delete<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/item',
    async (req) => {
      const body = DeleteItemBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.deleteItem({
        project: req.params.project,
        ...body,
      });
    },
  );

  // Search (single, multi, or all projects)
  app.post<{ Params: { id: string } }>(
    '/api/connections/:id/search',
    async (req) => {
      const body = SearchBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.search(body);
    },
  );

  // Knowledge graphs
  app.get<{
    Params: { id: string; project: string };
    Querystring: {
      identifier?: string;
      depth?: string;
      since?: string;
      maxRelated?: string;
    };
  }>('/api/connections/:id/projects/:project/graph/local', async (req) => {
    const identifier = req.query.identifier?.trim();
    if (!identifier) {
      throw new StudioError({
        code: 'INVALID_ARGUMENTS',
        message: 'Query parameter identifier is required',
      });
    }
    const { backend } = await pool.get(req.params.id);
    return backend.getLocalGraph({
      project: req.params.project,
      identifier,
      depth: parseIntQuery(req.query.depth, 1, 1, 5),
      since: req.query.since || '365d',
      maxRelated: parseIntQuery(req.query.maxRelated, 100, 1, 100),
    });
  });

  app.get<{
    Params: { id: string; project: string };
    Querystring: {
      nodesPage?: string;
      edgesPage?: string;
      pageSize?: string;
      path?: string;
    };
  }>('/api/connections/:id/projects/:project/graph/project', async (req) => {
    const { backend } = await pool.get(req.params.id);
    return backend.getProjectGraphBatch({
      project: req.params.project,
      nodesPage: parseIntQuery(req.query.nodesPage, 1, 0, 10000),
      edgesPage: parseIntQuery(req.query.edgesPage, 1, 0, 10000),
      pageSize: parseIntQuery(req.query.pageSize, 100, 1, 100),
      path: req.query.path || undefined,
    });
  });

  // Schemas
  app.get<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/schemas',
    async (req) => {
      const { backend } = await pool.get(req.params.id);
      const schemas = await backend.listSchemas(req.params.project);
      return { schemas };
    },
  );

  app.post<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/schemas/validate',
    async (req) => {
      const body = SchemaValidateBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.validateSchema({
        project: req.params.project,
        ...body,
      });
    },
  );

  app.post<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/schemas/infer',
    async (req) => {
      const body = SchemaInferBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.inferSchema({
        project: req.params.project,
        ...body,
      });
    },
  );

  app.post<{ Params: { id: string; project: string } }>(
    '/api/connections/:id/projects/:project/schemas/diff',
    async (req) => {
      const body = SchemaDiffBodySchema.parse(req.body ?? {});
      const { backend } = await pool.get(req.params.id);
      return backend.diffSchema({
        project: req.params.project,
        ...body,
      });
    },
  );

  // Recent activity
  app.get<{
    Params: { id: string; project: string };
    Querystring: {
      since?: string;
      items?: string;
      page?: string;
      pageSize?: string;
    };
  }>('/api/connections/:id/projects/:project/recent', async (req) => {
    const { backend } = await pool.get(req.params.id);
    const allowedItems = new Set(['note', 'observation', 'relation'] as const);
    const items = req.query.items
      ? req.query.items
          .split(',')
          .map((s) => s.trim())
          .filter(
            (s): s is 'note' | 'observation' | 'relation' =>
              allowedItems.has(s as 'note' | 'observation' | 'relation'),
          )
      : undefined;

    return backend.getRecentActivity({
      project: req.params.project,
      since: req.query.since || '7d',
      items: items?.length ? items : undefined,
      page: parseIntQuery(req.query.page, 1, 1, 10000),
      pageSize: parseIntQuery(req.query.pageSize, 25, 1, 100),
    });
  });

  // Serve built web app in production / Docker when webDistDir exists
  if (fs.existsSync(path.join(config.webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: true,
    });

    app.setNotFoundHandler((req, reply) => {
      const pathname = decodeNormalizedPathname(req.url) ?? req.url;
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: `API route not found: ${req.method} ${req.url}`,
          },
        });
      }
      if (
        pathname.startsWith('/assets/') ||
        /\.[a-zA-Z0-9]{1,8}$/.test(pathname)
      ) {
        return reply.status(404).type('text/plain').send('Not Found');
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
