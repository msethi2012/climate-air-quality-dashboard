import { classifyAqi, describeWeather, findBestWindow } from '../src/domain/climate';
import { PRESET_CITIES } from '../src/domain/cities';
import {
  CachedClimateProvider, LiveClimateProvider, RecordedClimateProvider, normalizeReport,
} from '../src/infrastructure/open-meteo';
import fixture from '../src/infrastructure/fixtures/open-meteo.json';
import { compareReports } from '../src/modules/climate';

const delhi = PRESET_CITIES[0]!;
const raw = fixture.cities.Delhi;
const clone = () => JSON.parse(JSON.stringify(raw)) as typeof raw;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

describe('climate data', () => {
  test.each([
    [null, 'unknown'], [0, 'good'], [50, 'good'], [51, 'moderate'], [100, 'moderate'],
    [120, 'sensitive'], [180, 'unhealthy'], [250, 'very-unhealthy'], [400, 'hazardous'],
  ])('classifies AQI %s as %s', (aqi, level) => {
    expect(classifyAqi(aqi as number | null).level).toBe(level);
  });

  test.each([
    [null, 'Unknown'], [0, 'Clear sky'], [2, 'Partly cloudy'], [3, 'Overcast'],
    [45, 'Fog'], [48, 'Fog'], [53, 'Drizzle'], [63, 'Rain'], [73, 'Snow'],
    [81, 'Rain showers'], [85, 'Snow showers'], [86, 'Snow showers'],
    [95, 'Thunderstorm'], [20, 'Unknown'],
  ])('describes weather code %s', (code, label) => {
    expect(describeWeather(code as number | null)).toBe(label);
  });

  test('fetches and combines live weather and air quality', async () => {
    const fetcher = jest.fn(async (url: string) => {
      expect(url).not.toMatch(/api[_-]?key/i);
      return json(url.includes('air-quality-api') ? raw.air : raw.weather);
    });
    const provider = new LiveClimateProvider(fetcher);
    const report = await provider.getReport(delhi);
    expect(report.source).toBe('live');
    expect(report.air.usAqi).toBe(raw.air.current.us_aqi);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('geocodes locations and handles missing results', async () => {
    const fetcher = jest.fn()
      .mockResolvedValueOnce(json({ results: [
        { name: 'Paris', admin1: 'Île-de-France', country: 'France', latitude: 48.85, longitude: 2.35 },
        { name: 'Paris', latitude: 1, longitude: 2 },
      ] }))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ results: [{ name: 3 }] }));
    const provider = new LiveClimateProvider(fetcher);
    expect((await provider.resolve('Paris')).country).toBe('Île-de-France, France');
    await expect(provider.resolve('Nowhere')).rejects.toMatchObject({ status: 404 });
    await expect(provider.search('Bad')).rejects.toMatchObject({ code: 'upstream_invalid' });
    await expect(provider.resolve(' delhi ')).resolves.toEqual(delhi);
  });

  test('converts upstream failures into API errors', async () => {
    const bad = new LiveClimateProvider(async () => json({}, 429));
    await expect(bad.getReport(delhi)).rejects.toMatchObject({ status: 502, code: 'upstream_unavailable' });
    const offline = new LiveClimateProvider(async () => { throw new Error('timeout'); });
    await expect(offline.search('Delhi')).rejects.toMatchObject({ code: 'upstream_unavailable' });
    expect(() => normalizeReport(delhi, {}, raw.air, 'live')).toThrow('unexpected response');
    expect(() => normalizeReport(delhi, raw.weather, {}, 'live')).toThrow('unexpected response');
    await expect(new LiveClimateProvider().search('Delhi')).rejects.toMatchObject({ code: 'upstream_unavailable' });
  });

  test('normalizes missing and null measurements', () => {
    const data = clone() as any;
    data.weather.current.time = '2030-01-01T00:00';
    delete data.weather.current.temperature_2m;
    data.weather.hourly.temperature_2m = [];
    data.weather.hourly.precipitation_probability = [];
    data.weather.hourly.relative_humidity_2m = [];
    data.weather.daily.weather_code = [];
    data.weather.daily.temperature_2m_min = [];
    data.weather.daily.temperature_2m_max = [];
    data.weather.daily.precipitation_sum = [];
    data.weather.daily.uv_index_max = [];
    data.air.hourly.time = [data.weather.hourly.time[0]];
    data.air.hourly.pm2_5 = [];
    data.air.hourly.pm10 = [];
    data.air.hourly.us_aqi = [];
    data.air.current.us_aqi = null;
    const report = normalizeReport(delhi, data.weather, data.air, 'live');
    expect(report.weather.temperature).toBeNull();
    expect(report.hourly[0].usAqi).toBeNull();
    expect(report.daily[0].condition).toBe('Unknown');
    expect(report.bestWindow).toBeNull();
    expect(findBestWindow([])).toBeNull();
  });

  test('caches successful requests and does not cache failures', async () => {
    let now = 0;
    const inner = new RecordedClimateProvider(fixture);
    const spy = jest.spyOn(inner, 'getReport');
    const cached = new CachedClimateProvider(inner, 100, () => now, 2);
    await Promise.all([cached.getReport(delhi), cached.getReport(delhi)]);
    expect(spy).toHaveBeenCalledTimes(1);
    const alias = await cached.getReport({ ...delhi, name: 'Alias' });
    expect(alias.location.name).toBe('Alias');

    await cached.getReport(PRESET_CITIES[1]!);
    await cached.getReport(PRESET_CITIES[2]!); // evicts oldest
    await cached.getReport(delhi);
    expect(spy).toHaveBeenCalledTimes(4);

    now = 200;
    await cached.getReport(delhi);
    await cached.getReport(PRESET_CITIES[3]!); // removes expired entries
    const unknown = { name: 'Unknown', country: '', latitude: 0, longitude: 0 };
    await expect(cached.getReport(unknown)).rejects.toMatchObject({ status: 404 });
    await expect(cached.getReport(unknown)).rejects.toMatchObject({ status: 404 });
    expect(await cached.search('London')).toHaveLength(1);
    expect((await cached.resolve('London')).name).toBe('London');
  });

  test('does not let an old failed request evict a newer cache entry', async () => {
    const inner = new RecordedClimateProvider(fixture);
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<never>((_resolve, reject) => { rejectFirst = reject; });
    const report = await inner.getReport(delhi);
    let now = 0;
    const spy = jest.spyOn(inner, 'getReport').mockReturnValueOnce(first).mockResolvedValue(report);
    const cached = new CachedClimateProvider(inner, 10, () => now);
    const pending = cached.getReport(delhi);
    now = 20;
    await cached.getReport(delhi);
    rejectFirst(new Error('old failure'));
    await expect(pending).rejects.toThrow('old failure');
    await cached.getReport(delhi);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  test('sorts unavailable air quality readings last', async () => {
    const report = await new RecordedClimateProvider(fixture).getReport(delhi);
    const make = (name: string, usAqi: number | null) => Promise.resolve({
      ...report, location: { ...delhi, name }, air: { ...report.air, usAqi },
    });
    const result = await compareReports([
      make('Unknown A', null), make('High', 100), make('Unknown B', null), make('Low', 10),
    ]);
    expect(result.cities.map((c) => c.city)).toEqual(['Low', 'High', 'Unknown A', 'Unknown B']);
  });
});
