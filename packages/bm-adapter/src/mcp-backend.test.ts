import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StudioError } from '@bms/shared';
import { McpKnowledgeBackend } from './mcp-backend.js';

describe('McpKnowledgeBackend over Streamable HTTP', () => {
  let server: http.Server;
  let baseUrl = '';
  let sessionCounter = 0;
  let activeSessionId = '';
  let expiredOnce = false;
  let lastAuthHeader: string | undefined;

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      lastAuthHeader = req.headers.authorization;

      if (req.method === 'DELETE') {
        activeSessionId = '';
        res.writeHead(200);
        res.end();
        return;
      }

      if (req.method === 'GET') {
        res.writeHead(405);
        res.end();
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const body = JSON.parse(rawBody) as {
        id?: string | number;
        method?: string;
        params?: Record<string, unknown>;
      };

      if (body.method === 'initialize') {
        sessionCounter += 1;
        activeSessionId = `session-${sessionCounter}`;
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': activeSessionId,
        });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: { tools: { listChanged: true } },
              serverInfo: { name: 'Basic Memory Mock', version: '4.2.6' },
            },
          }),
        );
        return;
      }

      if (body.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }

      const incomingSession = req.headers['mcp-session-id'];
      if (incomingSession !== activeSessionId) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Session not found' },
          }),
        );
        return;
      }

      if (body.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              tools: [
                { name: 'bm_project_list', inputSchema: { type: 'object' } },
                { name: 'bm_read', inputSchema: { type: 'object', properties: { identifier: {} } } },
                { name: 'bm_write', inputSchema: { type: 'object' } },
                { name: 'bm_find', inputSchema: { type: 'object' } },
                { name: 'bm_search', inputSchema: { type: 'object' } },
              ],
            },
          }),
        );
        return;
      }

      if (body.method === 'resources/templates/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              resourceTemplates: [
                { uriTemplate: 'memory://{workspace}/{project}/info', name: 'info' },
              ],
            },
          }),
        );
        return;
      }

      if (body.method === 'tools/call') {
        const name = String(body.params?.['name'] ?? '');
        const args = (body.params?.['arguments'] ?? {}) as Record<string, unknown>;

        // Simulate server restart expiring the session once on bm_project_list
        if (name === 'bm_project_list' && !expiredOnce) {
          expiredOnce = true;
          activeSessionId = 'expired-on-server';
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32600, message: 'Session not found' },
            }),
          );
          return;
        }

        if (name === 'bm_project_list') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                structuredContent: {
                  result: {
                    projects: [
                      {
                        name: 'alpha',
                        path: '/alpha',
                        source: 'local',
                        is_default: true,
                      },
                    ],
                    default_project: 'alpha',
                    constrained_project: null,
                  },
                },
                _meta: { fastmcp: { wrap_result: true } },
              },
            }),
          );
          return;
        }

        if (name === 'bm_read') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                structuredContent: {
                  title: 'Design Doc',
                  permalink: 'alpha/docs/design-doc',
                  file_path: 'alpha/docs/design-doc.md',
                  content: '---\ntitle: Design Doc\ntype: spec\n---\n\n# Design\n\n- [fact] Grounded #spec\n- implements [[Core]]\n',
                  frontmatter: { title: 'Design Doc', type: 'spec' },
                  checksum: 'f'.repeat(64),
                },
              },
            }),
          );
          return;
        }

        if (name === 'bm_write' && args['expected_checksum'] === 'stale') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      error: 'REVISION_CONFLICT',
                      message: `Checksum mismatch; current is ${'e'.repeat(64)}`,
                    }),
                  },
                ],
              },
            }),
          );
          return;
        }
      }

      res.writeHead(400);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      baseUrl = `http://127.0.0.1:${addr.port}/mcp`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('recovers transparently from HTTP 404 session expiration and forwards auth headers', async () => {
    const backend = new McpKnowledgeBackend({
      url: baseUrl,
      auth: { kind: 'bearer', token: 'secret-token-123' },
      timeoutMs: 5000,
    });

    const health = await backend.connectAndInspect();
    expect(health.status).toBe('connected');
    expect(health.capabilities?.serverName).toBe('Basic Memory Mock');
    expect(health.capabilities?.canDeleteProject).toBe(false);
    expect(health.capabilities?.isReadOnly).toBe(false);
    expect(lastAuthHeader).toBe('Bearer secret-token-123');

    // First call triggers simulated 404; adapter must re-initialize and succeed
    const list = await backend.listProjects();
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]?.name).toBe('alpha');
    expect(sessionCounter).toBe(2);

    // Unwrapped bm_read normalizes project-prefixed file_path and parses observations/relations
    const note = await backend.readNote({
      project: 'alpha',
      identifier: 'alpha/docs/design-doc',
    });
    expect(note.kind).toBe('markdown');
    if (note.kind === 'markdown') {
      expect(note.filePath).toBe('docs/design-doc.md');
      expect(note.checksum).toBe('f'.repeat(64));
      expect(note.observations).toHaveLength(1);
      expect(note.relations).toHaveLength(1);
    }

    // Optimistic concurrency conflict surfaces typed REVISION_CONFLICT
    await expect(
      backend.writeNote({
        project: 'alpha',
        identifier: 'docs/design-doc.md',
        content: '# New',
        expectedChecksum: 'stale',
      }),
    ).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      httpStatus: 409,
      currentChecksum: 'e'.repeat(64),
    } satisfies Partial<StudioError>);

    await backend.dispose();
  });
});

describe.runIf(Boolean(process.env['BM_TEST_MCP_URL']))(
  'Live read-only smoke test against Basic Memory MCP',
  () => {
    it('reads projects, tree, project graph, schemas, and project info without mutating data', async () => {
      const url = process.env['BM_TEST_MCP_URL']!;
      const backend = new McpKnowledgeBackend({
        url,
        auth: { kind: 'none' },
        timeoutMs: 15000,
      });

      try {
        const health = await backend.connectAndInspect();
        expect(health.status).toBe('connected');
        expect(health.capabilities?.availableTools).toContain('bm_read');

        const projects = await backend.listProjects();
        expect(projects.projects.length).toBeGreaterThan(0);

        const targetProject =
          projects.projects.find((p) => p.name === 'shared')?.name ??
          projects.projects[0]!.name;

        const dir = await backend.listDirectory({ project: targetProject, path: '/' });
        expect(Array.isArray(dir.nodes)).toBe(true);

        const graph = await backend.getProjectGraphBatch({
          project: targetProject,
          nodesPage: 1,
          edgesPage: 1,
          pageSize: 50,
        });
        expect(graph.nodes.length).toBeGreaterThan(0);

        const info = await backend.getProjectInfo(targetProject);
        expect(info?.project).toBe(targetProject);
      } finally {
        await backend.dispose();
      }
    });
  },
);
