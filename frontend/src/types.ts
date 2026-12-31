export interface Location {
  name: string;
  country: string;
  latitude: number;
  longitude: number;
}
export interface User { id: string; email: string; name: string }
export interface AqiCategory { label: string; level: string; advice: string }
export interface HourlyPoint {
  time: string;
  temperature: number | null;
  humidity: number | null;
  precipitationProbability: number | null;
  pm25: number | null;
  pm10: number | null;
  usAqi: number | null;
}
export interface BestWindow { time: string; usAqi: number; temperature: number | null }
export interface ClimateReport {
  location: Location;
  source: 'live' | 'recorded';
  observedAt: string;
  timezone: string;
  recordedAt?: string;
  weather: {
    temperature: number | null;
    apparentTemperature: number | null;
    humidity: number | null;
    precipitation: number | null;
    windSpeed: number | null;
    condition: string;
  };
  air: {
    usAqi: number | null;
    europeanAqi: number | null;
    pm25: number | null;
    pm10: number | null;
    carbonMonoxide: number | null;
    nitrogenDioxide: number | null;
    sulphurDioxide: number | null;
    ozone: number | null;
    category: AqiCategory;
  };
  hourly: HourlyPoint[];
  daily: {
    date: string;
    condition: string;
    minTemperature: number | null;
    maxTemperature: number | null;
    precipitation: number | null;
    uvIndex: number | null;
  }[];
  bestWindow: BestWindow | null;
}
export interface Comparison {
  cities: {
    city: string;
    location: Location;
    temperature: number | null;
    condition: string;
    usAqi: number | null;
    pm25: number | null;
    category: AqiCategory;
  }[];
}
export interface Insight {
  id: string;
  question: string;
  city: string;
  answer: string;
  mode: 'mock' | 'live';
  createdAt: string;
  trace: { tool: string; args: Record<string, unknown>; result: unknown; ok: boolean }[];
}
export interface ModuleInfo { id: string; title: string; description: string; path: string }
export interface Health { status: string; dataMode: 'mock' | 'live'; aiMode: 'mock' | 'live'; database: string }

export function sameLocation(a: Location, b: Location): boolean {
  return locationKey(a) === locationKey(b);
}
export function locationKey(l: Location): string {
  return l.latitude.toFixed(3) + ',' + l.longitude.toFixed(3);
}
export function formatValue(v: number | null | undefined, unit = ''): string {
  return v === null || v === undefined ? '—' : String(Math.round(v * 10) / 10) + unit;
}
