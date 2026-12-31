import { MongoClient, type Collection } from 'mongodb';
import type { Location } from '../domain/cities';
import { AppError } from '../domain/errors';
import type { Insight, Repository, User } from '../domain/storage';

type Doc<T> = T & { _id: string };
type Favorite = { _id: string; userId: string; location: Location; createdAt: string };

function strip<T>(doc: Doc<T> | null): T | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  void _id;
  return rest as unknown as T;
}

export class MongoRepository implements Repository {
  private readonly users: Collection<Doc<User>>;
  private readonly favorites: Collection<Favorite>;
  private readonly insights: Collection<Doc<Insight>>;

  constructor(readonly client: MongoClient, database: string) {
    const db = client.db(database);
    this.users = db.collection<Doc<User>>('users');
    this.favorites = db.collection<Favorite>('favorites');
    this.insights = db.collection<Doc<Insight>>('insights');
  }

  static async connect(uri: string, database: string): Promise<MongoRepository> {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    try {
      await client.connect();
      const repo = new MongoRepository(client, database);
      await repo.init();
      return repo;
    } catch (error) {
      await client.close();
      throw error;
    }
  }

  async init(): Promise<void> {
    await this.users.createIndex({ email: 1 }, { unique: true });
    await this.favorites.createIndex({ userId: 1, createdAt: 1 });
    await this.insights.createIndex({ userId: 1, createdAt: -1 });
  }

  async createUser(user: User): Promise<void> {
    try {
      await this.users.insertOne({ ...user, _id: user.id });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new AppError(409, 'email_taken', 'An account with this email already exists.');
      }
      throw error;
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    return strip<User>(await this.users.findOne({ email }));
  }

  async findUserById(id: string): Promise<User | null> {
    return strip<User>(await this.users.findOne({ _id: id }));
  }

  async listFavorites(userId: string): Promise<Location[]> {
    const docs = await this.favorites.find({ userId }).sort({ createdAt: 1 }).toArray();
    return docs.map((d) => d.location);
  }

  async addFavorite(userId: string, key: string, location: Location): Promise<void> {
    await this.favorites.updateOne(
      { _id: `${userId}:${key}` },
      { $setOnInsert: { userId, location, createdAt: new Date().toISOString() } },
      { upsert: true },
    );
  }

  async removeFavorite(userId: string, key: string): Promise<boolean> {
    const result = await this.favorites.deleteOne({ _id: `${userId}:${key}`, userId });
    return result.deletedCount > 0;
  }

  async saveInsight(insight: Insight): Promise<void> {
    await this.insights.insertOne({ ...insight, _id: insight.id });
    const extra = await this.insights
      .find({ userId: insight.userId })
      .sort({ createdAt: -1 })
      .skip(50)
      .toArray();
    if (extra.length > 0) {
      await this.insights.deleteMany({ userId: insight.userId, _id: { $in: extra.map((d) => d._id) } });
    }
  }

  async listInsights(userId: string, limit: number): Promise<Insight[]> {
    const docs = await this.insights.find({ userId }).sort({ createdAt: -1 }).limit(limit).toArray();
    return docs.map((d) => strip<Insight>(d)!);
  }

  async clearInsights(userId: string): Promise<void> {
    await this.insights.deleteMany({ userId });
  }

  async ping(): Promise<void> {
    await this.client.db('admin').command({ ping: 1 });
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
