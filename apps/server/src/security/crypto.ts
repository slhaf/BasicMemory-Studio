import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface EncryptedBlob {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

export async function loadOrCreateMasterKey(params: {
  dataDir: string;
  masterKeyHex: string | null;
}): Promise<Buffer> {
  if (params.masterKeyHex) {
    if (!/^[a-fA-F0-9]{64}$/.test(params.masterKeyHex)) {
      throw new Error(
        'STUDIO_MASTER_KEY must be a 64-character hex string (32 bytes).',
      );
    }
    return Buffer.from(params.masterKeyHex, 'hex');
  }

  await fs.mkdir(params.dataDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(params.dataDir, '.master.key');

  try {
    const existing = (await fs.readFile(keyPath, 'utf8')).trim();
    if (!/^[a-fA-F0-9]{64}$/.test(existing)) {
      throw new Error(
        `Master key file at ${keyPath} is corrupted (expected 64 hex chars). Refusing to overwrite to protect existing encrypted connections.`,
      );
    }
    return Buffer.from(existing, 'hex');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  const key = crypto.randomBytes(32);
  await fs.writeFile(keyPath, `${key.toString('hex')}\n`, { mode: 0o600 });
  return key;
}

export function encryptJson(value: unknown, key: Buffer): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

export function decryptJson<T>(blob: EncryptedBlob, key: Buffer): T {
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAccessSessionCookie(
  accessToken: string,
  masterKey: Buffer,
  epoch: number,
  ttlSeconds = 60 * 60 * 24 * 14,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${epoch}.${exp}`;
  const sig = crypto
    .createHmac('sha256', masterKey)
    .update(`bms-session:${payload}:${accessToken}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAccessSessionCookie(
  cookieValue: string | undefined,
  accessToken: string,
  masterKey: Buffer,
  minEpoch: number,
): boolean {
  if (!cookieValue) return false;
  const parts = cookieValue.split('.');
  if (parts.length !== 3) return false;
  const [epochStr, expStr, sig] = parts;
  if (!epochStr || !expStr || !sig) return false;
  const epoch = Number.parseInt(epochStr, 10);
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(epoch) || !Number.isFinite(exp)) return false;
  if (epoch < minEpoch) return false;
  if (Math.floor(Date.now() / 1000) >= exp) return false;

  const expectedSig = crypto
    .createHmac('sha256', masterKey)
    .update(`bms-session:${epochStr}.${expStr}:${accessToken}`)
    .digest('base64url');
  return timingSafeStringEqual(sig, expectedSig);
}
