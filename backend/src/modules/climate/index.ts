import { Router } from 'express';
import { z } from 'zod';
import { PRESET_CITIES, locationKey, locationSchema, type Location } from '../../domain/cities';
import { summarize, type ClimateReport } from '../../domain/climate';
import { AppError } from '../../domain/errors';
import { defineTool, type DashboardModule } from '../registry';

function parseLocationQuery(query: unknown): Location {
  const raw = z
    .object({
      name: z.string(),
      country: z.string().default(''),
      latitude: z.string().trim().min(1),
      longitude: z.string().trim().min(1),
    })
    .parse(query);
  return locationSchema.parse({
    ...raw,
    latitude: Number(raw.latitude),
    longitude: Number(raw.longitude),
  });
}

export function userId(res: { locals: Record<string, unknown> }): string {
  return (res.locals.user as { id: string }).id;
}

export async function compareReports(reports: Promise<ClimateReport>[]) {
  const resolved = await Promise.all(reports);
  const rows = resolved.map((r) => ({
    location: r.location,
    city: r.location.name,
    source: r.source,
    observedAt: r.observedAt,
    temperature: r.weather.temperature,
    condition: r.weather.condition,
    humidity: r.weather.humidity,
    usAqi: r.air.usAqi,
    pm25: r.air.pm25,
    category: r.air.category,
    bestWindow: r.bestWindow,
  }));
  rows.sort((a, b) => {
    if (a.usAqi === null) return b.usAqi === null ? 0 : 1;
    if (b.usAqi === null) return -1;
    return a.usAqi - b.usAqi;
  });
  return { cities: rows, rankedBy: 'US AQI (lowest first)' };
}

const citySchema = z.string().trim().min(1).max(100);

export const climateModule: DashboardModule = {
  id: 'climate',
  title: 'Weather & Air Quality',
  description: 'Current weather, air pollution, forecasts and saved cities.',

  routes(context) {
    const router = Router();
    const { climate, repo } = context;

    router.get('/cities', async (req, res) => {
      if (req.query.q === undefined) {
        res.json({ cities: PRESET_CITIES });
        return;
      }
      const q = z.string().trim().min(2).max(100).parse(req.query.q);
      res.json({ cities: await climate.search(q) });
    });

    router.get('/report', async (req, res) => {
      const location = parseLocationQuery(req.query);
      res.json(await climate.getReport(location));
    });

    router.post('/compare', async (req, res) => {
      const { locations } = z.object({ locations: z.array(locationSchema).min(2).max(6) }).parse(req.body);
      res.json(await compareReports(locations.map((l) => climate.getReport(l))));
    });

    router.get('/favorites', async (_req, res) => {
      res.json({ cities: await repo.listFavorites(userId(res)) });
    });

    router.post('/favorites', async (req, res) => {
      const location = locationSchema.parse(req.body);
      const id = userId(res);
      const current = await repo.listFavorites(id);
      const key = locationKey(location);
      if (current.length >= 12 && !current.some((c) => locationKey(c) === key)) {
        throw new AppError(400, 'favorite_limit', 'You can save up to 12 cities.');
      }
      await repo.addFavorite(id, key, location);
      res.status(201).json({ cities: await repo.listFavorites(id) });
    });

    router.delete('/favorites', async (req, res) => {
      const location = parseLocationQuery(req.query);
      const id = userId(res);
      const removed = await repo.removeFavorite(id, locationKey(location));
      if (!removed) throw new AppError(404, 'not_found', 'This city is not in your saved cities.');
      res.json({ cities: await repo.listFavorites(id) });
    });

    return router;
  },

  tools(context) {
    const { climate, repo } = context;
    const reportFor = async (city: string) => climate.getReport(await climate.resolve(city));
    const cityParams = {
      type: 'object',
      properties: { city: { type: 'string', description: 'City name, for example Delhi.' } },
      required: ['city'],
    };
    const single = z.object({ city: citySchema });

    return [
      defineTool({
        name: 'get_city_conditions',
        description: 'Get current weather and air quality, including US AQI, pollutants and health advice.',
        schema: single,
        parameters: cityParams,
        run: async ({ city }) => summarize(await reportFor(city)),
      }),
      defineTool({
        name: 'get_forecast',
        description: 'Get the five-day weather forecast and the next 24 hours of air quality in three-hour steps.',
        schema: single,
        parameters: cityParams,
        run: async ({ city }) => {
          const r = await reportFor(city);
          return {
            city: r.location.name,
            source: r.source,
            observedAt: r.observedAt,
            timezone: r.timezone,
            daily: r.daily,
            hourly: r.hourly.filter((_, i) => i % 3 === 0),
          };
        },
      }),
      defineTool({
        name: 'find_outdoor_window',
        description: 'Find the daylight hour in the next 24 hours with the lowest US AQI for outdoor activity.',
        schema: single,
        parameters: cityParams,
        run: async ({ city }) => {
          const r = await reportFor(city);
          return {
            city: r.location.name,
            source: r.source,
            timezone: r.timezone,
            currentAqi: r.air.usAqi,
            currentCategory: r.air.category,
            bestWindow: r.bestWindow,
          };
        },
      }),
      defineTool({
        name: 'compare_cities',
        description: 'Compare weather and air quality across two to six cities, ranked by cleanest air.',
        schema: z.object({ cities: z.array(citySchema).min(2).max(6) }),
        parameters: {
          type: 'object',
          properties: {
            cities: {
              type: 'array',
              items: { type: 'string' },
              minItems: 2,
              maxItems: 6,
              description: 'City names to compare.',
            },
          },
          required: ['cities'],
        },
        run: async ({ cities }) => compareReports(cities.map(reportFor)),
      }),
      defineTool({
        name: 'get_saved_cities',
        description: "List the signed-in user's saved cities.",
        schema: z.object({}),
        parameters: { type: 'object', properties: {} },
        run: async (_args, { userId: id }) => ({ cities: await repo.listFavorites(id) }),
      }),
    ];
  },
};
