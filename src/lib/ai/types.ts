import type { ZodType } from "zod";

export type ChatRole = "system" | "user" | "assistant";
export type ChatMessage = { role: ChatRole; content: string };

export type TokenUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export type GenerateOptions<T> = {
  schema: ZodType<T>;
  fallback?: T;
  temperature?: number;
  maxTokens?: number;
  /** Short description of the expected JSON shape for providers without schema support. */
  schemaHint?: string;
};

export type GenerateResult<T> = {
  data: T;
  raw: string;
  model: string;
  usage?: TokenUsage;
  usedFallback: boolean;
};

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  generate<T>(messages: ChatMessage[], options: GenerateOptions<T>): Promise<GenerateResult<T>>;
  generateStream(messages: ChatMessage[], fallbackText?: string): AsyncIterable<string>;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimension: number;
  embed(texts: string[]): Promise<number[][]>;
}
