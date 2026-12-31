import { resolve } from 'node:path';
import { AuthService } from './application/auth';
import { MockClimateModel } from './application/agent/mock';
import type { PlannerModel } from './application/agent/types';
import { VertexGeminiModel } from './application/agent/vertex';
import type { Repository } from './domain/storage';
import type { Settings } from './infrastructure/config';
import { MemoryRepository } from './infrastructure/memory-repository';
import { MongoRepository } from './infrastructure/mongo-repository';
import { CachedClimateProvider, LiveClimateProvider, RecordedClimateProvider } from './infrastructure/open-meteo';
import fixture from './infrastructure/fixtures/open-meteo.json';
import { createApp } from './interface/app';
import { createRegistry } from './modules';

export async function bootstrap(
  settings: Settings,
  overrides: { repo?: Repository; model?: PlannerModel; frontendDir?: string } = {},
) {
  const repo =
    overrides.repo ??
    (settings.dbMode === 'mongo'
      ? await MongoRepository.connect(settings.mongoUri, settings.mongoDb)
      : new MemoryRepository());

  try {
    const auth = new AuthService(repo, settings);
    await auth.seedDemo();
    const provider =
      settings.dataMode === 'live' ? new LiveClimateProvider() : new RecordedClimateProvider(fixture);
    const climate = new CachedClimateProvider(provider, settings.cacheTtlSeconds * 1000);
    const model =
      overrides.model ??
      (settings.aiMode === 'live'
        ? new VertexGeminiModel({
            project: settings.gcpProject,
            location: settings.gcpLocation,
            model: settings.geminiModel,
          })
        : new MockClimateModel());
    const registry = createRegistry();
    registry.initialize(settings.enabledModules, { climate, repo, settings, model });
    const app = createApp({
      settings,
      repo,
      auth,
      registry,
      frontendDir: overrides.frontendDir ?? resolve(__dirname, '../../frontend/dist'),
    });
    return { app, repo };
  } catch (error) {
    await repo.close();
    throw error;
  }
}
