import path from 'node:path';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  masterKeyHex: string | null;
  accessToken: string | null;
  cookieSecure: boolean;
  corsOrigins: string[];
  webDistDir: string;
  isLoopback: boolean;
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1'
  );
}

export function loadServerConfig(
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const host = env['HOST']?.trim() || '127.0.0.1';
  const port = Number.parseInt(env['PORT'] ?? '3840', 10);
  const dataDir = path.resolve(env['DATA_DIR']?.trim() || './data');
  const masterKeyHex = env['STUDIO_MASTER_KEY']?.trim() || null;
  const accessToken = env['STUDIO_ACCESS_TOKEN']?.trim() || null;
  const cookieSecure = env['STUDIO_COOKIE_SECURE']?.trim().toLowerCase() === 'true';
  const corsOrigins = (env['STUDIO_CORS_ORIGINS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const webDistDir = path.resolve(
    env['WEB_DIST_DIR']?.trim() ||
      path.resolve(process.cwd(), 'apps/web/dist'),
  );

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 3840,
    dataDir,
    masterKeyHex,
    accessToken,
    cookieSecure,
    corsOrigins,
    webDistDir,
    isLoopback: isLoopbackHost(host),
  };
}
