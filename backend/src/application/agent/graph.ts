import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { ZodError } from 'zod';
import { AppError } from '../../domain/errors';
import type { ToolTrace } from '../../domain/storage';
import type { AgentTool, ToolContext } from '../../modules/registry';
import type { AgentRound, Decision, PlannerModel } from './types';

const State = Annotation.Root({
  rounds: Annotation<AgentRound[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  decision: Annotation<Decision | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
});

export const MAX_TOOL_ROUNDS = 4;
export const MAX_CALLS_PER_ROUND = 6;

export interface AgentAnswer {
  answer: string;
  trace: ToolTrace[];
}

export class ClimateAgent {
  constructor(
    private readonly model: PlannerModel,
    private readonly tools: () => AgentTool[],
  ) {}

  async ask(
    question: string,
    city: string,
    context: ToolContext,
    history: { question: string; answer: string }[] = [],
  ): Promise<AgentAnswer> {
    const tools = this.tools();
    const byName = new Map(tools.map((t) => [t.name, t]));

    const graph = new StateGraph(State)
      .addNode('model', async (state) => {
        if (state.rounds.length >= MAX_TOOL_ROUNDS) {
          throw new AppError(502, 'agent_limit', 'The assistant reached its tool-call limit. Try a simpler question.');
        }
        const decision = await this.model.decide({
          question,
          city,
          history,
          rounds: state.rounds,
          tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
        });
        if (decision.kind === 'tools' && (decision.calls.length === 0 || decision.calls.length > MAX_CALLS_PER_ROUND)) {
          throw new AppError(502, 'agent_limit', 'The assistant requested an invalid number of tool calls.');
        }
        return { decision };
      })
      .addNode('tools', async (state) => {
        const decision = state.decision;
        if (!decision || decision.kind !== 'tools') throw new Error('Tool node requires tool calls.');
        const results = await Promise.all(
          decision.calls.map(async (call): Promise<ToolTrace> => {
            const tool = byName.get(call.name);
            if (!tool) {
              return { tool: call.name, args: call.args, ok: false, result: 'Unknown tool: ' + call.name };
            }
            try {
              const result = await tool.execute(call.args, context);
              return { tool: call.name, args: call.args, ok: true, result };
            } catch (error) {
              let message = 'The tool could not retrieve data.';
              if (error instanceof AppError) message = error.message;
              else if (error instanceof ZodError) message = 'Invalid tool arguments.';
              return { tool: call.name, args: call.args, ok: false, result: message };
            }
          }),
        );
        const round: AgentRound = {
          calls: decision.calls,
          results,
          ...(decision.modelContent ? { modelContent: decision.modelContent } : {}),
        };
        return { rounds: [round] };
      })
      .addEdge(START, 'model')
      .addConditionalEdges('model', (state) => (state.decision?.kind === 'tools' ? 'tools' : END), ['tools', END])
      .addEdge('tools', 'model')
      .compile();

    const result = await graph.invoke({ rounds: [], decision: null }, { recursionLimit: 20 });
    if (!result.decision || result.decision.kind !== 'answer') {
      throw new AppError(502, 'ai_unavailable', 'The assistant did not return an answer.');
    }
    return { answer: result.decision.text, trace: result.rounds.flatMap((r) => r.results) };
  }
}
