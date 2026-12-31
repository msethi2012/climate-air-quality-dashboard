import type { Router } from 'express';
import type { z } from 'zod';
import type { ClimateProvider } from '../infrastructure/open-meteo';
import type { Repository } from '../domain/storage';
import type { Settings } from '../infrastructure/config';
import type { PlannerModel } from '../application/agent/types';

export interface ToolContext {
  userId: string;
}

export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, context: ToolContext): Promise<unknown>;
}

export function defineTool<T extends Record<string, unknown>>(definition: {
  name: string;
  description: string;
  schema: z.ZodType<T>;
  parameters: Record<string, unknown>;
  run(args: T, context: ToolContext): Promise<unknown>;
}): AgentTool {
  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    async execute(args, context) {
      return definition.run(definition.schema.parse(args), context);
    },
  };
}

export interface ModuleContext {
  climate: ClimateProvider;
  repo: Repository;
  settings: Settings;
  model: PlannerModel;
  tools(): AgentTool[];
}

export interface DashboardModule {
  id: string;
  title: string;
  description: string;
  dependencies?: string[];
  routes(context: ModuleContext): Router;
  tools?(context: ModuleContext): AgentTool[];
}

export class ModuleRegistry {
  private readonly available = new Map<string, DashboardModule>();
  private active: DashboardModule[] = [];
  private mounted: { module: DashboardModule; router: Router }[] = [];
  private toolMap = new Map<string, AgentTool>();

  register(module: DashboardModule): this {
    if (this.mounted.length || this.active.length) throw new Error('Registry is already initialized.');
    if (!/^[a-z][a-z0-9-]*$/.test(module.id)) throw new Error(`Invalid module id: ${module.id}`);
    if (this.available.has(module.id)) throw new Error(`Duplicate module: ${module.id}`);
    this.available.set(module.id, module);
    return this;
  }

  initialize(ids: string[], context: Omit<ModuleContext, 'tools'>): void {
    if (this.active.length) throw new Error('Registry is already initialized.');
    const selected: DashboardModule[] = [];
    const visiting = new Set<string>();
    const visit = (id: string): void => {
      if (selected.some((m) => m.id === id)) return;
      const module = this.available.get(id);
      if (!module) throw new Error(`Unknown module: ${id}`);
      if (visiting.has(id)) throw new Error(`Circular module dependency: ${id}`);
      visiting.add(id);
      for (const dependency of module.dependencies ?? []) visit(dependency);
      visiting.delete(id);
      selected.push(module);
    };
    ids.forEach(visit);

    const full: ModuleContext = { ...context, tools: () => [...this.toolMap.values()] };
    for (const module of selected) {
      for (const tool of module.tools?.(full) ?? []) {
        if (this.toolMap.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
        this.toolMap.set(tool.name, tool);
      }
    }
    this.mounted = selected.map((module) => ({ module, router: module.routes(full) }));
    this.active = selected;
  }

  list() {
    return this.active.map(({ id, title, description }) => ({
      id,
      title,
      description,
      path: `/api/modules/${id}`,
    }));
  }

  routes() {
    return this.mounted;
  }

  tools(): AgentTool[] {
    return [...this.toolMap.values()];
  }
}
