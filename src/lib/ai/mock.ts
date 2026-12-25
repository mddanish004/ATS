import { errors } from "@/lib/errors";
import type {
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  LLMProvider,
} from "@/lib/ai/types";

/**
 * Deterministic provider used for local development, tests and graceful fallback
 * when Groq is not configured or unavailable. Callers supply a validated fallback
 * for structured tasks; no network call is made.
 */
export class MockLLMProvider implements LLMProvider {
  readonly name = "mock";
  readonly model = "mock-deterministic";

  async generate<T>(_messages: ChatMessage[], options: GenerateOptions<T>): Promise<GenerateResult<T>> {
    if (options.fallback === undefined) {
      throw errors.upstream("Mock LLM requires a deterministic fallback for this task");
    }
    const data = options.schema.parse(options.fallback);
    return {
      data,
      raw: JSON.stringify(data),
      model: this.model,
      usedFallback: true,
    };
  }

  async *generateStream(messages: ChatMessage[], fallbackText?: string): AsyncIterable<string> {
    const text =
      fallbackText ??
      "I'm running in local mock mode, so I can only use deterministic tools right now.";
    const chunks = text.match(/.{1,48}(\s|$)/g) ?? [text];
    for (const chunk of chunks) {
      yield chunk;
    }
    void messages;
  }
}
