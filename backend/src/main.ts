import { resolve } from 'node:path';
import { config } from 'dotenv';
import { bootstrap } from './bootstrap';
import { loadSettings } from './infrastructure/config';

export async function main(env: NodeJS.ProcessEnv = process.env) {
  config({ path: resolve(__dirname, '../../.env'), processEnv: env, quiet: true });
  const settings = await loadSettings(env);
  const { app, repo } = await bootstrap(settings);
  const server = app.listen(settings.port, '0.0.0.0', () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : settings.port;
    console.log('ClearSky listening on http://localhost:' + port + ' (data: ' + settings.dataMode + ', AI: ' + settings.aiMode + ')');
  });

  const shutdown = () => {
    server.close(() => {
      void repo.close();
    });
    server.closeIdleConnections();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return { server, repo, shutdown };
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Startup failed');
    process.exitCode = 1;
  });
}
