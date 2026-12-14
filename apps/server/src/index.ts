import { buildServer } from './app.js';
import { loadServerConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadServerConfig();
  const app = await buildServer({ config });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Basic Memory Studio server');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });

  if (!config.isLoopback && !config.accessToken) {
    app.log.warn(
      { host: config.host, port: config.port },
      'Server is bound to a non-loopback address without STUDIO_ACCESS_TOKEN. Configure STUDIO_ACCESS_TOKEN or place behind an authenticated reverse proxy.',
    );
  }
}

void main();
