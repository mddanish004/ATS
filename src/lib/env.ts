import { z } from "zod";

const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : v);

const boolString = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  return ["true", "1", "yes", "on"].includes(v.trim().toLowerCase());
}, z.boolean());

const emptyToUndefined = z.preprocess((v) => {
  const t = trimmed(v);
  return t === "" ? undefined : t;
}, z.string().optional());

const envSchema = z.object({
  APP_URL: z.string().url().default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_URL_UNPOOLED: emptyToUndefined,

  NEON_AUTH_BASE_URL: z.string().url("NEON_AUTH_BASE_URL must be a valid URL"),
  NEON_AUTH_COOKIE_SECRET: z
    .string()
    .min(32, "NEON_AUTH_COOKIE_SECRET must be at least 32 characters"),

  GROQ_API_KEY: emptyToUndefined,
  GROQ_MODEL: emptyToUndefined,
  AI_PROVIDER: z.enum(["auto", "groq", "mock"]).default("auto"),

  EMBEDDING_PROVIDER: z.enum(["auto", "cloudflare", "local"]).default("auto"),
  CLOUDFLARE_API_TOKEN: emptyToUndefined,
  EMBEDDING_MODEL: z.string().default("@cf/baai/bge-base-en-v1.5"),
  EMBEDDING_DIMENSION: z.coerce.number().int().positive().default(768),

  R2_ACCOUNT_ID: emptyToUndefined,
  R2_ACCESS_KEY_ID: emptyToUndefined,
  R2_SECRET_ACCESS_KEY: emptyToUndefined,
  R2_BUCKET: z.string().default("ats-documents"),
  STORAGE_DRIVER: z.enum(["auto", "r2", "local"]).default("auto"),

  GOOGLE_CLIENT_ID: emptyToUndefined,
  GOOGLE_CLIENT_SECRET: emptyToUndefined,
  GOOGLE_REDIRECT_URI: emptyToUndefined,
  GMAIL_ENABLED: boolString.default(false),
  GOOGLE_CALENDAR_ENABLED: boolString.default(false),
  GOOGLE_DRIVE_ENABLED: boolString.default(false),

  SMTP_HOST: emptyToUndefined,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USERNAME: emptyToUndefined,
  SMTP_PASSWORD: emptyToUndefined,
  SMTP_FROM_EMAIL: emptyToUndefined,
  SMTP_FROM_NAME: z.string().default("Agentic ATS"),

  ENCRYPTION_KEY: z
    .string()
    .min(1, "ENCRYPTION_KEY is required")
    .refine((v) => {
      try {
        return Buffer.from(v, "base64").length === 32;
      } catch {
        return false;
      }
    }, "ENCRYPTION_KEY must be a base64-encoded 32-byte key"),
  CRON_SECRET: z.string().min(16, "CRON_SECRET must be at least 16 characters"),

  SEED_PASSWORD: emptyToUndefined,

  // Development-only: treat signed-in users as email-verified when shared Neon Auth
  // email delivery cannot reach .test addresses. Rejected in production.
  DEV_ASSUME_EMAIL_VERIFIED: boolString.default(false),
}).superRefine((data, ctx) => {
  if (data.DEV_ASSUME_EMAIL_VERIFIED && (data.VERCEL_ENV === "production" || data.NODE_ENV === "production")) {
    ctx.addIssue({
      code: "custom",
      path: ["DEV_ASSUME_EMAIL_VERIFIED"],
      message: "DEV_ASSUME_EMAIL_VERIFIED must not be enabled in production",
    });
  }
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: clear the memoized env after changing process.env. */
export function resetEnvCache(): void {
  cached = null;
}

export function isProduction(): boolean {
  return (process.env.VERCEL_ENV ?? process.env.NODE_ENV) === "production";
}

export function getLlmMode(): "groq" | "mock" {
  const e = getEnv();
  if (e.AI_PROVIDER === "mock") return "mock";
  if (e.AI_PROVIDER === "groq") {
    if (!e.GROQ_API_KEY) throw new Error("AI_PROVIDER=groq requires GROQ_API_KEY");
    return "groq";
  }
  return e.GROQ_API_KEY ? "groq" : "mock";
}

export function getEmbeddingMode(): "cloudflare" | "local" {
  const e = getEnv();
  if (e.EMBEDDING_PROVIDER === "local") return "local";
  if (e.EMBEDDING_PROVIDER === "cloudflare") {
    if (!e.CLOUDFLARE_API_TOKEN) {
      throw new Error("EMBEDDING_PROVIDER=cloudflare requires CLOUDFLARE_API_TOKEN");
    }
    return "cloudflare";
  }
  return e.CLOUDFLARE_API_TOKEN && e.R2_ACCOUNT_ID ? "cloudflare" : "local";
}

export function getStorageMode(): "r2" | "local" {
  const e = getEnv();
  if (e.STORAGE_DRIVER === "local") return "local";
  const hasR2 = Boolean(e.R2_ACCOUNT_ID && e.R2_ACCESS_KEY_ID && e.R2_SECRET_ACCESS_KEY);
  if (e.STORAGE_DRIVER === "r2" && !hasR2) {
    throw new Error("STORAGE_DRIVER=r2 requires R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY");
  }
  return hasR2 ? "r2" : "local";
}
