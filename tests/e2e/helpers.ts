import fs from "node:fs";
import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { config as loadEnv } from "dotenv";
import { buildSimpleDocx } from "../../src/lib/documents/simple-pdf";

loadEnv({ path: ".env.local" });

export const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
export const SEED_PASSWORD = process.env.SEED_PASSWORD ?? "";

export async function signInViaUi(page: Page, email: string, password = SEED_PASSWORD, startPath = "/login") {
  await page.goto(startPath);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
}

export async function api(
  request: APIRequestContext,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await request.fetch(urlPath, {
    method,
    headers: {
      Origin: BASE_URL,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { data: body } : {}),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status(), json: json as Record<string, unknown> };
}

export async function poll<T>(
  fn: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 120_000,
  intervalMs = 2500,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T;
  while (true) {
    last = await fn();
    if (predicate(last)) return last;
    if (Date.now() > deadline) throw new Error(`Poll timed out after ${timeoutMs}ms. Last value: ${JSON.stringify(last).slice(0, 500)}`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

export function writeResumeFixture(lines: string[], filename = "e2e-resume.docx"): string {
  const dir = path.join(process.cwd(), "tests", "fixtures");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, buildSimpleDocx(lines));
  return filePath;
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export { expect };
