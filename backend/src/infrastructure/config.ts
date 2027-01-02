import { randomBytes } from 'node:crypto';
import { z } from 'zod';

export const SECRET_NAMES = {
  JWT_SECRET: 'climate-jwt-secret',
  MONGODB_URI: 'climate-mongodb-uri',
  DEMO_USER_PASSWORD: 'climate-demo-user-password',
} as const;

export type SecretKey = keyof typeof SECRET_NAMES;
export type Env = Record<string, string | undefined>;

export interface SecretReader {
  read(project: string, name: string): Promise<string | undefined>;
}

export class GoogleSecretReader implements SecretReader {
  async read(project: string, name: string): Promise<string | undefined> {
    const { SecretManagerServiceClient } = await import('@google-cloud/secret-manager');
    const client = new SecretManagerServiceClient();
    try {
      const [version] = await client.accessSecretVersion({
        name: `projects/${project}/secrets/${name}/versions/latest`,
      });
      const data = version.payload?.data;
      return data ? data.toString() : undefined;
    } catch (error) {
      if ((error as { code?: number }).code === 5) return undefined;
      throw error;
    } finally {
      await client.close();
    }
  }
}

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

const schema = z.object({
  APP_MODE: z.enum(['mock', 'live']).default('mock'),
  DATA_MODE: z.enum(['mock', 'live']).optional(),
  AI_MODE: z.enum(['mock', 'live']).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  SECRETS_PROVIDER: z.enum(['env', 'google']).default('env'),
  GCP_PROJECT: z.string().default(''),
  GCP_LOCATION: z.string().default('global'),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  DB_MODE: z.enum(['memory', 'mongo']).optional(),
  JWT_SECRET: z.string().optional(),
  MONGODB_URI: z.string().optional(),
  MONGODB_DB: z.string().default('climate_dashboard'),
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().min(60).max(604800).default(43200),
  ENABLE_DEMO_USER: bool,
  DEMO_USER_EMAIL: z.string().email().default('demo@example.com'),
  DEMO_USER_PASSWORD: z.string().min(8).max(128).optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(86400).default(600),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  ENABLED_MODULES: z.string().default('climate,insights,history'),
});

export interface Settings {
  appMode: 'mock' | 'live';
  dataMode: 'mock' | 'live';
  aiMode: 'mock' | 'live';
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  secretsProvider: 'env' | 'google';
  gcpProject: string;
  gcpLocation: string;
  geminiModel: string;
  dbMode: 'memory' | 'mongo';
  jwtSecret: string;
  mongoUri: string;
  mongoDb: string;
  jwtExpiresInSeconds: number;
  demoEnabled: boolean;
  demoEmail: string;
  demoPassword: string;
  corsOrigins: string[];
  cacheTtlSeconds: number;
  trustProxy: number;
  enabledModules: string[];
  secretSources: Record<SecretKey, 'secret-manager' | 'env' | 'default'>;
}

function clean(env: Env): Env {
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''));
}

export async function loadSettings(
  input: Env = process.env,
  reader: SecretReader = new GoogleSecretReader(),
): Promise<Settings> {
  const env = clean(input);
  const provider = z.enum(['env', 'google']).parse(env.SECRETS_PROVIDER ?? 'env');
  const secretSources: Settings['secretSources'] = {
    JWT_SECRET: 'default',
    MONGODB_URI: 'default',
    DEMO_USER_PASSWORD: 'default',
  };

  if (provider === 'google' && !env.GCP_PROJECT) {
    throw new Error('GCP_PROJECT is required when SECRETS_PROVIDER=google.');
  }

  await Promise.all(
    (Object.keys(SECRET_NAMES) as SecretKey[]).map(async (key) => {
      let value: string | undefined;
      if (provider === 'google') {
        try {
          value = await reader.read(env.GCP_PROJECT!, SECRET_NAMES[key]);
        } catch {
          throw new Error(`Unable to read ${SECRET_NAMES[key]} from Google Secret Manager.`);
        }
      }
      if (value !== undefined && value.trim() !== '') {
        env[key] = value;
        secretSources[key] = 'secret-manager';
      } else if (env[key]) {
        secretSources[key] = 'env';
      }
    }),
  );

  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid configuration: ${fields}.`);
  }
  const c = parsed.data;
  const dataMode = c.DATA_MODE ?? c.APP_MODE;
  const aiMode = c.AI_MODE ?? c.APP_MODE;
  const dbMode = c.DB_MODE ?? (c.MONGODB_URI ? 'mongo' : 'memory');
  const demoEnabled = c.ENABLE_DEMO_USER ?? (dataMode === 'mock' && aiMode === 'mock');

  if (c.JWT_SECRET && c.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters.');
  }
  const live = c.APP_MODE === 'live' || dataMode === 'live' || aiMode === 'live';
  if (!c.JWT_SECRET && (live || (c.NODE_ENV === 'production' && !demoEnabled))) {
    throw new Error('JWT_SECRET is required for live mode and non-demo production deployments.');
  }
  if (aiMode === 'live' && !c.GCP_PROJECT) {
    throw new Error('GCP_PROJECT is required when Gemini on Vertex AI is enabled.');
  }
  if (dbMode === 'mongo' && !c.MONGODB_URI) {
    throw new Error('MONGODB_URI is required when DB_MODE=mongo.');
  }
  if (demoEnabled && live && !c.DEMO_USER_PASSWORD) {
    throw new Error('Set DEMO_USER_PASSWORD to enable the demo user in live mode.');
  }

  return {
    appMode: c.APP_MODE,
    dataMode,
    aiMode,
    nodeEnv: c.NODE_ENV,
    port: c.PORT,
    secretsProvider: provider,
    gcpProject: c.GCP_PROJECT,
    gcpLocation: c.GCP_LOCATION,
    geminiModel: c.GEMINI_MODEL,
    dbMode,
    jwtSecret: c.JWT_SECRET ?? randomBytes(48).toString('hex'),
    mongoUri: c.MONGODB_URI ?? '',
    mongoDb: c.MONGODB_DB,
    jwtExpiresInSeconds: c.JWT_EXPIRES_IN_SECONDS,
    demoEnabled,
    demoEmail: c.DEMO_USER_EMAIL.toLowerCase(),
    demoPassword: c.DEMO_USER_PASSWORD ?? 'ClimateDemo123!',
    corsOrigins: c.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    cacheTtlSeconds: c.CACHE_TTL_SECONDS,
    trustProxy: c.TRUST_PROXY,
    enabledModules: c.ENABLED_MODULES.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secretSources,
  };
}
