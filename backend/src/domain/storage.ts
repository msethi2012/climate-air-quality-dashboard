import type { Location } from './cities';

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  ok: boolean;
}

export interface Insight {
  id: string;
  userId: string;
  question: string;
  city: string;
  answer: string;
  mode: 'mock' | 'live';
  trace: ToolTrace[];
  createdAt: string;
}

export interface Repository {
  createUser(user: User): Promise<void>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  listFavorites(userId: string): Promise<Location[]>;
  addFavorite(userId: string, key: string, location: Location): Promise<void>;
  removeFavorite(userId: string, key: string): Promise<boolean>;
  saveInsight(insight: Insight): Promise<void>;
  listInsights(userId: string, limit: number): Promise<Insight[]>;
  clearInsights(userId: string): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;
}
