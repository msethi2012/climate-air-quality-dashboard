import type { Location } from '../domain/cities';
import { AppError } from '../domain/errors';
import type { Insight, Repository, User } from '../domain/storage';

export class MemoryRepository implements Repository {
  private users = new Map<string, User>();
  private favorites = new Map<string, Map<string, Location>>();
  private insights: Insight[] = [];

  async createUser(user: User): Promise<void> {
    if ([...this.users.values()].some((u) => u.email === user.email)) {
      throw new AppError(409, 'email_taken', 'An account with this email already exists.');
    }
    this.users.set(user.id, structuredClone(user));
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const user = [...this.users.values()].find((u) => u.email === email);
    return user ? structuredClone(user) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const user = this.users.get(id);
    return user ? structuredClone(user) : null;
  }

  async listFavorites(userId: string): Promise<Location[]> {
    return structuredClone([...(this.favorites.get(userId)?.values() ?? [])]);
  }

  async addFavorite(userId: string, key: string, location: Location): Promise<void> {
    let entries = this.favorites.get(userId);
    if (!entries) {
      entries = new Map();
      this.favorites.set(userId, entries);
    }
    entries.set(key, structuredClone(location));
  }

  async removeFavorite(userId: string, key: string): Promise<boolean> {
    return this.favorites.get(userId)?.delete(key) ?? false;
  }

  async saveInsight(insight: Insight): Promise<void> {
    this.insights.push(structuredClone(insight));
    const own = this.insights.filter((i) => i.userId === insight.userId);
    if (own.length > 50) {
      const oldest = own[0]!.id;
      this.insights = this.insights.filter((i) => i.id !== oldest);
    }
  }

  async listInsights(userId: string, limit: number): Promise<Insight[]> {
    return structuredClone(
      this.insights
        .filter((i) => i.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async clearInsights(userId: string): Promise<void> {
    this.insights = this.insights.filter((i) => i.userId !== userId);
  }

  async ping(): Promise<void> {}
  async close(): Promise<void> {}
}
