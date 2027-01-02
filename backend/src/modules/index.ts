import { ModuleRegistry, type DashboardModule } from './registry';
import { climateModule } from './climate';
import { insightsModule } from './insights';
import { historyModule } from './history';

// Add new dashboard modules here.
export const dashboardModules: DashboardModule[] = [climateModule, insightsModule, historyModule];

export function createRegistry(modules: DashboardModule[] = dashboardModules): ModuleRegistry {
  const registry = new ModuleRegistry();
  for (const module of modules) registry.register(module);
  return registry;
}
