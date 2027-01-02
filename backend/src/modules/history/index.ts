import { Router } from 'express';
import { z } from 'zod';
import { locationSchema } from '../../domain/cities';
import { defineTool, type DashboardModule } from '../registry';
import { FIRST_YEAR, LAST_YEAR, LiveHistoryProvider, RecordedHistoryProvider, type HistoryProvider } from './data';

const numericYear = z.string().regex(/^\d{4}$/).transform(Number);
const year = z.number().int().min(FIRST_YEAR).max(LAST_YEAR);
const period = z.object({
  startYear: year.default(2016),
  endYear: year.default(LAST_YEAR),
}).refine((p) => p.startYear <= p.endYear, {
  message: 'Start year must be before or equal to end year.',
  path: ['startYear'],
});

export function createHistoryModule(injected?: HistoryProvider): DashboardModule {
  // Routes and agent tools receive the same context; share one provider between them.
  const providers = new WeakMap<object, HistoryProvider>();

  function providerFor(context: import('../registry').ModuleContext): HistoryProvider {
    if (injected) return injected;
    let provider = providers.get(context.climate);
    if (!provider) {
      provider = context.settings.dataMode === 'live'
        ? new LiveHistoryProvider(undefined, context.settings.cacheTtlSeconds * 1000)
        : new RecordedHistoryProvider();
      providers.set(context.climate, provider);
    }
    return provider;
  }

  return {
    id: 'history',
    title: 'Historical climate trends',
    description: 'Explore annual temperature, rainfall and seasonal patterns from 2010 to 2025.',
    routes(context) {
      const router = Router();
      const provider = providerFor(context);
      router.get('/report', async (req, res) => {
        const raw = z.object({
          name: z.string(),
          country: z.string().default(''),
          latitude: z.string().trim().min(1),
          longitude: z.string().trim().min(1),
          startYear: numericYear.optional(),
          endYear: numericYear.optional(),
        }).parse(req.query);
        const location = locationSchema.parse({
          name: raw.name,
          country: raw.country,
          latitude: Number(raw.latitude),
          longitude: Number(raw.longitude),
        });
        const p = period.parse({ startYear: raw.startYear, endYear: raw.endYear });
        res.json(await provider.get(location, p.startYear, p.endYear));
      });
      return router;
    },
    tools(context) {
      const provider = providerFor(context);
      return [
        defineTool({
          name: 'get_historical_climate',
          description: 'Get historical annual temperature and precipitation trends for a city between 2010 and 2025.',
          schema: z.object({
            city: z.string().trim().min(1).max(100),
            startYear: year.optional(),
            endYear: year.optional(),
          }),
          parameters: {
            type: 'object',
            properties: {
              city: { type: 'string', description: 'City name, for example Delhi.' },
              startYear: { type: 'integer', minimum: FIRST_YEAR, maximum: LAST_YEAR },
              endYear: { type: 'integer', minimum: FIRST_YEAR, maximum: LAST_YEAR },
            },
            required: ['city'],
          },
          run: async ({ city, startYear, endYear }) => {
            const p = period.parse({ startYear, endYear });
            const location = await context.climate.resolve(city);
            const report = await provider.get(location, p.startYear, p.endYear);
            return { city: location.name, startYear: p.startYear, endYear: p.endYear, source: report.source,
              summary: report.summary, annual: report.annual };
          },
        }),
      ];
    },
  };
}

export const historyModule = createHistoryModule();
