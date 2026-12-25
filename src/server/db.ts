import "server-only";

import { attachDatabasePool } from "@vercel/functions";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/db/schema";
import { getEnv } from "@/lib/env";

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DbOrTx = Database | Tx;

const globalForDb = globalThis as unknown as { __atsPool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.__atsPool) {
    const pool = new Pool({
      connectionString: getEnv().DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (err) => {
      console.error("[db] idle client error", err.message);
    });
    attachDatabasePool(pool);
    globalForDb.__atsPool = pool;
  }
  return globalForDb.__atsPool;
}

export function getDb(): Database {
  return drizzle(getPool(), { schema });
}

export type TxContext = {
  orgId?: string;
  authUserId?: string;
  publicRead?: boolean;
  system?: boolean;
  inviteTokenHash?: string;
};

async function applyContext(tx: Tx, ctx: TxContext): Promise<void> {
  await tx.execute(sql`select
    set_config('app.org_id', ${ctx.orgId ?? ""}, true),
    set_config('app.auth_user_id', ${ctx.authUserId ?? ""}, true),
    set_config('app.public', ${ctx.publicRead ? "true" : ""}, true),
    set_config('app.system', ${ctx.system ? "true" : ""}, true),
    set_config('app.invite_token_hash', ${ctx.inviteTokenHash ?? ""}, true)
  `);
}

/**
 * Runs `fn` inside a transaction with transaction-local tenant context.
 * `set_config(..., true)` resets automatically at COMMIT/ROLLBACK, so pooled
 * connections never leak tenant identity between requests.
 */
export async function withContextTx<T>(ctx: TxContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await applyContext(tx, ctx);
    return fn(tx);
  });
}

export function withOrgTx<T>(
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
  extra?: Omit<TxContext, "orgId">,
): Promise<T> {
  return withContextTx({ ...extra, orgId }, fn);
}

export function withPublicTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContextTx({ publicRead: true }, fn);
}

export function withCandidateTx<T>(
  authUserId: string,
  fn: (tx: Tx) => Promise<T>,
  extra?: Omit<TxContext, "authUserId">,
): Promise<T> {
  return withContextTx(
    { authUserId, publicRead: true, orgId: extra?.orgId, system: extra?.system },
    fn,
  );
}

export function withSystemTx<T>(fn: (tx: Tx) => Promise<T>, orgId?: string): Promise<T> {
  return withContextTx({ system: true, orgId }, fn);
}

export async function pingDatabase(): Promise<boolean> {
  await getPool().query("select 1");
  return true;
}

/** Switches the transaction-local org context mid-transaction (server-trusted flows only). */
export async function setTxOrgId(tx: Tx, orgId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
}

export async function setTxAuthUserId(tx: Tx, authUserId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.auth_user_id', ${authUserId}, true)`);
}

export function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23505" || e.cause?.code === "23505";
}

export function isForeignKeyViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23503" || e.cause?.code === "23503";
}
