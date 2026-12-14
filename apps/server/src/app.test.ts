import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { KnowledgeBackend } from '@bms/bm-adapter';
import { buildServer } from './app.js';
import type { ServerConfig } from './config.js';

function createStubBackend(): KnowledgeBackend {
  return {
    connectAndInspect: async () => ({
      status: 'connected',
      latencyMs: 5,
      checkedAt: new Date().toISOString(),
      capabilities: {
        serverName: 'Stub BM',
        serverVersion: '4.2.6',
        protocolVersion: '2025-06-18',
        availableTools: ['bm_read', 'bm_write'],
        isReadOnly: false,
        canDeleteProject: false,
        supportsVersions: false,
        supportsProjectInfoResource: true,
      },
    }),
    getCapabilities: async () => ({
      serverName: 'Stub BM',
      serverVersion: '4.2.6',
      protocolVersion: '2025-06-18',
      availableTools: ['bm_read', 'bm_write'],
      isReadOnly: false,
      canDeleteProject: false,
      supportsVersions: false,
      supportsProjectInfoResource: true,
    }),
    listProjects: async () => ({
      projects: [
        {
          name: 'demo',
          externalId: null,
          id: 1,
          path: '/demo',
          source: 'local',
          isDefault: true,
          isPrivate: false,
          displayName: null,
          workspaceName: null,
          workspaceSlug: null,
          qualifiedName: null,
        },
      ],
      defaultProject: 'demo',
      constrainedProject: null,
    }),
    createProject: async (input) => ({ name: input.name, path: input.path }),
    deleteProject: async () => {},
    getProjectInfo: async () => null,
    listDirectory: async () => ({
      nodes: [],
      page: 1,
      pageSize: 50,
      total: 0,
      hasMore: false,
    }),
    findFiles: async () => ({
      nodes: [],
      page: 1,
      pageSize: 50,
      total: 0,
      hasMore: false,
    }),
    findByFrontmatter: async () => ({
      results: [],
      currentPage: 1,
      pageSize: 50,
      total: 0,
      totalIsExact: false,
      hasMore: false,
    }),
    readNote: async ({ identifier }) => {
      if (identifier.endsWith('.svg')) {
        return {
          kind: 'binary',
          filePath: identifier,
          mimeType: 'image/svg+xml',
          checksum: 'svg123',
          sizeBytes: 24,
          base64Data: Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64'),
        };
      }
      if (identifier.endsWith('.png')) {
        return {
          kind: 'image',
          filePath: identifier,
          mimeType: 'image/png',
          checksum: 'png123',
          sizeBytes: 4,
          base64Data: Buffer.from([137, 80, 78, 71]).toString('base64'),
        };
      }
      return {
        kind: 'markdown',
        title: 'Hello',
        permalink: 'demo/hello',
        filePath: identifier,
        content: '# Hello',
        frontmatter: { title: 'Hello' },
        checksum: 'a'.repeat(64),
        updatedAt: null,
        observations: [],
        relations: [],
        headings: [{ level: 1, text: 'Hello', line: 1, slug: 'hello' }],
      };
    },
    readNoteMetadata: async ({ identifier }) => ({
      title: 'Hello',
      permalink: 'demo/hello',
      filePath: identifier,
      checksum: 'a'.repeat(64),
      updatedAt: null,
    }),
    writeNote: async (input) => ({
      action: 'updated',
      title: input.title ?? 'Hello',
      permalink: 'demo/hello',
      filePath: input.identifier ?? 'hello.md',
      checksum: 'b'.repeat(64),
    }),
    editNote: async (input) => ({
      action: 'edited',
      title: 'Hello',
      permalink: 'demo/hello',
      filePath: input.identifier,
      checksum: 'c'.repeat(64),
    }),
    moveItem: async (input) => ({
      action: 'moved',
      title: 'Hello',
      permalink: 'demo/moved',
      filePath: input.destination,
      checksum: 'd'.repeat(64),
    }),
    deleteItem: async (input) => ({
      action: 'deleted',
      title: null,
      permalink: null,
      filePath: input.identifier ?? input.path ?? '',
      checksum: null,
    }),
    search: async () => ({
      results: [],
      currentPage: 1,
      pageSize: 20,
      total: 0,
      totalIsExact: false,
      hasMore: false,
    }),
    getLocalGraph: async () => ({
      centerId: 'demo/hello',
      nodes: [],
      edges: [],
      observations: [],
      metadata: {
        depth: 1,
        relatedCount: 0,
        totalRelations: 0,
        totalObservations: 0,
        truncated: false,
      },
    }),
    getProjectGraphBatch: async () => ({
      nodes: [],
      edges: [],
      nodesPage: 1,
      nodesHasMore: false,
      edgesPage: 1,
      edgesHasMore: false,
      totalNodesKnown: 0,
    }),
    listSchemas: async () => [],
    validateSchema: async () => ({
      noteType: null,
      totalNotes: 0,
      validCount: 0,
      warningCount: 0,
      errorCount: 0,
      results: [],
      typeSummaries: [],
      hasSchemas: false,
    }),
    inferSchema: async (input) => ({
      noteType: input.noteType,
      notesAnalyzed: 0,
      fieldFrequencies: [],
      suggestedSchema: {},
      suggestedRequired: [],
      suggestedOptional: [],
      excluded: [],
    }),
    diffSchema: async (input) => ({
      noteType: input.noteType,
      schemaFound: false,
      newFields: [],
      droppedFields: [],
      cardinalityChanges: [],
      notesCompared: 0,
    }),
    getRecentActivity: async () => ({
      results: [],
      page: 1,
      pageSize: 25,
      hasMore: false,
    }),
    dispose: async () => {},
  };
}

describe('Basic Memory Studio Server security & API behavior', () => {
  const tmpDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bms-test-'));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const dir of tmpDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('encrypts connection secrets on disk, never leaks them to API, and preserves auth on metadata edits', async () => {
    const dataDir = await makeTempDir();
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      dataDir,
      masterKeyHex: null,
      accessToken: null,
      cookieSecure: false,
      corsOrigins: [],
      webDistDir: path.join(dataDir, 'no-web'),
      isLoopback: true,
    };

    const app = await buildServer({
      config,
      backendFactory: () => createStubBackend(),
      logger: false,
    });

    try {
      const secretToken = 'bmc_super_secret_token_987654321';
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/connections',
        payload: {
          name: 'Local BM',
          url: 'http://127.0.0.1:8330/mcp',
          auth: { kind: 'bearer', token: secretToken },
        },
      });
      expect(createRes.statusCode).toBe(201);
      const createdBody = createRes.json() as {
        connection: { id: string; auth: { kind: string; preview?: string } };
      };
      expect(JSON.stringify(createdBody)).not.toContain(secretToken);
      expect(createdBody.connection.auth.kind).toBe('bearer');
      expect(createdBody.connection.auth.preview).toBe('bmc_••••4321');

      // Verify on-disk connections.json does NOT contain plaintext secret
      const diskRaw = await fs.readFile(
        path.join(dataDir, 'connections.json'),
        'utf8',
      );
      expect(diskRaw).not.toContain(secretToken);

      // Update connection name with keepExistingAuth=true preserves secret on same URL
      const updateRes = await app.inject({
        method: 'PUT',
        url: `/api/connections/${createdBody.connection.id}`,
        payload: {
          name: 'Renamed BM',
          url: 'http://127.0.0.1:8330/mcp',
          auth: { kind: 'none' },
          keepExistingAuth: true,
        },
      });
      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.json().connection.auth.kind).toBe('bearer');
      expect(updateRes.json().connection.auth.preview).toBe('bmc_••••4321');

      // Changing URL while keeping existing auth must be rejected to prevent credential exfiltration
      const exfilRes = await app.inject({
        method: 'PUT',
        url: `/api/connections/${createdBody.connection.id}`,
        payload: {
          name: 'Renamed BM',
          url: 'http://attacker.example/mcp',
          auth: { kind: 'none' },
          keepExistingAuth: true,
        },
      });
      expect(exfilRes.statusCode).toBe(400);

      // URLs with embedded credentials or cloud metadata IPs must be rejected
      const credsInUrl = await app.inject({
        method: 'POST',
        url: '/api/connections',
        payload: {
          name: 'Bad URL',
          url: 'http://user:pass@127.0.0.1:8330/mcp',
          auth: { kind: 'none' },
        },
      });
      expect(credsInUrl.statusCode).toBe(400);

      const metaIp = await app.inject({
        method: 'POST',
        url: '/api/connections',
        payload: {
          name: 'Metadata',
          url: 'http://169.254.169.254/latest/meta-data',
          auth: { kind: 'none' },
        },
      });
      expect(metaIp.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('enforces STUDIO_ACCESS_TOKEN gate and serves attachments with sandboxed CSP headers', async () => {
    const dataDir = await makeTempDir();
    const config: ServerConfig = {
      host: '0.0.0.0',
      port: 0,
      dataDir,
      masterKeyHex: null,
      accessToken: 'studio-admin-secret',
      cookieSecure: false,
      corsOrigins: [],
      webDistDir: path.join(dataDir, 'no-web'),
      isLoopback: false,
    };

    const app = await buildServer({
      config,
      backendFactory: () => createStubBackend(),
      logger: false,
    });

    try {
      // Unauthenticated request rejected with 401 (including percent-encoded /api/ bypass attempts)
      const blocked = await app.inject({ method: 'GET', url: '/api/connections' });
      expect(blocked.statusCode).toBe(401);

      const encodedBypass = await app.inject({
        method: 'GET',
        url: '/%61pi/connections',
      });
      expect(encodedBypass.statusCode).toBe(401);

      // Public /api/health works even with query strings
      const healthWithQuery = await app.inject({
        method: 'GET',
        url: '/api/health?probe=1',
      });
      expect(healthWithQuery.statusCode).toBe(200);

      // Login sets signed HttpOnly cookie
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { token: 'studio-admin-secret' },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers['set-cookie'];
      expect(typeof setCookie === 'string' && setCookie.includes('HttpOnly')).toBe(
        true,
      );
      const cookieHeader = String(setCookie).split(';')[0]!;

      // Authenticated request creates connection and checks attachment headers
      const created = await app.inject({
        method: 'POST',
        url: '/api/connections',
        headers: { cookie: cookieHeader },
        payload: {
          name: 'Stub',
          url: 'http://127.0.0.1:8330/mcp',
          auth: { kind: 'none' },
        },
      });
      const connId = created.json().connection.id as string;

      // SVG must be forced as attachment + sandboxed CSP (no inline script execution!)
      const svgRes = await app.inject({
        method: 'GET',
        url: `/api/connections/${connId}/projects/demo/attachment?identifier=xss.svg`,
        headers: { cookie: cookieHeader },
      });
      expect(svgRes.statusCode).toBe(200);
      expect(svgRes.headers['x-content-type-options']).toBe('nosniff');
      expect(svgRes.headers['content-security-policy']).toBe(
        "default-src 'none'; sandbox",
      );
      expect(svgRes.headers['content-disposition']).toContain('attachment;');

      // PNG allowed inline with nosniff + sandbox CSP
      const pngRes = await app.inject({
        method: 'GET',
        url: `/api/connections/${connId}/projects/demo/attachment?identifier=pic.png`,
        headers: { cookie: cookieHeader },
      });
      expect(pngRes.statusCode).toBe(200);
      expect(pngRes.headers['content-disposition']).toContain('inline;');

      // Logout revokes the old session cookie server-side
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: cookieHeader },
      });
      expect(logoutRes.statusCode).toBe(200);

      const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/connections',
        headers: { cookie: cookieHeader },
      });
      expect(afterLogout.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('supports full note write, optimistic concurrency REVISION_CONFLICT (409), move, and delete round-trip', async () => {
    const dataDir = await makeTempDir();
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      dataDir,
      masterKeyHex: null,
      accessToken: null,
      cookieSecure: false,
      corsOrigins: [],
      webDistDir: path.join(dataDir, 'no-web'),
      isLoopback: true,
    };

    const notes = new Map<string, { content: string; checksum: string }>();
    let rev = 0;
    const nextChecksum = () => String(++rev).padStart(64, 'a');

    const baseStub = createStubBackend();
    const statefulBackend: KnowledgeBackend = {
      ...baseStub,
      readNote: async ({ identifier }) => {
        const stored = notes.get(identifier);
        if (!stored) {
          throw new (await import('@bms/shared')).StudioError({
            code: 'NOT_FOUND',
            message: `Note not found: ${identifier}`,
          });
        }
        return {
          kind: 'markdown',
          title: identifier,
          permalink: `demo/${identifier.replace(/\.md$/, '')}`,
          filePath: identifier,
          content: stored.content,
          frontmatter: { title: identifier },
          checksum: stored.checksum,
          updatedAt: new Date().toISOString(),
          observations: [],
          relations: [],
          headings: [],
        };
      },
      writeNote: async (input) => {
        const key = input.identifier ?? `${input.title ?? 'untitled'}.md`;
        const existing = notes.get(key);
        if (existing && input.expectedChecksum && existing.checksum !== input.expectedChecksum) {
          throw new (await import('@bms/shared')).StudioError({
            code: 'REVISION_CONFLICT',
            message: `Checksum mismatch; current revision is ${existing.checksum}`,
            currentChecksum: existing.checksum,
          });
        }
        const checksum = nextChecksum();
        notes.set(key, { content: input.content, checksum });
        return {
          action: existing ? 'updated' : 'created',
          title: input.title ?? key,
          permalink: `demo/${key.replace(/\.md$/, '')}`,
          filePath: key,
          checksum,
        };
      },
      moveItem: async (input) => {
        const src = input.identifier ?? input.path ?? '';
        const existing = notes.get(src);
        if (!existing) {
          throw new (await import('@bms/shared')).StudioError({
            code: 'NOT_FOUND',
            message: `Not found: ${src}`,
          });
        }
        notes.delete(src);
        notes.set(input.destination, existing);
        return {
          action: 'moved',
          title: input.destination,
          permalink: `demo/${input.destination.replace(/\.md$/, '')}`,
          filePath: input.destination,
          checksum: existing.checksum,
          previousFilePath: src,
        };
      },
      deleteItem: async (input) => {
        const target = input.identifier ?? input.path ?? '';
        notes.delete(target);
        return {
          action: 'deleted',
          title: null,
          permalink: null,
          filePath: target,
          checksum: null,
        };
      },
    };

    const app = await buildServer({
      config,
      backendFactory: () => statefulBackend,
      logger: false,
    });

    try {
      const createdConn = await app.inject({
        method: 'POST',
        url: '/api/connections',
        payload: {
          name: 'Stateful Test',
          url: 'http://127.0.0.1:8330/mcp',
          auth: { kind: 'none' },
        },
      });
      const connId = createdConn.json().connection.id as string;

      // 1. Create note
      const w1 = await app.inject({
        method: 'PUT',
        url: `/api/connections/${connId}/projects/demo/note`,
        payload: { identifier: 'notes/spec.md', content: '# V1\n' },
      });
      expect(w1.statusCode).toBe(200);
      const rev1 = w1.json().checksum as string;

      // 2. Simulated concurrent Agent edit advances checksum
      const wAgent = await app.inject({
        method: 'PUT',
        url: `/api/connections/${connId}/projects/demo/note`,
        payload: {
          identifier: 'notes/spec.md',
          content: '# V2 by Agent\n',
          expectedChecksum: rev1,
        },
      });
      expect(wAgent.statusCode).toBe(200);
      const rev2 = wAgent.json().checksum as string;

      // 3. Human save with stale rev1 triggers 409 REVISION_CONFLICT carrying rev2
      const staleSave = await app.inject({
        method: 'PUT',
        url: `/api/connections/${connId}/projects/demo/note`,
        payload: {
          identifier: 'notes/spec.md',
          content: '# V2 by Human\n',
          expectedChecksum: rev1,
        },
      });
      expect(staleSave.statusCode).toBe(409);
      expect(staleSave.json().error.code).toBe('REVISION_CONFLICT');
      expect(staleSave.json().error.currentChecksum).toBe(rev2);

      // 4. Overwrite with latest rev2 succeeds
      const resolvedSave = await app.inject({
        method: 'PUT',
        url: `/api/connections/${connId}/projects/demo/note`,
        payload: {
          identifier: 'notes/spec.md',
          content: '# Merged V3\n',
          expectedChecksum: rev2,
        },
      });
      expect(resolvedSave.statusCode).toBe(200);
      const rev3 = resolvedSave.json().checksum as string;

      // 5. Move & Delete
      const moved = await app.inject({
        method: 'POST',
        url: `/api/connections/${connId}/projects/demo/move`,
        payload: {
          identifier: 'notes/spec.md',
          destination: 'archive/spec.md',
          expectedChecksum: rev3,
        },
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().filePath).toBe('archive/spec.md');

      const deleted = await app.inject({
        method: 'DELETE',
        url: `/api/connections/${connId}/projects/demo/item`,
        payload: { identifier: 'archive/spec.md', expectedChecksum: rev3 },
      });
      expect(deleted.statusCode).toBe(200);

      const afterDelete = await app.inject({
        method: 'GET',
        url: `/api/connections/${connId}/projects/demo/note?identifier=archive/spec.md`,
      });
      expect(afterDelete.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('serves newly added static assets with exact MIME types and returns 404 for missing /assets/* instead of index.html', async () => {
    const dataDir = await makeTempDir();
    const webDistDir = path.join(dataDir, 'web-dist');
    await fs.mkdir(path.join(webDistDir, 'assets'), { recursive: true });
    await fs.writeFile(
      path.join(webDistDir, 'index.html'),
      '<!doctype html><div id="root"></div>',
    );

    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      dataDir,
      masterKeyHex: null,
      accessToken: null,
      cookieSecure: false,
      corsOrigins: [],
      webDistDir,
      isLoopback: true,
    };

    const app = await buildServer({
      config,
      backendFactory: () => createStubBackend(),
      logger: false,
    });

    try {
      // Simulate frontend rebuild creating a new hashed CSS file AFTER server boot
      await fs.writeFile(
        path.join(webDistDir, 'assets', 'index-new.css'),
        'body { color: black; }',
      );

      const cssRes = await app.inject({
        method: 'GET',
        url: '/assets/index-new.css',
      });
      expect(cssRes.statusCode).toBe(200);
      expect(cssRes.headers['content-type']).toContain('text/css');

      // Missing asset must return 404 text/plain, never SPA index.html
      const missingRes = await app.inject({
        method: 'GET',
        url: '/assets/does-not-exist.js',
      });
      expect(missingRes.statusCode).toBe(404);

      // Client-side SPA route still falls back to index.html
      const spaRes = await app.inject({
        method: 'GET',
        url: '/workspace/notes',
      });
      expect(spaRes.statusCode).toBe(200);
      expect(spaRes.headers['content-type']).toContain('text/html');
    } finally {
      await app.close();
    }
  });
});
