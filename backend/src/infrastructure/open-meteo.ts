import { z } from 'zod';
import { PRESET_CITIES, locationKey, type Location } from '../domain/cities';
import { classifyAqi, describeWeather, findBestWindow, type ClimateReport } from '../domain/climate';
import { AppError } from '../domain/errors';

const num = z.number().nullable().optional().transform((v) => v ?? null);
const series = z.array(z.number().nullable());

export const weatherSchema = z.object({
  timezone: z.string(),
  current: z.object({
    time: z.string(),
    temperature_2m: num,
    relative_humidity_2m: num,
    apparent_temperature: num,
    precipitation: num,
    weather_code: num,
    wind_speed_10m: num,
  }),
  hourly: z.object({
    time: z.array(z.string()),
    temperature_2m: series,
    precipitation_probability: series,
    relative_humidity_2m: series,
  }),
  daily: z.object({
    time: z.array(z.string()),
    weather_code: series,
    temperature_2m_max: series,
    temperature_2m_min: series,
    precipitation_sum: series,
    uv_index_max: series,
  }),
});

export const airSchema = z.object({
  current: z.object({
    time: z.string(),
    pm10: num,
    pm2_5: num,
    carbon_monoxide: num,
    nitrogen_dioxide: num,
    sulphur_dioxide: num,
    ozone: num,
    us_aqi: num,
    european_aqi: num,
  }),
  hourly: z.object({
    time: z.array(z.string()),
    pm2_5: series,
    pm10: series,
    us_aqi: series,
  }),
});

const geocodingSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        country: z.string().optional(),
        admin1: z.string().optional(),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      }),
    )
    .optional(),
});

export interface ClimateProvider {
  getReport(location: Location): Promise<ClimateReport>;
  search(query: string): Promise<Location[]>;
  resolve(name: string): Promise<Location>;
}

function baseParams(location: Location, pairs: Record<string, string>): string {
  return new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    ...pairs,
    timezone: 'auto',
    forecast_days: '5',
  }).toString();
}

export function weatherUrl(location: Location): string {
  return (
    'https://api.open-meteo.com/v1/forecast?' +
    baseParams(location, {
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
      hourly: 'temperature_2m,precipitation_probability,relative_humidity_2m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,uv_index_max',
    })
  );
}

export function airUrl(location: Location): string {
  return (
    'https://air-quality-api.open-meteo.com/v1/air-quality?' +
    baseParams(location, {
      current: 'pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,us_aqi,european_aqi',
      hourly: 'pm2_5,pm10,us_aqi',
    })
  );
}

export function normalizeReport(
  location: Location,
  rawWeather: unknown,
  rawAir: unknown,
  source: ClimateReport['source'],
  recordedAt?: string,
): ClimateReport {
  const w = weatherSchema.safeParse(rawWeather);
  const a = airSchema.safeParse(rawAir);
  if (!w.success || !a.success) {
    throw new AppError(502, 'upstream_invalid', 'Open-Meteo returned an unexpected response.');
  }
  const weather = w.data;
  const air = a.data;
  const airIndex = new Map(air.hourly.time.map((time, i) => [time, i]));
  const currentHour = weather.current.time.slice(0, 13) + ':00';
  const start = Math.max(
    0,
    weather.hourly.time.findIndex((time) => time >= currentHour),
  );
  const hourly = weather.hourly.time.slice(start, start + 24).map((time, offset) => {
    const i = start + offset;
    const j = airIndex.get(time);
    return {
      time,
      temperature: weather.hourly.temperature_2m[i] ?? null,
      humidity: weather.hourly.relative_humidity_2m[i] ?? null,
      precipitationProbability: weather.hourly.precipitation_probability[i] ?? null,
      pm25: j === undefined ? null : (air.hourly.pm2_5[j] ?? null),
      pm10: j === undefined ? null : (air.hourly.pm10[j] ?? null),
      usAqi: j === undefined ? null : (air.hourly.us_aqi[j] ?? null),
    };
  });
  const daily = weather.daily.time.map((date, i) => ({
    date,
    condition: describeWeather(weather.daily.weather_code[i] ?? null),
    minTemperature: weather.daily.temperature_2m_min[i] ?? null,
    maxTemperature: weather.daily.temperature_2m_max[i] ?? null,
    precipitation: weather.daily.precipitation_sum[i] ?? null,
    uvIndex: weather.daily.uv_index_max[i] ?? null,
  }));

  return {
    location,
    source,
    observedAt: weather.current.time,
    timezone: weather.timezone,
    ...(recordedAt ? { recordedAt } : {}),
    weather: {
      temperature: weather.current.temperature_2m,
      apparentTemperature: weather.current.apparent_temperature,
      humidity: weather.current.relative_humidity_2m,
      precipitation: weather.current.precipitation,
      windSpeed: weather.current.wind_speed_10m,
      condition: describeWeather(weather.current.weather_code),
    },
    air: {
      usAqi: air.current.us_aqi,
      europeanAqi: air.current.european_aqi,
      pm25: air.current.pm2_5,
      pm10: air.current.pm10,
      carbonMonoxide: air.current.carbon_monoxide,
      nitrogenDioxide: air.current.nitrogen_dioxide,
      sulphurDioxide: air.current.sulphur_dioxide,
      ozone: air.current.ozone,
      category: classifyAqi(air.current.us_aqi),
    },
    hourly,
    daily,
    bestWindow: findBestWindow(hourly),
  };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface FixtureData {
  recordedAt: string;
  source: string;
  cities: Record<string, { weather: unknown; air: unknown }>;
}

function findPreset(name: string): Location | undefined {
  return PRESET_CITIES.find((city) => city.name.toLowerCase() === name.trim().toLowerCase());
}

abstract class BaseProvider implements ClimateProvider {
  abstract getReport(location: Location): Promise<ClimateReport>;
  abstract search(query: string): Promise<Location[]>;

  async resolve(name: string): Promise<Location> {
    const preset = findPreset(name);
    if (preset) return preset;
    const results = await this.search(name);
    const first = results[0];
    if (!first) throw new AppError(404, 'location_not_found', `No location found for "${name}".`);
    return first;
  }
}

export class LiveClimateProvider extends BaseProvider {
  constructor(
    private readonly fetcher: FetchLike = (url, init) => fetch(url, init),
    private readonly timeoutMs = 10000,
  ) {
    super();
  }

  private async getJson(url: string): Promise<unknown> {
    try {
      const response = await this.fetcher(url, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch {
      throw new AppError(502, 'upstream_unavailable', 'Open-Meteo is currently unavailable. Please try again.');
    }
  }

  async getReport(location: Location): Promise<ClimateReport> {
    const [weather, air] = await Promise.all([this.getJson(weatherUrl(location)), this.getJson(airUrl(location))]);
    return normalizeReport(location, weather, air, 'live');
  }

  async search(query: string): Promise<Location[]> {
    const params = new URLSearchParams({ name: query.trim(), count: '6', language: 'en', format: 'json' });
    const raw = await this.getJson(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
    const parsed = geocodingSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(502, 'upstream_invalid', 'Open-Meteo returned an unexpected search response.');
    }
    return (parsed.data.results ?? []).map((r) => ({
      name: r.name,
      country: [r.admin1, r.country].filter(Boolean).join(', ').slice(0, 100),
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  }
}

export class RecordedClimateProvider extends BaseProvider {
  constructor(private readonly fixture: FixtureData) {
    super();
  }

  async getReport(location: Location): Promise<ClimateReport> {
    const city = PRESET_CITIES.find((c) => locationKey(c) === locationKey(location));
    const entry = city ? this.fixture.cities[city.name] : undefined;
    if (!city || !entry) {
      throw new AppError(
        404,
        'fixture_not_found',
        `Offline mode has recorded data only for: ${PRESET_CITIES.map((c) => c.name).join(', ')}.`,
      );
    }
    return normalizeReport(city, entry.weather, entry.air, 'recorded', this.fixture.recordedAt);
  }

  async search(query: string): Promise<Location[]> {
    const q = query.trim().toLowerCase();
    return PRESET_CITIES.filter(
      (city) => city.name.toLowerCase().includes(q) || city.country.toLowerCase().includes(q),
    );
  }
}

export class CachedClimateProvider implements ClimateProvider {
  private readonly cache = new Map<string, { expires: number; value: Promise<ClimateReport> }>();

  constructor(
    private readonly inner: ClimateProvider,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 200,
  ) {}

  getReport(location: Location): Promise<ClimateReport> {
    const key = locationKey(location);
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) {
      return hit.value.then((report) => ({ ...report, location }));
    }
    if (this.cache.size >= this.maxEntries) {
      for (const [k, v] of this.cache) {
        if (v.expires <= this.now()) this.cache.delete(k);
      }
      if (this.cache.size >= this.maxEntries) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
    }
    const value = this.inner.getReport(location);
    const entry = { expires: this.now() + this.ttlMs, value };
    this.cache.set(key, entry);
    value.catch(() => {
      if (this.cache.get(key) === entry) this.cache.delete(key);
    });
    return value.then((report) => ({ ...report, location }));
  }

  search(query: string): Promise<Location[]> {
    return this.inner.search(query);
  }

  resolve(name: string): Promise<Location> {
    return this.inner.resolve(name);
  }
}
