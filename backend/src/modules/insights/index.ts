import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ClimateAgent } from '../../application/agent/graph';
import type { Insight } from '../../domain/storage';
import { userId } from '../climate';
import type { DashboardModule } from '../registry';

export const insightsModule: DashboardModule = {
  id: 'insights',
  title: 'AI Climate Insights',
  description: 'Ask a LangGraph agent about weather, pollution and outdoor activities.',
  dependencies: ['climate'],

  routes(context) {
    const router = Router();
    const { repo, settings, climate } = context;
    const agent = new ClimateAgent(context.model, context.tools);

    router.get('/tools', (_req, res) => {
      res.json({ tools: context.tools().map(({ name, description }) => ({ name, description })) });
    });

    router.get('/history', async (_req, res) => {
      res.json({ insights: await repo.listInsights(userId(res), 20) });
    });

    router.delete('/history', async (_req, res) => {
      await repo.clearInsights(userId(res));
      res.status(204).end();
    });

    router.post('/ask', async (req, res) => {
      const body = z
        .object({
          question: z.string().trim().min(2).max(1000),
          city: z.string().trim().min(1).max(100).default('Delhi'),
        })
        .parse(req.body);
      const id = userId(res);
      const previous = await repo.listInsights(id, 5);
      const history = previous.reverse().map(({ question, answer }) => ({ question, answer }));
      // Validate the selected city before spending a model call.
      const location = await climate.resolve(body.city);
      const result = await agent.ask(body.question, location.name, { userId: id }, history);
      const insight: Insight = {
        id: randomUUID(),
        userId: id,
        question: body.question,
        city: location.name,
        answer: result.answer,
        mode: settings.aiMode,
        trace: result.trace,
        createdAt: new Date().toISOString(),
      };
      await repo.saveInsight(insight);
      res.status(201).json(insight);
    });

    return router;
  },
};
