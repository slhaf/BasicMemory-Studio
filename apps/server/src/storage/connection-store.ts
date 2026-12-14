import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ConnectionAuthSchema,
  ConnectionInputSchema,
  StudioError,
  type ConnectionAuth,
  type ConnectionHealth,
  type ConnectionInput,
  type PublicConnectionAuth,
  type PublicConnectionProfile,
} from '@bms/shared';
import {
  decryptJson,
  encryptJson,
  type EncryptedBlob,
} from '../security/crypto.js';

interface StoredConnectionRecord {
  id: string;
  name: string;
  url: string;
  encryptedAuth: EncryptedBlob;
  defaultProject: string | null;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
}

interface StoredConnectionsFile {
  version: 1;
  connections: StoredConnectionRecord[];
}

export interface ResolvedConnectionProfile {
  id: string;
  name: string;
  url: string;
  auth: ConnectionAuth;
  defaultProject: string | null;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
}

function maskToken(token: string): string {
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

export function toPublicAuth(auth: ConnectionAuth): PublicConnectionAuth {
  switch (auth.kind) {
    case 'none':
      return { kind: 'none', configured: false };
    case 'bearer':
      return {
        kind: 'bearer',
        configured: true,
        preview: maskToken(auth.token),
      };
    case 'basic':
      return {
        kind: 'basic',
        configured: true,
        username: auth.username,
      };
    case 'headers':
      return {
        kind: 'headers',
        configured: Object.keys(auth.headers).length > 0,
        headerNames: Object.keys(auth.headers),
      };
  }
}

export class ConnectionStore {
  private readonly filePath: string;
  private readonly masterKey: Buffer;
  private readonly healthCache = new Map<string, ConnectionHealth>();
  private records: StoredConnectionRecord[] = [];
  private loaded = false;

  constructor(params: { dataDir: string; masterKey: Buffer }) {
    this.filePath = path.join(params.dataDir, 'connections.json');
    this.masterKey = params.masterKey;
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredConnectionsFile;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.connections)) {
        this.records = parsed.connections;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
      this.records = [];
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    const payload: StoredConnectionsFile = {
      version: 1,
      connections: this.records,
    };
    const tmpPath = `${this.filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), {
      mode: 0o600,
    });
    await fs.rename(tmpPath, this.filePath);
  }

  private decryptAuth(record: StoredConnectionRecord): ConnectionAuth {
    const raw = decryptJson<unknown>(record.encryptedAuth, this.masterKey);
    return ConnectionAuthSchema.parse(raw);
  }

  private toPublic(record: StoredConnectionRecord): PublicConnectionProfile {
    const auth = this.decryptAuth(record);
    return {
      id: record.id,
      name: record.name,
      url: record.url,
      auth: toPublicAuth(auth),
      defaultProject: record.defaultProject,
      timeoutMs: record.timeoutMs,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      health: this.healthCache.get(record.id),
    };
  }

  setHealth(id: string, health: ConnectionHealth): void {
    this.healthCache.set(id, health);
  }

  async listPublic(): Promise<PublicConnectionProfile[]> {
    await this.init();
    return this.records.map((r) => this.toPublic(r));
  }

  async getPublic(id: string): Promise<PublicConnectionProfile> {
    await this.init();
    const record = this.records.find((r) => r.id === id);
    if (!record) {
      throw new StudioError({
        code: 'NOT_FOUND',
        message: `Connection '${id}' not found`,
      });
    }
    return this.toPublic(record);
  }

  async getResolved(id: string): Promise<ResolvedConnectionProfile> {
    await this.init();
    const record = this.records.find((r) => r.id === id);
    if (!record) {
      throw new StudioError({
        code: 'NOT_FOUND',
        message: `Connection '${id}' not found`,
      });
    }
    return {
      id: record.id,
      name: record.name,
      url: record.url,
      auth: this.decryptAuth(record),
      defaultProject: record.defaultProject,
      timeoutMs: record.timeoutMs,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  async create(rawInput: ConnectionInput): Promise<PublicConnectionProfile> {
    await this.init();
    const input = ConnectionInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const record: StoredConnectionRecord = {
      id: crypto.randomUUID(),
      name: input.name,
      url: input.url,
      encryptedAuth: encryptJson(input.auth, this.masterKey),
      defaultProject: input.defaultProject ?? null,
      timeoutMs: input.timeoutMs,
      createdAt: now,
      updatedAt: now,
    };
    this.records.push(record);
    await this.persist();
    return this.toPublic(record);
  }

  async update(
    id: string,
    rawInput: ConnectionInput,
  ): Promise<PublicConnectionProfile> {
    await this.init();
    const idx = this.records.findIndex((r) => r.id === id);
    const existing = idx >= 0 ? this.records[idx] : undefined;
    if (!existing) {
      throw new StudioError({
        code: 'NOT_FOUND',
        message: `Connection '${id}' not found`,
      });
    }

    const input = ConnectionInputSchema.parse(rawInput);
    if (input.keepExistingAuth && input.url !== existing.url) {
      throw new StudioError({
        code: 'INVALID_ARGUMENTS',
        message:
          'Cannot keep existing credentials when changing the MCP endpoint URL. Re-enter credentials or reset auth.',
      });
    }
    const encryptedAuth = input.keepExistingAuth
      ? existing.encryptedAuth
      : encryptJson(input.auth, this.masterKey);

    const updated: StoredConnectionRecord = {
      ...existing,
      name: input.name,
      url: input.url,
      encryptedAuth,
      defaultProject: input.defaultProject ?? null,
      timeoutMs: input.timeoutMs,
      updatedAt: new Date().toISOString(),
    };
    this.records[idx] = updated;
    this.healthCache.delete(id);
    await this.persist();
    return this.toPublic(updated);
  }

  async remove(id: string): Promise<void> {
    await this.init();
    const before = this.records.length;
    this.records = this.records.filter((r) => r.id !== id);
    if (this.records.length === before) {
      throw new StudioError({
        code: 'NOT_FOUND',
        message: `Connection '${id}' not found`,
      });
    }
    this.healthCache.delete(id);
    await this.persist();
  }
}
