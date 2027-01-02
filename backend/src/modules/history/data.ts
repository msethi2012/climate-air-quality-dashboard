import { z } from 'zod';
import { PRESET_CITIES, locationKey, type Location } from '../../domain/cities';
import { AppError } from '../../domain/errors';
import type { FetchLike } from '../../infrastructure/open-meteo';
import fixture from '../../infrastructure/fixtures/historical-climate.json';
import { gunzipSync } from 'node:zlib';

export const FIRST_YEAR = 2010;
export const LAST_YEAR = 2025;

export interface AnnualClimate {
  year: number;
  meanTemperature: number | null;
  maxTemperature: number | null;
  precipitation: number | null;
  hotDays: number;
  wetDays: number;
  observedDays: number;
}

export interface MonthlyClimate {
  year: number;
  month: number;
  temperatureSum: number;
  temperatureDays: number;
  precipitationSum: number;
  precipitationDays: number;
}

export interface HistoryData {
  timezone: string;
  annual: AnnualClimate[];
  monthly: MonthlyClimate[];
}

const values = z.array(z.number().nullable());
const archiveSchema = z.object({
  timezone: z.string(),
  daily: z.object({
    time: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
    temperature_2m_mean: values,
    temperature_2m_max: values,
    precipitation_sum: values,
  }),
});

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(items: number[]): number | null {
  return items.length ? items.reduce((sum, n) => sum + n, 0) / items.length : null;
}

function rounded(value: number | null): number | null {
  return value === null ? null : round(value);
}

export function aggregateArchive(raw: unknown, startYear: number, endYear: number): HistoryData {
  const parsed = archiveSchema.safeParse(raw);
  const invalid = () => new AppError(502, 'upstream_invalid', 'Open-Meteo returned unexpected historical data.');
  if (!parsed.success) throw invalid();
  const d = parsed.data.daily;
  if ([d.temperature_2m_mean, d.temperature_2m_max, d.precipitation_sum].some((v) => v.length !== d.time.length)) {
    throw invalid();
  }
  const annual: AnnualClimate[] = [];
  const monthly: MonthlyClimate[] = [];
  const seen = new Set<string>();
  for (const date of d.time) {
    if (seen.has(date)) throw invalid();
    seen.add(date);
  }

  for (let year = startYear; year <= endYear; year++) {
    const temperatures: number[] = [];
    const maximums: number[] = [];
    const precipitation: number[] = [];
    let observedDays = 0;
    const months: MonthlyClimate[] = Array.from({ length: 12 }, (_, i) => ({
      year, month: i + 1, temperatureSum: 0, temperatureDays: 0, precipitationSum: 0, precipitationDays: 0,
    }));
    d.time.forEach((date, i) => {
      if (Number(date.slice(0, 4)) !== year) return;
      const monthIndex = Number(date.slice(5, 7)) - 1;
      const month = months[monthIndex];
      if (!month) return;
      observedDays++;
      const temp = d.temperature_2m_mean[i]!;
      const max = d.temperature_2m_max[i]!;
      const rain = d.precipitation_sum[i]!;
      if (temp !== null) {
        temperatures.push(temp);
        month.temperatureSum += temp;
        month.temperatureDays++;
      }
      if (max !== null) maximums.push(max);
      if (rain !== null) {
        precipitation.push(rain);
        month.precipitationSum += rain;
        month.precipitationDays++;
      }
    });
    annual.push({
      year,
      meanTemperature: rounded(average(temperatures)),
      maxTemperature: maximums.length ? Math.max(...maximums) : null,
      precipitation: precipitation.length ? round(precipitation.reduce((s, n) => s + n, 0)) : null,
      hotDays: maximums.filter((n) => n >= 35).length,
      wetDays: precipitation.filter((n) => n >= 1).length,
      observedDays,
    });
    monthly.push(...months);
  }
  return { timezone: parsed.data.timezone, annual, monthly };
}

export function summarizeHistory(
  data: HistoryData,
  location: Location,
  startYear: number,
  endYear: number,
  source: 'live' | 'recorded',
) {
  const annual = data.annual.filter((a) => a.year >= startYear && a.year <= endYear);
  const temps = annual.flatMap((a) => a.meanTemperature === null ? [] : [{ year: a.year, value: a.meanTemperature }]);
  const rains = annual.flatMap((a) => a.precipitation === null ? [] : [{ year: a.year, value: a.precipitation }]);
  const baseline = average(temps.map((t) => t.value));

  let slope: number | null = null;
  if (temps.length >= 2) {
    const meanYear = average(temps.map((t) => t.year))!;
    const meanTemp = baseline!;
    slope = 0;
    let numerator = 0;
    let denominator = 0;
    for (const t of temps) {
      numerator += (t.year - meanYear) * (t.value - meanTemp);
      denominator += (t.year - meanYear) ** 2;
    }
    slope = round((numerator / denominator) * 10);
  }
  const warmest = [...temps].sort((a, b) => b.value - a.value)[0] ?? null;
  const coolest = [...temps].sort((a, b) => a.value - b.value)[0] ?? null;
  const wettest = [...rains].sort((a, b) => b.value - a.value)[0] ?? null;

  const seasonality = Array.from({ length: 12 }, (_, i) => {
    const rows = data.monthly.filter((m) => m.month === i + 1 && m.year >= startYear && m.year <= endYear);
    const days = rows.reduce((s, m) => s + m.temperatureDays, 0);
    return {
      month: i + 1,
      meanTemperature: days ? round(rows.reduce((s, m) => s + m.temperatureSum, 0) / days) : null,
      precipitation: rounded(average(rows.filter((m) => m.precipitationDays > 0).map((m) => m.precipitationSum))),
    };
  });

  const midpoint = Math.ceil(annual.length / 2);
  const firstHalf = average(annual.slice(0, midpoint).flatMap((a) => a.meanTemperature === null ? [] : [a.meanTemperature]));
  const secondHalf = average(annual.slice(midpoint).flatMap((a) => a.meanTemperature === null ? [] : [a.meanTemperature]));
  const difference = firstHalf !== null && secondHalf !== null ? round(secondHalf - firstHalf) : null;

  return {
    location,
    startYear,
    endYear,
    timezone: data.timezone,
    source,
    ...(source === 'recorded' ? { recordedAt: fixture.recordedAt } : {}),
    annual: annual.map((a) => ({
      ...a,
      temperatureAnomaly: a.meanTemperature === null || baseline === null ? null : round(a.meanTemperature - baseline),
    })),
    seasonality,
    summary: {
      meanTemperature: rounded(baseline),
      averagePrecipitation: rounded(average(rains.map((r) => r.value))),
      temperatureTrendPerDecade: slope,
      halfPeriodDifference: difference,
      warmest,
      coolest,
      wettest,
      averageHotDays: rounded(average(annual.map((a) => a.hotDays))),
      averageWetDays: rounded(average(annual.map((a) => a.wetDays))),
    },
  };
}

export type HistoryReport = ReturnType<typeof summarizeHistory>;

export interface HistoryProvider {
  get(location: Location, startYear: number, endYear: number): Promise<HistoryReport>;
}

export function archiveUrl(location: Location, startYear: number, endYear: number): string {
  return 'https://archive-api.open-meteo.com/v1/archive?' + new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    start_date: startYear + '-01-01',
    end_date: endYear + '-12-31',
    daily: 'temperature_2m_mean,temperature_2m_max,precipitation_sum',
    timezone: 'auto',
  }).toString();
}

export class LiveHistoryProvider implements HistoryProvider {
  private readonly cache = new Map<string, { expires: number; data: Promise<HistoryData> }>();

  constructor(
    private readonly fetcher: FetchLike = (url, init) => fetch(url, init),
    private readonly ttlMs = 900_000,
    private readonly now: () => number = Date.now,
  ) {}

  async get(location: Location, startYear: number, endYear: number): Promise<HistoryReport> {
    const key = [locationKey(location), startYear, endYear].join(':');
    let entry = this.cache.get(key);
    if (!entry || entry.expires <= this.now()) {
      if (!entry && this.cache.size >= 100) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      const data = (async () => {
        let raw: unknown;
        try {
          const response = await this.fetcher(archiveUrl(location, startYear, endYear), {
            signal: AbortSignal.timeout(30000),
          });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          raw = await response.json();
        } catch {
          throw new AppError(502, 'upstream_unavailable', 'Historical climate data is currently unavailable. Please try again.');
        }
        return aggregateArchive(raw, startYear, endYear);
      })();
      entry = { expires: this.now() + this.ttlMs, data };
      this.cache.set(key, entry);
      const current = entry;
      data.catch(() => {
        if (this.cache.get(key) === current) this.cache.delete(key);
      });
    }
    return summarizeHistory(await entry.data, location, startYear, endYear, 'live');
  }
}

export class RecordedHistoryProvider implements HistoryProvider {
  private readonly cities = new Map<string, HistoryData>();

  async get(location: Location, startYear: number, endYear: number): Promise<HistoryReport> {
    const city = PRESET_CITIES.find((item) => locationKey(item) === locationKey(location));
    const encoded = city ? (fixture.cities as Record<string, string>)[city.name] : undefined;
    if (!city || !encoded) {
      throw new AppError(
        404,
        'fixture_not_found',
        'Offline historical data is available only for: ' + PRESET_CITIES.map((item) => item.name).join(', ') + '.',
      );
    }
    let data = this.cities.get(city.name);
    if (!data) {
      const raw: unknown = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8'));
      data = aggregateArchive(raw, FIRST_YEAR, LAST_YEAR);
      this.cities.set(city.name, data);
    }
    return summarizeHistory(data, city, startYear, endYear, 'recorded');
  }
}
