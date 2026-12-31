import { z } from 'zod';

export const locationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  country: z.string().trim().max(100).default(''),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export type Location = z.infer<typeof locationSchema>;

export const PRESET_CITIES: Location[] = [
  { name: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Mumbai', country: 'India', latitude: 19.076, longitude: 72.8777 },
  { name: 'Chandigarh', country: 'India', latitude: 30.7333, longitude: 76.7794 },
  { name: 'Bengaluru', country: 'India', latitude: 12.9716, longitude: 77.5946 },
  { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  { name: 'Tokyo', country: 'Japan', latitude: 35.6762, longitude: 139.6503 },
];

export function locationKey(location: Pick<Location, 'latitude' | 'longitude'>): string {
  return `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
}
