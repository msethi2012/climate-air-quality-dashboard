import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrap } from '../src/bootstrap';
import { loadSettings, type Settings } from '../src/infrastructure/config';
import { PRESET_CITIES } from '../src/domain/cities';
import { createApp } from '../src/interface/app';
import { AuthService } from '../src/application/auth';
import { MemoryRepository } from '../src/infrastructure/memory-repository';
import { createRegistry } from '../src/modules';
import { RecordedClimateProvider } from '../src/infrastructure/open-meteo';
import { MockClimateModel } from '../src/application/agent/mock';
import fixture from '../src/infrastructure/fixtures/open-meteo.json';

const delhi = PRESET_CITIES[0]!;
const london = PRESET_CITIES[4]!;

describe('HTTP API', () => {
  let instance: Awaited<ReturnType<typeof bootstrap>>;
  let settings: Settings;
  let token: string;
  let other: string;

  beforeAll(async () => {
    settings = await loadSettings({ NODE_ENV: 'test', JWT_SECRET: 'test-signing-secret-that-is-long-enough-123' });
    instance = await bootstrap(settings, { frontendDir: '/nonexistent-clearsky-frontend' });
    const login = await request(instance.app).post('/api/auth/login')
      .send({ email: 'demo@example.com', password: 'ClimateDemo123!' }).expect(200);
    token = login.body.token;
    const registered = await request(instance.app).post('/api/auth/register')
      .send({ name: 'Another User', email: 'OTHER@example.com', password: 'another-password' }).expect(201);
    other = registered.body.token;
  });

  afterAll(async () => { await instance.repo.close(); });

  const get = (path: string, auth = token) => request(instance.app).get(path).set('Authorization', 'Bearer ' + auth);
  const post = (path: string, body: object, auth = token) =>
    request(instance.app).post(path).set('Authorization', 'Bearer ' + auth).send(body);

  test('reports health and module catalog', async () => {
    const health = await request(instance.app).get('/api/health').expect(200);
    expect(health.body).toEqual({ status: 'ok', dataMode: 'mock', aiMode: 'mock', database: 'memory' });
    const modules = await get('/api/modules').expect(200);
    expect(modules.body.modules.map((m: { id: string }) => m.id)).toEqual(['climate', 'insights', 'history']);
    const demo = await request(instance.app).get('/api/auth/demo').expect(200);
    expect(demo.body.enabled).toBe(true);
  });

  test('authenticates users and rejects invalid credentials', async () => {
    const me = await get('/api/auth/me', other).expect(200);
    expect(me.body.user.email).toBe('other@example.com');
    expect(me.body.user.passwordHash).toBeUndefined();
    await request(instance.app).get('/api/modules').expect(401);
    await request(instance.app).get('/api/modules').set('Authorization', 'Basic abc').expect(401);
    await get('/api/modules', 'invalid').expect(401);
    await request(instance.app).post('/api/auth/login').send({ email: 'demo@example.com', password: 'wrong' }).expect(401);
    await request(instance.app).post('/api/auth/login').send({ email: 'none@example.com', password: 'wrong' }).expect(401);
    await request(instance.app).post('/api/auth/register')
      .send({ name: 'Duplicate', email: 'other@example.com', password: 'another-password' }).expect(409);
    await request(instance.app).post('/api/auth/register')
      .send({ name: 'Short', email: 'short@example.com', password: '123' }).expect(400);

    const sign = (subject?: string) => jwt.sign({}, settings.jwtSecret, {
      issuer: 'climate-air-quality-dashboard', ...(subject ? { subject } : {}),
    });
    await get('/api/auth/me', sign('missing-user')).expect(401);
    await get('/api/auth/me', sign()).expect(401);
    const stringToken = jwt.sign('text', settings.jwtSecret);
    await get('/api/auth/me', stringToken).expect(401);
  });

  test('lists and searches cities and returns a climate report', async () => {
    expect((await get('/api/modules/climate/cities').expect(200)).body.cities).toHaveLength(6);
    const search = await get('/api/modules/climate/cities').query({ q: 'Japan' }).expect(200);
    expect(search.body.cities[0].name).toBe('Tokyo');
    await get('/api/modules/climate/cities').query({ q: 'x' }).expect(400);
    const report = await get('/api/modules/climate/report').query(delhi).expect(200);
    expect(report.body.location.name).toBe('Delhi');
    expect(report.body.source).toBe('recorded');
    expect(report.body.hourly).toHaveLength(24);
    expect(report.body.daily).toHaveLength(5);
    await get('/api/modules/climate/report').query({ ...delhi, country: undefined }).expect(200);
    await get('/api/modules/climate/report').query({ name: 'Delhi' }).expect(400);
    await get('/api/modules/climate/report').query({ ...delhi, latitude: '' }).expect(400);
    await get('/api/modules/climate/report').query({ ...delhi, latitude: 100 }).expect(400);
    await get('/api/modules/climate/report').query({ name: 'Paris', latitude: 48.8, longitude: 2.3 }).expect(404);
  });

  test('compares cities', async () => {
    const result = await post('/api/modules/climate/compare', { locations: [delhi, london] }).expect(200);
    const values = result.body.cities.map((c: { usAqi: number }) => c.usAqi);
    expect(values[0]).toBeLessThanOrEqual(values[1]);
    await post('/api/modules/climate/compare', { locations: [delhi] }).expect(400);
  });

  test('keeps saved cities private to each user', async () => {
    await post('/api/modules/climate/favorites', delhi).expect(201);
    const duplicate = await post('/api/modules/climate/favorites', delhi).expect(201);
    expect(duplicate.body.cities).toHaveLength(1);
    expect((await get('/api/modules/climate/favorites', other)).body.cities).toEqual([]);
    await request(instance.app).delete('/api/modules/climate/favorites').query(delhi)
      .set('Authorization', 'Bearer ' + other).expect(404);
    await request(instance.app).delete('/api/modules/climate/favorites').query(delhi)
      .set('Authorization', 'Bearer ' + token).expect(200);
    expect((await get('/api/modules/climate/favorites')).body.cities).toEqual([]);
  });

  test('limits the number of saved cities', async () => {
    for (let i = 0; i < 12; i++) {
      await post('/api/modules/climate/favorites', { name: 'City ' + i, latitude: i, longitude: i }, other).expect(201);
    }
    await post('/api/modules/climate/favorites', { name: 'Extra', latitude: 20, longitude: 20 }, other).expect(400);
    await post('/api/modules/climate/favorites', { name: 'City 0', latitude: 0, longitude: 0 }, other).expect(201);
  });

  test.each([
    ['How is the air quality?', 'get_city_conditions'],
    ['When should I go for a walk?', 'find_outdoor_window'],
    ['Will it rain tomorrow in Tokyo?', 'get_forecast'],
    ['Compare Delhi and London', 'compare_cities'],
    ['Show my saved cities', 'get_saved_cities'],
  ])('answers "%s" through LangGraph', async (question, tool) => {
    const result = await post('/api/modules/insights/ask', { question, city: 'Delhi' }).expect(201);
    expect(result.body.mode).toBe('mock');
    expect(result.body.trace[0].tool).toBe(tool);
    expect(result.body.trace[0].ok).toBe(true);
    expect(result.body.answer.length).toBeGreaterThan(10);
  });

  test('stores and clears insight history per user', async () => {
    const tools = await get('/api/modules/insights/tools').expect(200);
    expect(tools.body.tools).toHaveLength(6);
    const history = await get('/api/modules/insights/history').expect(200);
    expect(history.body.insights.length).toBe(5);
    expect((await get('/api/modules/insights/history', other)).body.insights).toEqual([]);
    await request(instance.app).delete('/api/modules/insights/history')
      .set('Authorization', 'Bearer ' + other).expect(204);
    expect((await get('/api/modules/insights/history')).body.insights).toHaveLength(5);
    await request(instance.app).delete('/api/modules/insights/history')
      .set('Authorization', 'Bearer ' + token).expect(204);
    expect((await get('/api/modules/insights/history')).body.insights).toEqual([]);
    await post('/api/modules/insights/ask', { question: '' }).expect(400);
    await post('/api/modules/insights/ask', { question: 'Current weather?', city: 'Atlantis' }).expect(404);
    await post('/api/modules/insights/ask', { question: 'Current weather?' }).expect(201);
  });

  test('handles CORS, malformed JSON and unknown routes', async () => {
    const allowed = await request(instance.app).options('/api/health').set('Origin', 'http://localhost:5173').expect(204);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const denied = await request(instance.app).get('/api/health').set('Origin', 'https://example.org').expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    await request(instance.app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad').expect(400);
    await post('/api/auth/login', { data: 'x'.repeat(40000) }).expect(413);
    await get('/api/missing').expect(404);
  });
});

describe('additional HTTP behavior', () => {
  test('serves frontend, hides demo credentials and reports internal failures', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clearsky-'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      writeFileSync(join(dir, 'index.html'), '<h1>ClearSky</h1>');
      const repo = new MemoryRepository();
      const settings = await loadSettings({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32), ENABLE_DEMO_USER: 'false' });
      const auth = new AuthService(repo, settings);
      const registry = createRegistry();
      registry.initialize(['climate'], {
        repo, settings, climate: new RecordedClimateProvider(fixture), model: new MockClimateModel(),
      });
      const app = createApp({ settings, repo, auth, registry, frontendDir: dir });
      await request(app).get('/dashboard').expect(200).expect('<h1>ClearSky</h1>');
      expect((await request(app).get('/api/auth/demo')).body).toEqual({ enabled: false });
      jest.spyOn(repo, 'ping').mockRejectedValueOnce(new Error('down'));
      await request(app).get('/api/health').expect(503);
      const user = await auth.register('person@example.com', 'password123', 'Person');
      jest.spyOn(repo, 'listFavorites').mockRejectedValueOnce(new Error('database problem'));
      await request(app).get('/api/modules/climate/favorites').set('Authorization', 'Bearer ' + user.token).expect(500);
      jest.spyOn(repo, 'listFavorites').mockRejectedValueOnce('unknown');
      await request(app).get('/api/modules/climate/favorites').set('Authorization', 'Bearer ' + user.token).expect(500);
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
