import request from 'supertest';
import { bootstrap } from '../src/bootstrap';
import { PRESET_CITIES } from '../src/domain/cities';
import { loadSettings, type Settings } from '../src/infrastructure/config';
import { RecordedClimateProvider } from '../src/infrastructure/open-meteo';
import fixture from '../src/infrastructure/fixtures/open-meteo.json';
import { MemoryRepository } from '../src/infrastructure/memory-repository';
import { MockClimateModel } from '../src/application/agent/mock';
import { createRegistry } from '../src/modules';
import {
  aggregateArchive, archiveUrl, LiveHistoryProvider, RecordedHistoryProvider, summarizeHistory,
} from '../src/modules/history/data';

const delhi = PRESET_CITIES[0]!;

function sample() {
  return {
    timezone: 'Asia/Kolkata',
    daily: {
      time: ['2020-01-01', '2020-01-02', '2021-01-01', '2022-07-01'],
      temperature_2m_mean: [20, 22, 23, 25] as (number | null)[],
      temperature_2m_max: [30, 36, 35, 40] as (number | null)[],
      precipitation_sum: [0, 2, 1, 5] as (number | null)[],
    },
  };
}

describe('historical climate calculations', () => {
  test('aggregates daily observations, seasons and linear trends', () => {
    const data = aggregateArchive(sample(), 2020, 2022);
    const report = summarizeHistory(data, delhi, 2020, 2022, 'live');
    expect(report.annual[0]).toMatchObject({
      year: 2020, meanTemperature: 21, maxTemperature: 36, precipitation: 2,
      hotDays: 1, wetDays: 1, observedDays: 2, temperatureAnomaly: -2,
    });
    expect(report.summary).toMatchObject({
      meanTemperature: 23,
      temperatureTrendPerDecade: 20,
      warmest: { year: 2022, value: 25 },
      coolest: { year: 2020, value: 21 },
      wettest: { year: 2022, value: 5 },
    });
    expect(report.summary.halfPeriodDifference).toBe(3);
    expect(report.seasonality[0]).toEqual({ month: 1, meanTemperature: 21.67, precipitation: 1.5 });
    expect(report.seasonality[1]).toEqual({ month: 2, meanTemperature: null, precipitation: null });
  });

  test('keeps missing observations separate from zero', () => {
    const raw = sample();
    raw.daily.temperature_2m_mean = [null, null, 23, 25];
    raw.daily.temperature_2m_max = [null, null, 35, 40];
    raw.daily.precipitation_sum = [null, null, 0, 5];
    raw.daily.time.push('2020-13-01');
    raw.daily.temperature_2m_mean.push(1);
    raw.daily.temperature_2m_max.push(1);
    raw.daily.precipitation_sum.push(1);
    const data = aggregateArchive(raw, 2020, 2022);
    const report = summarizeHistory(data, delhi, 2020, 2022, 'live');
    expect(report.annual[0]).toMatchObject({
      meanTemperature: null, maxTemperature: null, precipitation: null, temperatureAnomaly: null,
    });
    const single = summarizeHistory(data, delhi, 2020, 2020, 'live');
    expect(single.summary).toMatchObject({
      meanTemperature: null, averagePrecipitation: null, temperatureTrendPerDecade: null,
      halfPeriodDifference: null, warmest: null, coolest: null, wettest: null,
    });
    const missingSecond = summarizeHistory(
      { ...data, annual: [...data.annual].reverse() }, delhi, 2020, 2022, 'live',
    );
    expect(missingSecond.summary.halfPeriodDifference).toBeNull();
  });

  test('rejects malformed and duplicate daily data', () => {
    expect(() => aggregateArchive({}, 2020, 2020)).toThrow('unexpected historical data');
    const short = sample();
    short.daily.precipitation_sum.pop();
    expect(() => aggregateArchive(short, 2020, 2022)).toThrow('unexpected historical data');
    const duplicate = sample();
    duplicate.daily.time[1] = duplicate.daily.time[0]!;
    expect(() => aggregateArchive(duplicate, 2020, 2022)).toThrow('unexpected historical data');
  });
});

describe('historical climate providers', () => {
  test('serves all recorded cities without network access', async () => {
    const provider = new RecordedHistoryProvider();
    for (const city of PRESET_CITIES) {
      const report = await provider.get(city, 2010, 2025);
      expect(report.annual).toHaveLength(16);
      expect(report.annual[0]!.observedDays).toBe(365);
      expect(report.annual[10]!.observedDays).toBe(366);
      expect(report.source).toBe('recorded');
      expect(report.recordedAt).toBe('2027-01-02');
      expect(report.seasonality).toHaveLength(12);
    }
    expect((await provider.get(delhi, 2023, 2023)).annual).toHaveLength(1);
    await expect(provider.get({ ...delhi, name: 'Elsewhere', latitude: 0 }, 2020, 2021))
      .rejects.toMatchObject({ status: 404, code: 'fixture_not_found' });
  });

  test('fetches archive data, caches it and expires entries', async () => {
    let now = 0;
    const fetcher = jest.fn(async () => new Response(JSON.stringify(sample())));
    const provider = new LiveHistoryProvider(fetcher, 100, () => now);
    const [first] = await Promise.all([
      provider.get(delhi, 2020, 2022),
      provider.get(delhi, 2020, 2022),
    ]);
    expect(first.source).toBe('live');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(archiveUrl(delhi, 2020, 2022));
    expect(url.hostname).toBe('archive-api.open-meteo.com');
    expect(url.searchParams.get('start_date')).toBe('2020-01-01');
    expect(url.searchParams.get('end_date')).toBe('2022-12-31');
    now = 101;
    await provider.get(delhi, 2020, 2022);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('recovers after upstream failures and limits cache size', async () => {
    const fetcher = jest.fn<Promise<Response>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ bad: true })))
      .mockImplementation(async () => new Response(JSON.stringify(sample())));
    const provider = new LiveHistoryProvider(fetcher);
    await expect(provider.get(delhi, 2020, 2022)).rejects.toMatchObject({ code: 'upstream_unavailable' });
    await expect(provider.get(delhi, 2020, 2022)).rejects.toMatchObject({ code: 'upstream_unavailable' });
    await expect(provider.get(delhi, 2020, 2022)).rejects.toMatchObject({ code: 'upstream_invalid' });
    for (let i = 0; i < 101; i++) {
      await provider.get({ ...delhi, latitude: i / 10 }, 2020, 2022);
    }
    expect(fetcher).toHaveBeenCalledTimes(104);
    await provider.get(delhi, 2020, 2022);
    expect(fetcher).toHaveBeenCalledTimes(105);
  });

  test('uses the standard fetch function by default', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify(sample()))) as typeof fetch;
    try {
      const report = await new LiveHistoryProvider().get(delhi, 2020, 2022);
      expect(report.annual).toHaveLength(3);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('historical climate API', () => {
  let instance: Awaited<ReturnType<typeof bootstrap>>;
  let settings: Settings;
  let token: string;

  beforeAll(async () => {
    settings = await loadSettings({ NODE_ENV: 'test' });
    instance = await bootstrap(settings, { frontendDir: '/nonexistent-clearsky-frontend' });
    const login = await request(instance.app).post('/api/auth/login')
      .send({ email: 'demo@example.com', password: 'ClimateDemo123!' }).expect(200);
    token = login.body.token;
  });

  afterAll(async () => { await instance.repo.close(); });

  const query = () => ({
    name: delhi.name, country: delhi.country,
    latitude: String(delhi.latitude), longitude: String(delhi.longitude),
  });

  test('requires authentication and returns default and selected periods', async () => {
    await request(instance.app).get('/api/modules/history/report').query(query()).expect(401);
    const response = await request(instance.app).get('/api/modules/history/report')
      .set('Authorization', 'Bearer ' + token).query(query()).expect(200);
    expect(response.body.startYear).toBe(2016);
    expect(response.body.endYear).toBe(2025);
    expect(response.body.annual).toHaveLength(10);

    const selected = await request(instance.app).get('/api/modules/history/report')
      .set('Authorization', 'Bearer ' + token)
      .query({ ...query(), startYear: '2010', endYear: '2012' }).expect(200);
    expect(selected.body.annual.map((a: { year: number }) => a.year)).toEqual([2010, 2011, 2012]);
  });

  test.each([
    { startYear: '2009' },
    { endYear: '2026' },
    { startYear: '2024', endYear: '2020' },
    { startYear: '20x0' },
    { latitude: '100' },
    { longitude: '' },
  ])('rejects invalid filters %p', async (invalid) => {
    await request(instance.app).get('/api/modules/history/report')
      .set('Authorization', 'Bearer ' + token).query({ ...query(), ...invalid }).expect(400);
  });

  test('returns not found for locations without recorded history', async () => {
    await request(instance.app).get('/api/modules/history/report')
      .set('Authorization', 'Bearer ' + token)
      .query({ ...query(), latitude: '0', longitude: '0' }).expect(404);
  });

  test('provides historical trends to the AI agent', async () => {
    const registry = createRegistry();
    registry.initialize(['history'], {
      climate: new RecordedClimateProvider(fixture),
      repo: new MemoryRepository(),
      settings,
      model: new MockClimateModel(),
    });
    const tool = registry.tools().find((t) => t.name === 'get_historical_climate')!;
    const result = await tool.execute({ city: 'London', startYear: 2020, endYear: 2022 }, { userId: 'test' });
    expect(result).toMatchObject({ city: 'London', startYear: 2020, endYear: 2022, source: 'recorded' });
    const defaults = await tool.execute({ city: 'Delhi' }, { userId: 'test' });
    expect(defaults).toMatchObject({ startYear: 2016, endYear: 2025 });
    await expect(tool.execute({ city: 'Delhi', startYear: 2024, endYear: 2020 }, { userId: 'test' }))
      .rejects.toThrow();
  });

  test('selects the live archive when live data is enabled', async () => {
    const original = globalThis.fetch;
    const fetcher = jest.fn(async () => new Response(JSON.stringify(sample())));
    globalThis.fetch = fetcher as typeof fetch;
    try {
      const registry = createRegistry();
      registry.initialize(['history'], {
        climate: new RecordedClimateProvider(fixture),
        repo: new MemoryRepository(),
        settings: { ...settings, dataMode: 'live' },
        model: new MockClimateModel(),
      });
      registry.routes();
      const tool = registry.tools()[0]!;
      expect(await tool.execute({ city: 'Delhi', startYear: 2020, endYear: 2022 }, { userId: 'test' }))
        .toMatchObject({ source: 'live' });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});
