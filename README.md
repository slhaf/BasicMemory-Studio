# Basic Memory Studio

A self-hosted web workbench for [Basic Memory](https://github.com/basicmachines-co/basic-memory), giving humans full browsing, editing, search, knowledge graph exploration, schema management, and recent activity tracking alongside AI agents over standard MCP Streamable HTTP.

Basic Memory remains the single source of truth for all knowledge data. Studio persists only encrypted connection profiles and browser UI preferences.

## Architecture

```text
Browser (React 19 + Vite + CodeMirror 6 + Canvas Graph)
   │  REST API (/api/*) + HttpOnly session cookie (optional Access Gate)
   ▼
apps/server (Fastify 5 BFF + AES-256-GCM ConnectionStore + Safe Attachment Proxy)
   │  KnowledgeBackend interface (decoupled from transport)
   ▼
packages/bm-adapter (Official @modelcontextprotocol/sdk Streamable HTTP Client)
   │  MCP Streamable HTTP (bm_* tools + memory:// resources)
   ▼
Basic Memory MCP Server(s) (local or cloud)
```

- **`packages/shared`** (`@bms/shared`): Domain types, Zod schemas, error taxonomy, and pure Basic Memory Markdown, Frontmatter (AST-preserving unknown keys via `yaml`), Observation, Relation, WikiLink, and Picoschema parsers.
- **`packages/bm-adapter`** (`@bms/bm-adapter`): UI-agnostic `KnowledgeBackend` interface and `McpKnowledgeBackend` implementation using `@modelcontextprotocol/sdk` (`Client` + `StreamableHTTPClientTransport`), handling single-flight session initialization, transparent HTTP `404` session recovery, envelope normalization (`bm_read` unwrapped vs FastMCP-wrapped tools), and 2-call paginated project graph composition.
- **`apps/server`** (`@bms/server`): Fastify 5 backend serving the REST BFF, AES-256-GCM encrypted connection store, optional `STUDIO_ACCESS_TOKEN` gate, sandboxed attachment proxy, and built frontend assets.
- **`apps/web`** (`@bms/web`): Desktop-dense, mobile-touch-adapted workbench with multi-tab Markdown/CodeMirror 6 editing, optimistic concurrency conflict resolution (`expected_checksum`), full/semantic/hybrid/structured metadata search, Canvas + `d3-force` local and project graphs, Picoschema validation/inference/drift tools, and recent activity feed.

## Features

- **Multi-Server & Project Management:** Save, test, and switch multiple Basic Memory MCP endpoints (Bearer token, HTTP Basic auth, or custom headers). Inspect server capabilities (`read_only`, `bm_project_delete`, available tools, embedding status) and switch or create projects.
- **File Explorer & Organization:** Lazy-loaded directory tree with sorting, glob filtering, pagination, virtual folders, note creation, and note/directory move, rename, and deletion.
- **Knowledge Editing & Concurrency Control:** Read, Split, and Source views with CodeMirror 6, live `[[WikiLink]]` autocomplete, structured Frontmatter editor that preserves unknown YAML keys and comments, structured Observation/Relation composers, and `expected_checksum` conflict detection with a line-by-line Remote vs Local diff modal.
- **Search & Structured Metadata:** Hybrid, full-text, semantic, title, and permalink search across the current project, selected projects, or all projects, with mode-aware relevance display (`hybrid` fused, `semantic` %, `text`/`title` BM25) plus a dedicated structured Frontmatter table view (`bm_find`).
- **Local & Project Knowledge Graphs:** HiDPI Canvas + `d3-force` interactive graphs displaying only real Basic Memory relations (never inferred edges). Local ego-graph supports multi-hop expansion in the right inspector; project graph loads progressively via paginated `bm_find` + `bm_search(items=["relation"])`.
- **Schema Management:** Browse `type: schema` Picoschema notes, inspect field constraints, validate individual notes or entire projects, infer schemas from existing notes with explicit user confirmation before writing, and check schema drift (`bm_schema_diff`).
- **Recent Activity:** Browse recently created or updated notes, observations, and relations (`bm_recent`, up to 1 year) with project, timeframe, and item-type filters.

## Verified MCP Capability Boundaries

Studio reflects Basic Memory's actual MCP v1.1 / 4.x protocol surface without fabricating backend features:

- **Empty folders:** Basic Memory indexes files, not empty directories, and provides no `mkdir` tool. Creating a folder in Studio either creates an initial `index.md` note or keeps a local virtual folder until the first note is saved inside it.
- **Binary attachments:** `bm_read` supports reading PNG/JPEG/WEBP images (resized to JPEG up to 350 KB) and other small binaries (up to 350 KB). `bm_write` accepts Markdown only; binary upload is not supported over MCP.
- **Frontmatter key removal:** Basic Memory's `bm_write(overwrite=true)` merges frontmatter and retains omitted keys. Studio warns when deleting custom frontmatter keys in the UI and preserves unknown keys during normal edits.
- **Recent activity vs audit log:** `bm_recent` returns recent changes (up to 1 year) rather than full revision history or immutable audit logs on local Basic Memory servers.
- **Project deletion:** Feature-detected from `tools/list`. Local Basic Memory servers hide `bm_project_delete` unless started with `BASIC_MEMORY_ENABLE_PROJECT_DELETE=true`.

## Local Development

Prerequisites: Node.js >= 20 and npm.

```bash
npm install
cp .env.example .env
npm run dev
```

- Backend server runs on `http://127.0.0.1:3840`.
- Vite dev server runs on `http://localhost:5173` (proxying `/api` to `127.0.0.1:3840`).
- Open the app, navigate to **Connections**, and add your Basic Memory MCP Streamable HTTP URL (for example `http://127.0.0.1:8330/mcp`).

### Build & Test

```bash
npm run typecheck
npm run build
npm test
```

Run live read-only adapter verification against an existing Basic Memory MCP server (does not modify any data):

```bash
BM_TEST_MCP_URL=http://127.0.0.1:8330/mcp npm test
```

## Docker Deployment

### Using the Prebuilt GHCR Image

```bash
docker compose pull
docker compose up -d
```

Or run directly with `docker run`:

```bash
docker run -d \
  --name basic-memory-studio \
  --restart unless-stopped \
  -p 127.0.0.1:3840:3840 \
  -v studio_data:/data \
  --add-host=host.docker.internal:host-gateway \
  ghcr.io/slhaf/basicmemory-studio:latest
```

### Building Locally from Source

```bash
docker compose up -d --build
```

By default, `docker-compose.yml` binds `127.0.0.1:3840:3840` (loopback only) and persists encrypted connection profiles in the `studio_data` volume (`/data`).

If Basic Memory runs on the Docker host, you can reach it from inside the container via `http://host.docker.internal:<port>/mcp`.

## Security Model (Private Self-Hosting)

- **Loopback default:** `HOST` defaults to `127.0.0.1`. Do not bind publicly without authentication.
- **Access Gate:** Set `STUDIO_ACCESS_TOKEN` to require login via a signed `HttpOnly; SameSite=Strict` session cookie (or `Authorization: Bearer <token>`). Set `STUDIO_COOKIE_SECURE=true` behind HTTPS.
- **Encrypted MCP credentials:** Saved Basic Memory tokens, Basic auth passwords, and custom headers are encrypted at rest in `DATA_DIR/connections.json` using AES-256-GCM with `STUDIO_MASTER_KEY` (or an auto-generated `0600` `DATA_DIR/.master.key`). Secrets are never returned to the frontend.
- **Safe rendering & attachments:** Markdown preview runs through `rehype-sanitize`. Binary attachments are proxied with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Content-Disposition: attachment` for non-raster formats (including SVG and HTML).

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` inside Docker container). |
| `PORT` | `3840` | HTTP listening port. |
| `DATA_DIR` | `./data` | Persistent storage for encrypted connection profiles and `.master.key`. |
| `STUDIO_MASTER_KEY` | auto-generated | Optional 64-hex (32-byte) AES-256-GCM encryption key. |
| `STUDIO_ACCESS_TOKEN` | unset | Optional shared secret enabling Studio login gate on `/api/*`. |
| `STUDIO_COOKIE_SECURE` | `false` | Set `true` when served over HTTPS. |
| `STUDIO_CORS_ORIGINS` | unset | Optional comma-separated list of allowed CORS origins. |

## License

Basic Memory Studio is licensed under the **GNU Affero General Public License v3.0** (`SPDX-License-Identifier: AGPL-3.0-only`). See [LICENSE](LICENSE) for the full text.

- Source code is open for free use, modification, and redistribution under AGPL-3.0-only.
- If you modify this software and run it as a network service accessible to users, you must make the corresponding source code of your modified version available under AGPL-3.0-only.
- Contributor copyright notices and third-party dependency license notices must be preserved.

