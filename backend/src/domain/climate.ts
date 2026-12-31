import type { Location } from './cities';

export interface AqiCategory {
  label: string;
  level: 'good' | 'moderate' | 'sensitive' | 'unhealthy' | 'very-unhealthy' | 'hazardous' | 'unknown';
  advice: string;
}

export function classifyAqi(aqi: number | null): AqiCategory {
  if (aqi === null) {
    return { label: 'Unavailable', level: 'unknown', advice: 'Air quality data is not available for this hour.' };
  }
  if (aqi <= 50) return { label: 'Good', level: 'good', advice: 'Air quality is good. Enjoy outdoor activities.' };
  if (aqi <= 100)
    return {
      label: 'Moderate',
      level: 'moderate',
      advice: 'Generally acceptable. Unusually sensitive people may want to watch for symptoms.',
    };
  if (aqi <= 150)
    return {
      label: 'Unhealthy for sensitive groups',
      level: 'sensitive',
      advice: 'Children, older adults and people with heart or lung conditions should reduce long outdoor exertion.',
    };
  if (aqi <= 200)
    return {
      label: 'Unhealthy',
      level: 'unhealthy',
      advice: 'Reduce prolonged outdoor exertion and consider wearing a well-fitted mask outdoors.',
    };
  if (aqi <= 300)
    return {
      label: 'Very unhealthy',
      level: 'very-unhealthy',
      advice: 'Avoid prolonged outdoor activity and keep windows closed where possible.',
    };
  return {
    label: 'Hazardous',
    level: 'hazardous',
    advice: 'Stay indoors and follow local public health guidance.',
  };
}

export function describeWeather(code: number | null): string {
  if (code === null) return 'Unknown';
  if (code === 0) return 'Clear sky';
  if (code <= 3) return code === 3 ? 'Overcast' : 'Partly cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code === 85 || code === 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Unknown';
}

export interface HourlyPoint {
  time: string;
  temperature: number | null;
  humidity: number | null;
  precipitationProbability: number | null;
  pm25: number | null;
  pm10: number | null;
  usAqi: number | null;
}

export interface DailyPoint {
  date: string;
  condition: string;
  minTemperature: number | null;
  maxTemperature: number | null;
  precipitation: number | null;
  uvIndex: number | null;
}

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
  daily: DailyPoint[];
  bestWindow: { time: string; usAqi: number; temperature: number | null } | null;
}

export function findBestWindow(hourly: HourlyPoint[]): ClimateReport['bestWindow'] {
  // Prefer daylight hours between 06:00 and 21:00 local time.
  let best: ClimateReport['bestWindow'] = null;
  for (const point of hourly) {
    const hour = Number(point.time.slice(11, 13));
    if (hour < 6 || hour >= 21 || point.usAqi === null) continue;
    if (!best || point.usAqi < best.usAqi) {
      best = { time: point.time, usAqi: point.usAqi, temperature: point.temperature };
    }
  }
  return best;
}

export function summarize(report: ClimateReport) {
  return {
    city: report.location.name,
    country: report.location.country,
    source: report.source,
    observedAt: report.observedAt,
    timezone: report.timezone,
    weather: report.weather,
    air: report.air,
    bestWindow: report.bestWindow,
    daily: report.daily,
  };
}
