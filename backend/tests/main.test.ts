import { main } from '../src/main';

test('starts the HTTP server and shuts down cleanly', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const running = await main({ PORT: '0', NODE_ENV: 'test' });
  try {
    if (!running.server.listening) {
      await new Promise<void>((resolve) => running.server.once('listening', resolve));
    }
    const address = running.server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not start');
    await new Promise<void>((resolve, reject) => {
      const http = require('node:http') as typeof import('node:http');
      http.get('http://127.0.0.1:' + address.port + '/api/health', (response) => {
        response.resume();
        response.on('end', () => {
          expect(response.statusCode).toBe(200);
          resolve();
        });
      }).on('error', reject);
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ClearSky listening'));
  } finally {
    await new Promise<void>((resolve) => {
      running.server.once('close', () => setImmediate(resolve));
      running.shutdown();
    });
    process.removeListener('SIGTERM', running.shutdown);
    process.removeListener('SIGINT', running.shutdown);
    log.mockRestore();
  }
});
