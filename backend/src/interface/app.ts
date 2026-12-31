import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z, ZodError } from 'zod';
import type { AuthService } from '../application/auth';
import { AppError } from '../domain/errors';
import type { Repository } from '../domain/storage';
import type { Settings } from '../infrastructure/config';
import type { ModuleRegistry } from '../modules/registry';

export interface AppDependencies {
  settings: Settings;
  repo: Repository;
  auth: AuthService;
  registry: ModuleRegistry;
  frontendDir?: string;
}

const email = z.string().trim().toLowerCase().email().max(254);

export function createApp({ settings, repo, auth, registry, frontendDir }: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', settings.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && settings.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const limiter = (limit: number, windowMs = 15 * 60 * 1000): RequestHandler =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => settings.nodeEnv === 'test',
      message: { error: { code: 'rate_limited', message: 'Too many requests. Please try again later.' } },
    });

  app.get('/api/health', async (_req, res) => {
    try {
      await repo.ping();
    } catch {
      throw new AppError(503, 'database_unavailable', 'Database is unavailable.');
    }
    res.json({
      status: 'ok',
      dataMode: settings.dataMode,
      aiMode: settings.aiMode,
      database: settings.dbMode,
    });
  });

  app.get('/api/auth/demo', (_req, res) => {
    const offline = settings.dataMode === 'mock' && settings.aiMode === 'mock';
    if (settings.demoEnabled && offline) {
      res.json({ enabled: true, email: settings.demoEmail, password: settings.demoPassword });
    } else {
      res.json({ enabled: false });
    }
  });

  const authLimit = limiter(30);
  app.post('/api/auth/register', authLimit, async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        email,
        password: z.string().min(8).max(128),
      })
      .parse(req.body);
    res.status(201).json(await auth.register(body.email, body.password, body.name));
  });

  app.post('/api/auth/login', authLimit, async (req, res) => {
    const body = z.object({ email, password: z.string().min(1).max(128) }).parse(req.body);
    res.json(await auth.login(body.email, body.password));
  });

  const requireAuth: RequestHandler = async (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const match = /^Bearer (.+)$/.exec(header);
    if (!match) throw new AppError(401, 'unauthorized', 'Please sign in to continue.');
    res.locals.user = await auth.authenticate(match[1]!);
    next();
  };

  app.get('/api/auth/me', requireAuth, (_req, res) => {
    res.json({ user: res.locals.user });
  });

  app.get('/api/modules', requireAuth, (_req, res) => {
    res.json({ modules: registry.list() });
  });

  const insightLimit = limiter(40);
  app.post('/api/modules/insights/ask', requireAuth, insightLimit);

  for (const { module, router } of registry.routes()) {
    app.use('/api/modules/' + module.id, requireAuth, router);
  }

  app.use('/api', (_req, _res) => {
    throw new AppError(404, 'not_found', 'API endpoint not found.');
  });

  if (frontendDir && existsSync(resolve(frontendDir, 'index.html'))) {
    app.use(express.static(frontendDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(resolve(frontendDir, 'index.html'));
    });
  }

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ZodError) {
      const message = error.issues
        .map((issue) => (issue.path.length ? issue.path.join('.') + ': ' : '') + issue.message)
        .join('; ');
      res.status(400).json({ error: { code: 'validation_error', message } });
      return;
    }
    if (error instanceof AppError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    const status = (error as { status?: number }).status;
    if (status === 400 || status === 413) {
      res.status(status).json({
        error: {
          code: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: status === 413 ? 'Request body is too large.' : 'Invalid JSON request body.',
        },
      });
      return;
    }
    console.error('Unhandled request error:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong.' } });
  };
  app.use(errors);
  return app;
}
