import type { MongoClient } from 'mongodb';
import { MongoRepository } from '../src/infrastructure/mongo-repository';
import { MemoryRepository } from '../src/infrastructure/memory-repository';
import { verifyPassword, AuthService } from '../src/application/auth';
import { loadSettings } from '../src/infrastructure/config';
import { bootstrap } from '../src/bootstrap';
import request from 'supertest';
import type { Insight, Repository } from '../src/domain/storage';
import { PRESET_CITIES } from '../src/domain/cities';

type Row = Record<string, any>;

const mockState: {
  collections: Map<string, Row[]>;
  failConnect: boolean;
  failInsert: boolean;
  closed: number;
} = { collections: new Map(), failConnect: false, failInsert: false, closed: 0 };

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$in' in value) return (value.$in as unknown[]).includes(row[key]);
    return row[key] === value;
  });
}

class FakeCollection {
  constructor(private readonly rows: Row[], private readonly name: string) {}
  async createIndex() { return 'index'; }
  async insertOne(doc: Row) {
    if (mockState.failInsert) throw new Error('write failed');
    if (this.rows.some((r) => r._id === doc._id || (this.name === 'users' && r.email === doc.email))) {
      throw Object.assign(new Error('duplicate'), { code: 11000 });
    }
    this.rows.push(structuredClone(doc));
  }
  async findOne(filter: Row) {
    return structuredClone(this.rows.find((r) => matches(r, filter)) ?? null);
  }
  find(filter: Row) {
    let result = this.rows.filter((r) => matches(r, filter));
    const cursor = {
      sort: (order: Record<string, number>) => {
        const [key, direction] = Object.entries(order)[0]!;
        result = result.slice().sort((a, b) => String(a[key]).localeCompare(String(b[key])) * direction);
        return cursor;
      },
      skip: (n: number) => { result = result.slice(n); return cursor; },
      limit: (n: number) => { result = result.slice(0, n); return cursor; },
      toArray: async () => structuredClone(result),
    };
    return cursor;
  }
  async updateOne(filter: Row, update: Row) {
    if (!this.rows.some((r) => matches(r, filter))) {
      this.rows.push(structuredClone({ ...filter, ...update.$setOnInsert }));
    }
  }
  async deleteOne(filter: Row) {
    const index = this.rows.findIndex((r) => matches(r, filter));
    if (index >= 0) this.rows.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  }
  async deleteMany(filter: Row) {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      if (matches(this.rows[i]!, filter)) this.rows.splice(i, 1);
    }
  }
}

jest.mock('mongodb', () => ({
  MongoClient: jest.fn().mockImplementation(() => ({
    connect: async () => {
      if (mockState.failConnect) throw new Error('connection failed');
    },
    close: async () => { mockState.closed++; },
    db: () => ({
      collection: (name: string) => {
        if (!mockState.collections.has(name)) mockState.collections.set(name, []);
        return new FakeCollection(mockState.collections.get(name)!, name);
      },
      command: async () => ({ ok: 1 }),
    }),
  })),
}));

const user = {
  id: 'u1', email: 'one@example.com', name: 'One', passwordHash: 'hash', createdAt: '2026-12-31T00:00:00.000Z',
};
function insight(i: number): Insight {
  return {
    id: 'i' + i, userId: 'u1', question: 'Question ' + i, city: 'Delhi', answer: 'Answer',
    mode: 'mock', trace: [], createdAt: new Date(Date.UTC(2026, 11, 31, 0, 0, i)).toISOString(),
  };
}

describe.each(['memory', 'mongo'])('%s repository contract', (kind) => {
  let repo: Repository;
  beforeEach(async () => {
    mockState.collections.clear();
    mockState.failConnect = false;
    mockState.failInsert = false;
    repo = kind === 'memory' ? new MemoryRepository() : await MongoRepository.connect('mongodb://localhost', 'test');
  });

  test('stores users and rejects duplicate emails', async () => {
    expect(await repo.findUserById('u1')).toBeNull();
    expect(await repo.findUserByEmail(user.email)).toBeNull();
    await repo.createUser(user);
    expect(await repo.findUserById('u1')).toEqual(user);
    expect(await repo.findUserByEmail(user.email)).toEqual(user);
    await expect(repo.createUser({ ...user, id: 'u2' })).rejects.toMatchObject({ status: 409 });
  });

  test('adds and removes favorites without duplicates', async () => {
    const city = PRESET_CITIES[0]!;
    expect(await repo.listFavorites('u1')).toEqual([]);
    await repo.addFavorite('u1', 'delhi', city);
    await repo.addFavorite('u1', 'delhi', city);
    expect(await repo.listFavorites('u1')).toEqual([city]);
    expect(await repo.removeFavorite('u2', 'delhi')).toBe(false);
    expect(await repo.removeFavorite('u1', 'delhi')).toBe(true);
    expect(await repo.removeFavorite('u1', 'delhi')).toBe(false);
  });

  test('retains the latest 50 insights', async () => {
    for (let i = 0; i < 52; i++) await repo.saveInsight(insight(i));
    const all = await repo.listInsights('u1', 100);
    expect(all).toHaveLength(50);
    expect(all[0]!.id).toBe('i51');
    expect(await repo.listInsights('u2', 10)).toEqual([]);
    await repo.clearInsights('u1');
    expect(await repo.listInsights('u1', 10)).toEqual([]);
    await repo.ping();
    await repo.close();
  });
});

describe('connection and startup behavior', () => {
  test('closes MongoDB after a failed connection and propagates write errors', async () => {
    mockState.collections.clear();
    mockState.failConnect = true;
    const before = mockState.closed;
    await expect(MongoRepository.connect('mongodb://localhost', 'test')).rejects.toThrow('connection failed');
    expect(mockState.closed).toBe(before + 1);
    mockState.failConnect = false;
    const repo = await MongoRepository.connect('mongodb://localhost', 'test');
    expect(repo.client as MongoClient).toBeDefined();
    mockState.failInsert = true;
    await expect(repo.createUser(user)).rejects.toThrow('write failed');
    mockState.failInsert = false;
  });

  test('bootstraps MongoDB and live providers and cleans up failed startup', async () => {
    const settings = await loadSettings({
      APP_MODE: 'live', GCP_PROJECT: 'test-project', JWT_SECRET: 'a'.repeat(40),
      MONGODB_URI: 'mongodb://localhost',
    });
    const live = await bootstrap(settings);
    const health = await request(live.app).get('/api/health').expect(200);
    expect(health.body).toMatchObject({ dataMode: 'live', aiMode: 'live', database: 'mongo' });
    const demo = await request(live.app).get('/api/auth/demo').expect(200);
    expect(demo.body).toEqual({ enabled: false });
    await live.repo.close();

    const repo = new MemoryRepository();
    const close = jest.spyOn(repo, 'close');
    await expect(bootstrap({ ...settings, enabledModules: ['missing'] }, { repo })).rejects.toThrow('Unknown module');
    expect(close).toHaveBeenCalled();
  });

  test('handles malformed password hashes and repeated demo seeding', async () => {
    expect(await verifyPassword('password', '')).toBe(false);
    expect(await verifyPassword('password', 'salt:')).toBe(false);
    expect(await verifyPassword('password', 'salt:abcd')).toBe(false);
    const repo = new MemoryRepository();
    const settings = await loadSettings({});
    const auth = new AuthService(repo, settings);
    await auth.seedDemo();
    const first = await repo.findUserByEmail(settings.demoEmail);
    await auth.seedDemo();
    expect(await repo.findUserByEmail(settings.demoEmail)).toEqual(first);
    const disabled = await loadSettings({ ENABLE_DEMO_USER: 'false' });
    const empty = new MemoryRepository();
    await new AuthService(empty, disabled).seedDemo();
    expect(await empty.findUserByEmail(disabled.demoEmail)).toBeNull();
  });
});
