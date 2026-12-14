import { McpKnowledgeBackend, type KnowledgeBackend } from '@bms/bm-adapter';
import type { ConnectionAuth, ConnectionHealth } from '@bms/shared';
import type {
  ConnectionStore,
  ResolvedConnectionProfile,
} from '../storage/connection-store.js';

export type BackendFactory = (profile: {
  url: string;
  auth: ConnectionAuth;
  timeoutMs: number;
}) => KnowledgeBackend;

export const defaultBackendFactory: BackendFactory = (profile) =>
  new McpKnowledgeBackend({
    url: profile.url,
    auth: profile.auth,
    timeoutMs: profile.timeoutMs,
  });

export class BackendPool {
  private readonly entries = new Map<
    string,
    { backend: KnowledgeBackend; updatedAt: string }
  >();
  private readonly store: ConnectionStore;
  private readonly factory: BackendFactory;

  constructor(params: {
    store: ConnectionStore;
    factory?: BackendFactory;
  }) {
    this.store = params.store;
    this.factory = params.factory ?? defaultBackendFactory;
  }

  async get(connectionId: string): Promise<{
    profile: ResolvedConnectionProfile;
    backend: KnowledgeBackend;
  }> {
    const profile = await this.store.getResolved(connectionId);
    const existing = this.entries.get(connectionId);
    if (existing && existing.updatedAt === profile.updatedAt) {
      return { profile, backend: existing.backend };
    }

    if (existing) {
      await existing.backend.dispose().catch(() => {});
      this.entries.delete(connectionId);
    }

    const backend = this.factory({
      url: profile.url,
      auth: profile.auth,
      timeoutMs: profile.timeoutMs,
    });
    this.entries.set(connectionId, { backend, updatedAt: profile.updatedAt });
    return { profile, backend };
  }

  async testConnection(connectionId: string): Promise<ConnectionHealth> {
    const { backend } = await this.get(connectionId);
    const health = await backend.connectAndInspect();
    this.store.setHealth(connectionId, health);
    return health;
  }

  async testDraft(input: {
    url: string;
    auth: ConnectionAuth;
    timeoutMs: number;
  }): Promise<ConnectionHealth> {
    const backend = this.factory(input);
    try {
      return await backend.connectAndInspect();
    } finally {
      await backend.dispose().catch(() => {});
    }
  }

  async invalidate(connectionId: string): Promise<void> {
    const existing = this.entries.get(connectionId);
    if (!existing) return;
    this.entries.delete(connectionId);
    await existing.backend.dispose().catch(() => {});
  }

  async disposeAll(): Promise<void> {
    const all = Array.from(this.entries.values());
    this.entries.clear();
    await Promise.all(all.map((e) => e.backend.dispose().catch(() => {})));
  }
}
