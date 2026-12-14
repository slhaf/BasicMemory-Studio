# Basic Memory Studio Architecture

## 1. Grounded Protocol Findings

Verified read-only against Basic Memory `4.2.6` (core `1.1.0`) over Streamable HTTP (`protocolVersion: "2025-06-18"`):

1. **Tool surface:** Exposes 16 stateless `bm_*` tools (`bm_project_list`, `bm_project_create`, `bm_list`, `bm_find`, `bm_read`, `bm_write`, `bm_edit`, `bm_move`, `bm_delete`, `bm_search`, `bm_context`, `bm_recent`, `bm_schema_validate`, `bm_schema_infer`, `bm_schema_diff`, `bm_man`). `bm_project_delete` is opt-in and feature-detected from `tools/list`.
2. **Envelope normalization:** 15 of 16 tools return FastMCP-wrapped JSON at `result.structuredContent.result`. `bm_read` returns unwrapped JSON directly at `result.structuredContent` (and omits `structuredContent` for `output_format="text"` or binary content blocks).
3. **Session recovery:** `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport` does not automatically re-initialize when a server returns HTTP `404` (`Session not found`). The adapter catches `StreamableHTTPError` with `code === 404`, tears down the dead session, initializes a fresh one with single-flight locking, and retries safe requests.
4. **Optimistic concurrency:** `bm_write`, `bm_edit`, `bm_move`, and `bm_delete` accept `expected_checksum` (64-hex SHA-256 from `bm_read` / prior mutation) and return `REVISION_CONFLICT` on mismatch without modifying the note.
5. **Project-level knowledge graph:** `bm_context(identifier="*")` caps combined `related_results` at 100 and filters by `since <= 1y`. Full project graphs compose two paginated MCP calls: `bm_find(path="/", page_size=100)` for nodes and `bm_search(items=["relation"], page_size=100)` with no query for edges. Local ego-graphs and observations use `bm_context`.
6. **Project metadata resource:** `resources/read("memory://local/<project>/info")` returns project counts, type/category/relation histograms, hub nodes, watcher status, and `embedding_status` in one call.
7. **Known MCP capability boundaries:**
   - **Empty directories:** Not indexed by Basic Memory; no `mkdir` tool. Studio models newly created empty directories as client-side virtual folders until a note is written inside, or offers creating an initial note.
   - **Binary attachments:** `bm_read` supports reading images (PNG/JPEG/WEBP, resized to JPEG <= 350 KB) and other small binaries (<= 350 KB). `bm_write` accepts Markdown only; binary upload is unsupported over MCP.
   - **Frontmatter merge:** `bm_write(overwrite=true)` merges frontmatter and preserves omitted keys; removing a key requires explicit YAML editing or `bm_edit`.
   - **Recent activity vs edit history:** `bm_recent` covers notes, observations, and relations within `<= 1 year` and does not provide full version audit logs on local servers.
   - **Search scores & totals:** `hybrid` returns positive fused scores, `semantic` returns `0..1` cosine similarity, `text`/`title` return negative SQLite FTS5 BM25 scores, and `total` equals page count when `total_is_exact === false && has_more === true`.

## 2. Package Boundaries

```text
BasicMemoryStudio/
├── packages/
│   ├── shared/          # Pure domain types, Zod schemas, BM Markdown/Frontmatter/Observation/Relation/Picoschema parser & serializer
│   └── bm-adapter/      # KnowledgeBackend interface + McpKnowledgeBackend (official @modelcontextprotocol/sdk Streamable HTTP)
└── apps/
    ├── server/          # Fastify BFF, AES-256-GCM ConnectionStore, optional self-hosted Access Gate, safe attachment proxy, static SPA host
    └── web/             # React 19 + Vite + Tailwind v4 workbench (Explorer, CodeMirror 6 Editor, Search, Canvas Graph, Schema, Activity)
```

- **Single source of truth:** Basic Memory holds all knowledge data. Studio persists only encrypted connection profiles (`DATA_DIR/connections.json`) and client UI preferences (open tabs, theme, panel sizes, virtual folders in `localStorage`).
- **Backend decoupling:** `apps/server` routes depend exclusively on `KnowledgeBackend` from `@bms/bm-adapter`, never directly on MCP JSON-RPC payloads. A future REST adapter implements `KnowledgeBackend` with zero UI changes.
- **Secret isolation:** Server-stored auth tokens/headers are encrypted with AES-256-GCM at rest and never serialized to the browser.

## 3. Visual & Interaction Architecture

- **Tone:** Technical archival workbench ("Archival Ledger" light parchment `#FAF8F4` + terracotta ink `#B4532A`; "Obsidian Studio" dark slate `#121316` + copper `#D97746`).
- **Desktop layout:** 36px top workspace bar (connection/project pill + document tabs + command palette) · 44px left activity rail · resizable left sidebar (Explorer / Search / Graph / Schemas / Activity / Connections) · central multi-tab workspace (Read / Split / Source + structured Frontmatter, Observations & Relations drawers) · resizable right Context Inspector (Local Ego-Graph, Relations, Observations, Schema check, Outline).
- **Mobile layout (`< 768px`):** Dedicated bottom navigation bar (`Files`, `Note`, `Search`, `Graph`, `More`) with full-screen views and bottom sheets instead of stacked sidebars.
