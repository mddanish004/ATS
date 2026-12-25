import Groq from "groq-sdk";
import { z } from "zod";
import { errors } from "@/lib/errors";
import type {
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  LLMProvider,
} from "@/lib/ai/types";

type GroqClient = InstanceType<typeof Groq>;

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Model did not return a JSON object");
  }
}

export class GroqProvider implements LLMProvider {
  readonly name = "groq";
  readonly model: string;
  private readonly client: GroqClient;

  constructor(apiKey: string, model: string) {
    if (!model) throw errors.validation("GROQ_MODEL must be configured when using Groq");
    this.model = model;
    this.client = new Groq({ apiKey, timeout: 25_000, maxRetries: 2 });
  }

  async generate<T>(messages: ChatMessage[], options: GenerateOptions<T>): Promise<GenerateResult<T>> {
    const schemaNote = options.schemaHint
      ? `Return ONLY a JSON object matching this shape: ${options.schemaHint}`
      : "Return ONLY a valid JSON object. Do not wrap it in markdown.";

    const baseMessages: ChatMessage[] = [
      ...messages,
      ...(messages.some((m) => m.role === "system" && m.content.includes("JSON"))
        ? []
        : [{ role: "system" as const, content: schemaNote }]),
    ];

    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const completion = await this.client.chat.completions.create({
          model: this.model,
          messages: baseMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          temperature: options.temperature ?? 0.2,
          max_tokens: options.maxTokens ?? 1800,
          response_format: { type: "json_object" },
        });
        const raw = completion.choices[0]?.message?.content ?? "";
        let parsedJson: unknown;
        try {
          parsedJson = extractJsonObject(raw);
        } catch (parseErr) {
          lastError = parseErr;
          baseMessages.push({
            role: "assistant",
            content: raw,
          });
          baseMessages.push({
            role: "user",
            content: "Your previous response was not valid JSON. Return only the JSON object.",
          });
          continue;
        }
        const parsed = options.schema.safeParse(parsedJson);
        if (!parsed.success) {
          lastError = parsed.error;
          baseMessages.push({ role: "assistant", content: raw });
          baseMessages.push({
            role: "user",
            content: `Your JSON failed validation: ${parsed.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")}. Return corrected JSON only.`,
          });
          continue;
        }
        return {
          data: parsed.data,
          raw,
          model: this.model,
          usage: {
            prompt_tokens: completion.usage?.prompt_tokens,
            completion_tokens: completion.usage?.completion_tokens,
            total_tokens: completion.usage?.total_tokens,
          },
          usedFallback: false,
        };
      } catch (err) {
        lastError = err;
        const status = (err as { status?: number }).status;
        if (status && status >= 400 && status < 500 && status !== 429) break;
      }
    }

    const message =
      lastError instanceof z.ZodError
        ? "Groq returned output that failed validation"
        : lastError instanceof Error
          ? `Groq request failed: ${lastError.message.slice(0, 160)}`
          : "Groq request failed";
    throw errors.upstream(message);
  }

  async *generateStream(messages: ChatMessage[]): AsyncIterable<string> {
    try {
      const stream = await this.client.chat.completions.create({
        model: this.model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        temperature: 0.3,
        max_tokens: 1200,
        stream: true,
      });
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content;
        if (delta) yield delta;
      }
    } catch (err) {
      throw errors.upstream(
        `Groq stream failed: ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}`,
      );
    }
  }
}
