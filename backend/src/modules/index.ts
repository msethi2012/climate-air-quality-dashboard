import { ModuleRegistry, type DashboardModule } from './registry';
import { climateModule } from './climate';
import { insightsModule } from './insights';

// Add new dashboard modules here.
export const dashboardModules: DashboardModule[] = [climateModule, insightsModule];

export function createRegistry(modules: DashboardModule[] = dashboardModules): ModuleRegistry {
  const registry = new ModuleRegistry();
  for (const module of modules) registry.register(module);
  return registry;
}
