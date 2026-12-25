import { createHash } from "node:crypto";
import { getEnv } from "@/lib/env";
import type { EmbeddingProvider } from "@/lib/ai/types";

const DIMENSION = 768;

/** Deterministic local embedding (hashed bag-of-words, L2-normalized). Used in dev/tests. */
export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly name = "local-hash-v1";
  readonly dimension = DIMENSION;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(text: string): number[] {
    const vec = new Array<number>(DIMENSION).fill(0);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9+#.\s-]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1);
    for (const token of tokens) {
      const hash = createHash("sha256").update(token).digest();
      const idx = hash.readUInt32BE(0) % DIMENSION;
      const sign = (hash[4] ?? 0) % 2 === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign;
    }
    const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
    return vec.map((v) => Number((v / norm).toFixed(6)));
  }
}

type CloudflareResponse = {
  result?: { data?: number[][] };
  success?: boolean;
  errors?: Array<{ message?: string }>;
};

/** Cloudflare Workers AI embeddings: @cf/baai/bge-base-en-v1.5 (768 dims). */
export class CloudflareEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly dimension: number;
  private readonly accountId: string;
  private readonly token: string;

  constructor(accountId: string, token: string, model: string, dimension: number) {
    this.accountId = accountId;
    this.token = token;
    this.name = model;
    this.dimension = dimension;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    // Workers AI accepts batches; keep chunks modest to fit function limits.
    for (let i = 0; i < texts.length; i += 20) {
      const batch = texts.slice(i, i + 20);
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/run/${this.name}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ text: batch }),
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (!res.ok) {
        throw new Error(`Cloudflare Workers AI embeddings failed (${res.status})`);
      }
      const json = (await res.json()) as CloudflareResponse;
      const data = json.result?.data;
      if (!Array.isArray(data)) {
        throw new Error(json.errors?.[0]?.message ?? "Invalid embedding response");
      }
      for (const vector of data) {
        if (vector.length !== this.dimension) {
          throw new Error(`Expected ${this.dimension} dimensions, got ${vector.length}`);
        }
        out.push(vector);
      }
    }
    return out;
  }
}

let provider: EmbeddingProvider | null = null;

export function getEmbeddingProvider(): EmbeddingProvider {
  if (provider) return provider;
  const env = getEnv();
  const useCloudflare =
    env.EMBEDDING_PROVIDER === "cloudflare" ||
    (env.EMBEDDING_PROVIDER === "auto" && Boolean(env.CLOUDFLARE_API_TOKEN && env.R2_ACCOUNT_ID));
  provider = useCloudflare
    ? new CloudflareEmbeddingProvider(
        env.R2_ACCOUNT_ID ?? "",
        env.CLOUDFLARE_API_TOKEN ?? "",
        env.EMBEDDING_MODEL,
        env.EMBEDDING_DIMENSION,
      )
    : new LocalEmbeddingProvider();
  return provider;
}

export function resetEmbeddingProviderCache(): void {
  provider = null;
}

/** Splits long documents into overlapping chunks suitable for bge-base-en-v1.5. */
export function chunkText(text: string, maxChars = 1200, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const lastBreak = clean.lastIndexOf("\n", end);
      if (lastBreak > start + maxChars * 0.5) end = lastBreak;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
