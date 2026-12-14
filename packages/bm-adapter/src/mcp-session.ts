import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  StudioError,
  type ConnectionAuth,
  type ServerCapabilities,
} from '@bms/shared';
import type { RawMcpToolResult } from './envelope.js';

export interface McpSessionOptions {
  url: string;
  auth: ConnectionAuth;
  timeoutMs?: number;
  clientName?: string;
  clientVersion?: string;
}

function buildAuthHeaders(auth: ConnectionAuth): Record<string, string> {
  switch (auth.kind) {
    case 'none':
      return {};
    case 'bearer':
      return { Authorization: `Bearer ${auth.token}` };
    case 'basic': {
      const encoded = Buffer.from(`${auth.username}:${auth.password}`).toString(
        'base64',
      );
      return { Authorization: `Basic ${encoded}` };
    }
    case 'headers':
      return { ...auth.headers };
  }
}

function isSessionExpiredError(err: unknown): boolean {
  if (err instanceof StreamableHTTPError) {
    return err.code === 404;
  }
  if (err instanceof Error) {
    return (
      /\b404\b/.test(err.message) && /session not found/i.test(err.message)
    );
  }
  return false;
}

function mapTransportError(err: unknown, url: string): StudioError {
  if (err instanceof StudioError) return err;

  if (err instanceof StreamableHTTPError) {
    if (err.code === 401) {
      return new StudioError({
        code: 'AUTH_REQUIRED',
        message: `Authentication required by MCP server (${err.code}): ${err.message}`,
        httpStatus: 401,
        cause: err,
      });
    }
    if (err.code === 403) {
      return new StudioError({
        code: 'FORBIDDEN',
        message: `MCP server rejected credentials or origin (${err.code}): ${err.message}`,
        httpStatus: 403,
        cause: err,
      });
    }
    if (err.code === 404) {
      return new StudioError({
        code: 'SESSION_EXPIRED',
        message: `MCP session expired or endpoint not found at ${url}`,
        httpStatus: 502,
        cause: err,
      });
    }
    return new StudioError({
      code: 'CONNECTION_FAILED',
      message: `MCP HTTP error ${err.code}: ${err.message}`,
      httpStatus: 502,
      cause: err,
    });
  }

  const msg = err instanceof Error ? err.message : String(err);
  return new StudioError({
    code: 'CONNECTION_FAILED',
    message: `Failed to communicate with Basic Memory MCP server at ${url}: ${msg}`,
    httpStatus: 502,
    cause: err,
  });
}

export class McpSessionManager {
  private readonly url: URL;
  private readonly authHeaders: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly clientName: string;
  private readonly clientVersion: string;

  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  private connecting: Promise<Client> | null = null;
  private cachedCapabilities: ServerCapabilities | null = null;

  constructor(options: McpSessionOptions) {
    this.url = new URL(options.url);
    this.authHeaders = buildAuthHeaders(options.auth);
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.clientName = options.clientName ?? 'basic-memory-studio';
    this.clientVersion = options.clientVersion ?? '0.1.0';
  }

  get sessionId(): string | undefined {
    return this.transport?.sessionId;
  }

  private createFetch(): typeof fetch {
    const authHeaders = this.authHeaders;
    const timeoutMs = this.timeoutMs;
    return async (input, init) => {
      const headers = new Headers(init?.headers);
      for (const [k, v] of Object.entries(authHeaders)) {
        headers.set(k, v);
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal;

      return fetch(input, { ...init, headers, signal, redirect: 'error' });
    };
  }

  private async connectFresh(): Promise<Client> {
    const client = new Client(
      { name: this.clientName, version: this.clientVersion },
      { capabilities: {} },
    );
    const transport = new StreamableHTTPClientTransport(this.url, {
      fetch: this.createFetch(),
      reconnectionOptions: {
        initialReconnectionDelay: 1000,
        maxReconnectionDelay: 15000,
        reconnectionDelayGrowFactor: 1.5,
        maxRetries: 2,
      },
    });

    try {
      await client.connect(transport);
      this.client = client;
      this.transport = transport;
      return client;
    } catch (err) {
      await client.close().catch(() => {});
      throw mapTransportError(err, this.url.toString());
    }
  }

  async getClient(): Promise<Client> {
    if (this.client) return this.client;
    if (!this.connecting) {
      this.connecting = this.connectFresh().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  async reset(expectedClient?: Client): Promise<void> {
    if (expectedClient && this.client !== expectedClient) {
      return;
    }
    const oldClient = this.client;
    this.client = null;
    this.transport = null;
    this.cachedCapabilities = null;
    if (oldClient) {
      await oldClient.close().catch(() => {});
    }
  }

  private async withSessionRecovery<T>(
    operation: (client: Client) => Promise<T>,
    retryOn404 = true,
  ): Promise<T> {
    const client = await this.getClient();
    try {
      return await operation(client);
    } catch (err) {
      if (retryOn404 && isSessionExpiredError(err)) {
        await this.reset(client);
        const freshClient = await this.getClient();
        try {
          return await operation(freshClient);
        } catch (retryErr) {
          throw mapTransportError(retryErr, this.url.toString());
        }
      }
      throw mapTransportError(err, this.url.toString());
    }
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { retryOn404?: boolean } = {},
  ): Promise<RawMcpToolResult> {
    const cleanedArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args)) {
      if (v !== undefined) {
        cleanedArgs[k] = v;
      }
    }

    const res = await this.withSessionRecovery(
      (client) => client.callTool({ name, arguments: cleanedArgs }),
      options.retryOn404 ?? true,
    );
    return res as RawMcpToolResult;
  }

  async readResource(uri: string): Promise<{ text: string; mimeType?: string } | null> {
    try {
      const res = await this.withSessionRecovery(
        (client) => client.readResource({ uri }),
        true,
      );
      const first = res.contents[0];
      if (!first) return null;
      if ('text' in first && typeof first.text === 'string') {
        return { text: first.text, mimeType: first.mimeType };
      }
      return null;
    } catch {
      return null;
    }
  }

  async inspectCapabilities(forceRefresh = false): Promise<ServerCapabilities> {
    if (this.cachedCapabilities && !forceRefresh) {
      return this.cachedCapabilities;
    }

    const [client, toolsRes, templatesRes] = await this.withSessionRecovery(
      async (c) => {
        const tools = await c.listTools();
        const templates = await c
          .listResourceTemplates()
          .catch(() => ({ resourceTemplates: [] }));
        return [c, tools, templates] as const;
      },
      true,
    );

    const serverVersion = client.getServerVersion();
    const availableTools = toolsRes.tools.map((t) => t.name);
    const toolSet = new Set(availableTools);
    const bmReadTool = toolsRes.tools.find((t) => t.name === 'bm_read');
    const bmReadProps =
      bmReadTool?.inputSchema &&
      typeof bmReadTool.inputSchema === 'object' &&
      'properties' in bmReadTool.inputSchema &&
      bmReadTool.inputSchema.properties &&
      typeof bmReadTool.inputSchema.properties === 'object'
        ? Object.keys(bmReadTool.inputSchema.properties)
        : [];

    const supportsProjectInfoResource = templatesRes.resourceTemplates.some(
      (t) => t.uriTemplate.includes('/info'),
    );

    const capabilities: ServerCapabilities = {
      serverName: serverVersion?.name ?? 'Basic Memory',
      serverVersion: serverVersion?.version ?? 'unknown',
      protocolVersion: this.transport?.protocolVersion ?? '2025-06-18',
      availableTools,
      isReadOnly: !toolSet.has('bm_write'),
      canDeleteProject: toolSet.has('bm_project_delete'),
      supportsVersions:
        bmReadProps.includes('versions') || bmReadProps.includes('version'),
      supportsProjectInfoResource,
    };

    this.cachedCapabilities = capabilities;
    return capabilities;
  }

  async dispose(): Promise<void> {
    const transport = this.transport;
    if (transport) {
      await transport.terminateSession().catch(() => {});
    }
    await this.reset();
  }
}
