import type { ComponentType, Dispatch, SetStateAction } from 'react';
import type { Location } from './../types';

export interface ModuleProps {
  cities: Location[];
  selected: Location;
  setSelected: (location: Location) => void;
  favorites: Location[];
  setFavorites: Dispatch<SetStateAction<Location[]>>;
  openInsights?: () => void;
}

export interface FrontendModule {
  id: string;
  shortTitle: string;
  icon: string;
  component: ComponentType<ModuleProps>;
}

const modules = new Map<string, FrontendModule>();

export function registerFrontendModule(module: FrontendModule): void {
  if (modules.has(module.id)) throw new Error('Duplicate frontend module: ' + module.id);
  modules.set(module.id, module);
}

export function getFrontendModule(id: string): FrontendModule | undefined {
  return modules.get(id);
}
