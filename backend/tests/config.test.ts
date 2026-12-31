import { loadSettings, GoogleSecretReader } from '../src/infrastructure/config';

const mockAccess = jest.fn();
const mockClose = jest.fn();
jest.mock('@google-cloud/secret-manager', () => ({
  SecretManagerServiceClient: jest.fn().mockImplementation(() => ({
    accessSecretVersion: mockAccess,
    close: mockClose,
  })),
}));

describe('settings loader', () => {
  test('defaults to offline mock mode with a random signing secret', async () => {
    const a = await loadSettings({});
    const b = await loadSettings({ PORT: '' });
    expect(a.dataMode).toBe('mock');
    expect(a.aiMode).toBe('mock');
    expect(a.dbMode).toBe('memory');
    expect(a.demoEnabled).toBe(true);
    expect(a.jwtSecret).toHaveLength(96);
    expect(a.jwtSecret).not.toBe(b.jwtSecret);
  });

  test('uses the process environment by default', async () => {
    const original = process.env;
    process.env = { APP_MODE: 'mock', PORT: '9090' };
    try {
      expect((await loadSettings()).port).toBe(9090);
    } finally {
      process.env = original;
    }
  });

  test('prefers Secret Manager and falls back to environment variables', async () => {
    const read = jest.fn(async (_project: string, name: string) => {
      if (name === 'climate-jwt-secret') return 's'.repeat(40);
      if (name === 'climate-mongodb-uri') return ' ';
      return undefined;
    });
    const settings = await loadSettings({
      APP_MODE: 'live', GCP_PROJECT: 'my-project', SECRETS_PROVIDER: 'google',
      JWT_SECRET: 'e'.repeat(40), MONGODB_URI: 'mongodb://localhost:27017',
    }, { read });
    expect(settings.jwtSecret).toBe('s'.repeat(40));
    expect(settings.mongoUri).toBe('mongodb://localhost:27017');
    expect(settings.secretSources).toEqual({
      JWT_SECRET: 'secret-manager', MONGODB_URI: 'env', DEMO_USER_PASSWORD: 'default',
    });
    expect(settings.dbMode).toBe('mongo');
    expect(settings.demoEnabled).toBe(false);
    expect(read).toHaveBeenCalledWith('my-project', 'climate-jwt-secret');
  });

  test.each([
    [{ SECRETS_PROVIDER: 'google' }, 'GCP_PROJECT'],
    [{ APP_MODE: 'invalid' }, 'Invalid configuration'],
    [{ JWT_SECRET: 'short' }, 'at least 32'],
    [{ AI_MODE: 'live' }, 'JWT_SECRET'],
    [{ AI_MODE: 'live', JWT_SECRET: 'a'.repeat(32) }, 'GCP_PROJECT'],
    [{ DB_MODE: 'mongo' }, 'MONGODB_URI'],
    [{ DATA_MODE: 'live', JWT_SECRET: 'a'.repeat(32), ENABLE_DEMO_USER: 'true' }, 'DEMO_USER_PASSWORD'],
    [{ NODE_ENV: 'production', ENABLE_DEMO_USER: 'false' }, 'JWT_SECRET'],
  ])('rejects invalid settings %#', async (env, message) => {
    await expect(loadSettings(env as Record<string, string>)).rejects.toThrow(message);
  });

  test('supports mixed modes and custom demo credentials', async () => {
    const s = await loadSettings({
      DATA_MODE: 'live', JWT_SECRET: 'a'.repeat(32), ENABLE_DEMO_USER: 'true',
      DEMO_USER_PASSWORD: 'custom-demo-password', DEMO_USER_EMAIL: 'ME@example.com',
    });
    expect(s.aiMode).toBe('mock');
    expect(s.dataMode).toBe('live');
    expect(s.demoEmail).toBe('me@example.com');
    expect((await loadSettings({ DATABASE: '', DB_MODE: 'memory', MONGODB_URI: 'mongodb://x' })).dbMode).toBe('memory');
  });

  test('does not hide Secret Manager permission errors', async () => {
    await expect(loadSettings(
      { SECRETS_PROVIDER: 'google', GCP_PROJECT: 'p', JWT_SECRET: 'a'.repeat(32) },
      { read: async () => { throw new Error('permission denied'); } },
    )).rejects.toThrow('Unable to read');
  });

  test('reads Google secrets and closes the client', async () => {
    const reader = new GoogleSecretReader();
    mockClose.mockResolvedValue(undefined);
    mockAccess.mockResolvedValueOnce([{ payload: { data: Buffer.from('value') } }]);
    await expect(reader.read('p', 'name')).resolves.toBe('value');
    expect(mockAccess).toHaveBeenCalledWith({ name: 'projects/p/secrets/name/versions/latest' });
    mockAccess.mockResolvedValueOnce([{}]);
    await expect(reader.read('p', 'name')).resolves.toBeUndefined();
    mockAccess.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 5 }));
    await expect(reader.read('p', 'name')).resolves.toBeUndefined();
    mockAccess.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 7 }));
    await expect(reader.read('p', 'name')).rejects.toThrow('denied');
    expect(mockClose).toHaveBeenCalledTimes(4);
  });
});
