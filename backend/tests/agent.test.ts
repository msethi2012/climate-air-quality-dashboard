import { Router } from 'express';
import { z } from 'zod';
import { ClimateAgent } from '../src/application/agent/graph';
import { MockClimateModel, mentionedCities } from '../src/application/agent/mock';
import { VertexGeminiModel, type GenAIClient } from '../src/application/agent/vertex';
import type { PlannerInput, PlannerModel } from '../src/application/agent/types';
import { defineTool, ModuleRegistry, type DashboardModule } from '../src/modules/registry';
import type { ToolTrace } from '../src/domain/storage';

const mockGenerate = jest.fn();
const mockGoogle = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation((options) => {
    mockGoogle(options);
    return { models: { generateContent: mockGenerate } };
  }),
}));

const input: PlannerInput = { question: 'How is the air?', city: 'Delhi', history: [], rounds: [], tools: [] };

function tool(name: string, result: unknown) {
  return defineTool({
    name, description: name, parameters: { type: 'object', properties: {} },
    schema: z.object({ city: z.string().optional() }),
    run: async () => {
      if (result instanceof Error) throw result;
      return result;
    },
  });
}

describe('LangGraph agent', () => {
  test('returns tool errors to the model and preserves context', async () => {
    const decide = jest.fn<ReturnType<PlannerModel['decide']>, [PlannerInput]>()
      .mockResolvedValueOnce({
        kind: 'tools',
        calls: [
          { name: 'unknown', args: {} },
          { name: 'bad', args: { city: 1 } },
          { name: 'broken', args: {} },
        ],
      })
      .mockResolvedValueOnce({ kind: 'answer', text: 'Some data was unavailable.' });
    const agent = new ClimateAgent({ decide }, () => [tool('bad', {}), tool('broken', new Error('internal'))]);
    const result = await agent.ask('question', 'Delhi', { userId: 'u' });
    expect(result.trace.map((t) => t.result)).toEqual([
      'Unknown tool: unknown', 'Invalid tool arguments.', 'The tool could not retrieve data.',
    ]);
    expect(decide.mock.calls[1]![0].rounds[0]!.results).toHaveLength(3);
  });

  test('stops when the model exceeds limits', async () => {
    const loop: PlannerModel = { decide: async () => ({ kind: 'tools', calls: [{ name: 'ok', args: {} }] }) };
    await expect(new ClimateAgent(loop, () => [tool('ok', 1)]).ask('q', 'Delhi', { userId: 'u' }))
      .rejects.toMatchObject({ code: 'agent_limit' });
    const many: PlannerModel = {
      decide: async () => ({ kind: 'tools', calls: Array.from({ length: 7 }, () => ({ name: 'ok', args: {} })) }),
    };
    await expect(new ClimateAgent(many, () => []).ask('q', 'Delhi', { userId: 'u' }))
      .rejects.toMatchObject({ code: 'agent_limit' });
  });
});

describe('Vertex AI Gemini', () => {
  const options = { project: 'project', location: 'global', model: 'gemini-test' };

  test('uses Vertex AI with application default credentials', async () => {
    mockGenerate.mockResolvedValue({ text: 'Hello' });
    const model = new VertexGeminiModel(options);
    expect(mockGoogle).toHaveBeenCalledWith({ vertexai: true, project: 'project', location: 'global' });
    await expect(model.decide(input)).resolves.toEqual({ kind: 'answer', text: 'Hello' });
  });

  test('runs the complete Gemini function-calling loop', async () => {
    const content = {
      role: 'model',
      parts: [{ functionCall: { id: '1', name: 'ok', args: { city: 'Delhi' } }, thoughtSignature: 'signature' }],
    };
    const generateContent = jest.fn<ReturnType<GenAIClient['models']['generateContent']>, Parameters<GenAIClient['models']['generateContent']>>()
      .mockResolvedValueOnce({
        functionCalls: [{ id: '1', name: 'ok', args: { city: 'Delhi' } }, { name: 'bad' }, {}],
        candidates: [{ content }],
      })
      .mockResolvedValueOnce({ text: '  Final answer  ' });
    const model = new VertexGeminiModel(options, { models: { generateContent } });
    const agent = new ClimateAgent(model, () => [tool('ok', { aqi: 20 }), tool('bad', new Error('fail'))]);
    const result = await agent.ask('Question', 'Delhi', { userId: 'u' }, [{ question: 'Previous', answer: 'Before' }]);
    expect(result.answer).toBe('Final answer');
    const second = generateContent.mock.calls[1]![0];
    expect(second.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Previous' }] });
    expect(second.contents[3]).toEqual(content);
    expect(second.contents[4]!.parts).toEqual([
      { functionResponse: { id: '1', name: 'ok', response: { result: { aqi: 20 } } } },
      { functionResponse: { name: 'bad', response: { error: 'The tool could not retrieve data.' } } },
      { functionResponse: { name: '', response: { error: 'Unknown tool: ' } } },
    ]);
    expect(second.model).toBe('gemini-test');
  });

  test('reconstructs missing model content and handles failures', async () => {
    const generateContent = jest.fn<ReturnType<GenAIClient['models']['generateContent']>, Parameters<GenAIClient['models']['generateContent']>>()
      .mockResolvedValueOnce({ functionCalls: [{ name: 'ok' }] })
      .mockResolvedValueOnce({ text: '' })
      .mockRejectedValueOnce(new Error('unavailable'));
    const model = new VertexGeminiModel(options, { models: { generateContent } });
    const round = {
      calls: [{ name: 'ok', args: {} }, { id: '2', name: 'ok', args: {} }],
      results: [] as ToolTrace[],
    };
    await expect(model.decide({
      ...input, rounds: [round], tools: [{ name: 'ok', description: 'OK', parameters: {} }],
    })).resolves.toMatchObject({ kind: 'tools' });
    await expect(model.decide(input)).rejects.toMatchObject({ code: 'ai_unavailable' });
    await expect(model.decide(input)).rejects.toMatchObject({ code: 'ai_unavailable' });
  });
});

describe('offline model', () => {
  const model = new MockClimateModel();
  const render = async (name: string, result: unknown, ok = true) =>
    model.decide({ ...input, rounds: [{ calls: [], results: [{ tool: name, args: {}, result, ok }] }] });

  test('recognizes named cities', () => {
    expect(mentionedCities('Weather in Paris and London and London')).toEqual(['Paris', 'London']);
    expect(mentionedCities('What about Today? Rain in London City')).toEqual(['London']);
  });

  test('handles comparison fallback and unavailable tools', async () => {
    const tools = [{ name: 'compare_cities', description: '', parameters: {} }];
    await expect(model.decide({ ...input, question: 'Compare cities', tools })).resolves.toEqual({
      kind: 'tools', calls: [{ name: 'compare_cities', args: { cities: ['Delhi', 'Mumbai', 'Chandigarh'] } }],
    });
    await expect(model.decide(input)).resolves.toEqual({
      kind: 'answer', text: 'The requested climate tool is not enabled.',
    });
  });

  test('renders different tool results', async () => {
    const cases: [string, unknown, string][] = [
      ['find_outdoor_window', { city: 'Delhi', bestWindow: null }, 'No outdoor-window'],
      ['get_saved_cities', { cities: [{ name: 'Tokyo' }] }, 'Your saved cities: Tokyo'],
      ['custom', { hello: 1 }, '{"hello":1}'],
      ['compare_cities', { cities: [] }, 'unavailable'],
      ['compare_cities', { cities: [{ city: 'Delhi', usAqi: 20, category: { label: 'Good' }, temperature: null, condition: 'Clear', source: 'live' }] }, 'Live data'],
      ['get_forecast', { city: 'Delhi', source: 'live', daily: [{ date: '2026-12-31', condition: 'Rain', minTemperature: 1, maxTemperature: 2, precipitation: 3 }] }, 'live data'],
    ];
    for (const [name, result, expected] of cases) {
      const decision = await render(name, result);
      expect(decision.kind === 'answer' && decision.text).toContain(expected);
    }
    await expect(render('broken', 'failed', false)).resolves.toEqual({
      kind: 'answer', text: 'Could not complete broken: failed',
    });
  });
});

describe('module registry', () => {
  const context = {} as Parameters<ModuleRegistry['initialize']>[1];
  const make = (id: string, extra: Partial<DashboardModule> = {}): DashboardModule => ({
    id, title: id, description: id, routes: () => Router(), ...extra,
  });

  test('loads dependencies and exposes registered tools', () => {
    const registry = new ModuleRegistry()
      .register(make('base'))
      .register(make('dependent', { dependencies: ['base'] }));
    registry.initialize(['dependent', 'base'], context);
    expect(registry.list().map((m) => m.id)).toEqual(['base', 'dependent']);
    expect(registry.tools()).toEqual([]);
    expect(() => registry.register(make('late'))).toThrow('already initialized');
    expect(() => registry.initialize([], context)).toThrow('already initialized');
  });

  test('rejects invalid registrations and dependency cycles', () => {
    expect(() => new ModuleRegistry().register(make('Bad id'))).toThrow('Invalid module');
    const r = new ModuleRegistry().register(make('a', { dependencies: ['b'] })).register(make('b', { dependencies: ['a'] }));
    expect(() => r.register(make('a'))).toThrow('Duplicate module');
    expect(() => r.initialize(['a'], context)).toThrow('Circular');
    expect(() => r.initialize(['missing'], context)).toThrow('Unknown module');
    const duplicates = new ModuleRegistry()
      .register(make('a', { tools: () => [tool('same', 1)] }))
      .register(make('b', { tools: () => [tool('same', 2)] }));
    expect(() => duplicates.initialize(['a', 'b'], context)).toThrow('Duplicate tool');
  });
});
