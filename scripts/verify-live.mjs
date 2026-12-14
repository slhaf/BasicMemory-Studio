import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const MCP_URL = process.env['BM_TEST_MCP_URL'];
if (!MCP_URL) {
  console.error('Set BM_TEST_MCP_URL to run live read-only E2E verification.');
  process.exit(1);
}

const PORT = 3849;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bms-live-e2e-'));

const serverProc = spawn('node', ['apps/server/dist/index.js'], {
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(PORT),
    DATA_DIR: tmpDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLogs = '';
serverProc.stdout.on('data', (d) => {
  serverLogs += d.toString();
});
serverProc.stderr.on('data', (d) => {
  serverLogs += d.toString();
});

async function waitForHealth() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server failed to start within 15s.\nLogs:\n${serverLogs}`);
}

async function reqJson(pathname, init = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE_URL}${pathname}`, { ...init, headers });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (${res.status}) for ${pathname}: ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${pathname}: ${JSON.stringify(json)}`);
  }
  return json;
}

try {
  const health = await waitForHealth();
  assert.equal(health.status, 'ok');
  assert.equal(health.security.isLoopback, true);

  // 1. Static SPA served cleanly with CSP headers
  const spaRes = await fetch(`${BASE_URL}/`);
  assert.equal(spaRes.status, 200);
  const spaHtml = await spaRes.text();
  assert.ok(spaHtml.includes('<div id="root"></div>'), 'SPA index.html served');
  assert.ok(spaRes.headers.get('content-security-policy'), 'CSP header present');

  // 2. Create connection & test live MCP capabilities
  const { connection } = await reqJson('/api/connections', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Live Verification Target',
      url: MCP_URL,
      auth: { kind: 'none' },
      timeoutMs: 20000,
    }),
  });
  const connId = connection.id;
  const { health: mcpHealth } = await reqJson(`/api/connections/${connId}/test`, {
    method: 'POST',
  });
  assert.equal(mcpHealth.status, 'connected', `MCP connection failed: ${mcpHealth.error}`);
  assert.ok(mcpHealth.capabilities.availableTools.includes('bm_read'));

  // 3. Projects list
  const projectsRes = await reqJson(`/api/connections/${connId}/projects`);
  assert.ok(projectsRes.projects.length > 0, 'At least one project listed');
  const projNames = projectsRes.projects.map((p) => p.name);
  const richProject = projNames.includes('engineering') ? 'engineering' : projNames[0];
  const secondaryProject = projNames.includes('shared') ? 'shared' : richProject;

  // 4. Project info resource
  const { info } = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(richProject)}/info`,
  );
  assert.ok(info && info.totalEntities > 0, 'Project info resource parsed');

  // 5. Lazy directory tree + find a readable note
  const tree = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/tree?path=/&sort=title_asc`,
  );
  assert.ok(Array.isArray(tree.nodes) && tree.nodes.length > 0, 'Tree returned nodes');

  const files = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/files?path=/&depth=4&pageSize=20`,
  );
  const firstFile = files.nodes.find((n) => n.type === 'file' && n.filePath);
  assert.ok(firstFile, 'Found at least one note file');

  // 6. Read note + verify checksum & parsed observations/relations
  const note = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/note?identifier=${encodeURIComponent(firstFile.filePath)}`,
  );
  assert.equal(note.kind, 'markdown');
  assert.match(note.checksum, /^[a-f0-9]{64}$/);
  assert.ok(Array.isArray(note.observations));
  assert.ok(Array.isArray(note.relations));

  // 7. Search (hybrid, text BM25 scoreKind, allProjects path normalization)
  const textSearch = await reqJson(`/api/connections/${connId}/search`, {
    method: 'POST',
    body: JSON.stringify({
      project: secondaryProject,
      query: note.title.split(/\s+/)[0] || 'project',
      mode: 'text',
      pageSize: 5,
    }),
  });
  assert.ok(textSearch.results.length > 0, 'Text search returned hits');
  assert.equal(textSearch.results[0].scoreKind, 'bm25');

  const allProjSearch = await reqJson(`/api/connections/${connId}/search`, {
    method: 'POST',
    body: JSON.stringify({
      allProjects: true,
      query: note.title.split(/\s+/)[0] || 'project',
      mode: 'hybrid',
      pageSize: 5,
    }),
  });
  assert.ok(allProjSearch.results.length > 0, 'All-projects hybrid search returned hits');
  for (const hit of allProjSearch.results) {
    if (hit.project) {
      assert.ok(
        !hit.filePath.startsWith(`${hit.project}/`),
        `filePath should not keep duplicate project prefix: ${hit.filePath}`,
      );
    }
  }

  // 8. Structured Frontmatter Inventory
  const inv = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(richProject)}/inventory`,
    {
      method: 'POST',
      body: JSON.stringify({
        filters: { type: 'schema' },
        fields: ['title', 'entity', 'type'],
        pageSize: 20,
      }),
    },
  );
  assert.ok(Array.isArray(inv.results));

  // 9. Local Ego-Graph
  const localGraph = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/graph/local?identifier=${encodeURIComponent(firstFile.filePath)}&depth=1`,
  );
  assert.ok(localGraph.nodes.length >= 1, 'Local graph has center node');

  // 10. Full Project Graph (2-call composition)
  const projGraph = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(richProject)}/graph/project?nodesPage=1&edgesPage=1&pageSize=100`,
  );
  assert.ok(projGraph.nodes.length > 0, 'Project graph loaded nodes');
  assert.ok(projGraph.edges.length > 0, 'Project graph loaded edges');

  // 11. Schemas (list + validate + empty-schema project graceful handling)
  const { schemas } = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(richProject)}/schemas`,
  );
  assert.ok(Array.isArray(schemas));

  const validateRich = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(richProject)}/schemas/validate`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  assert.equal(typeof validateRich.hasSchemas, 'boolean');

  const validateEmpty = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/schemas/validate`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  assert.equal(typeof validateEmpty.hasSchemas, 'boolean');

  // 12. Recent activity
  const recent = await reqJson(
    `/api/connections/${connId}/projects/${encodeURIComponent(secondaryProject)}/recent?since=30d&items=note,observation,relation`,
  );
  assert.ok(Array.isArray(recent.results));

  console.log(
    JSON.stringify(
      {
        status: 'VERIFIED',
        serverVersion: mcpHealth.capabilities.serverVersion,
        toolsCount: mcpHealth.capabilities.availableTools.length,
        projects: projNames,
        richProjectInfo: {
          project: richProject,
          entities: info.totalEntities,
          relations: info.totalRelations,
          semantic: info.semanticSearchEnabled,
          embeddingModel: info.embeddingModel,
        },
        projectGraphLoaded: {
          nodes: projGraph.nodes.length,
          edges: projGraph.edges.length,
        },
        schemasFound: schemas.length,
        recentItems: recent.results.length,
      },
      null,
      2,
    ),
  );
} finally {
  serverProc.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  await fs.rm(tmpDir, { recursive: true, force: true });
}
