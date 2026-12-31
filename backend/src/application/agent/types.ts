import type { Content } from '@google/genai';
import type { ToolTrace } from '../../domain/storage';

export interface ToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AgentRound {
  calls: ToolCall[];
  results: ToolTrace[];
  modelContent?: Content;
}

export interface PlannerInput {
  question: string;
  city: string;
  history: { question: string; answer: string }[];
  rounds: AgentRound[];
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
}

export type Decision =
  | { kind: 'answer'; text: string }
  | { kind: 'tools'; calls: ToolCall[]; modelContent?: Content };

export interface PlannerModel {
  decide(input: PlannerInput): Promise<Decision>;
}
