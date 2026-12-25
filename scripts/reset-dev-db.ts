/**
 * Destructive development helper: truncates application tables and LangGraph
 * checkpoints, removes local dev storage. Refuses production and requires
 * CONFIRM_DEV_RESET=1. Run `npm run db:seed` afterwards to restore seed data.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

async function main() {
  if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
    throw new Error("Refusing to reset a production environment");
  }
  if (process.env.CONFIRM_DEV_RESET !== "1") {
    throw new Error("Set CONFIRM_DEV_RESET=1 to confirm truncating development data");
  }
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("DATABASE_URL_UNPOOLED is required");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const tables = await pool.query(`
      select tablename from pg_tables where schemaname = 'public' and tablename <> '_drizzle_migrations'
    `);
    if (tables.rows.length > 0) {
      const list = tables.rows.map((r) => `"public"."${String(r.tablename).replace(/"/g, "")}"`).join(", ");
      await pool.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }
    const lg = await pool.query(`select tablename from pg_tables where schemaname = 'langgraph'`);
    if (lg.rows.length > 0) {
      const list = lg.rows.map((r) => `"langgraph"."${String(r.tablename).replace(/"/g, "")}"`).join(", ");
      await pool.query(`TRUNCATE TABLE ${list} CASCADE`);
    }
    console.log("Truncated application tables and LangGraph checkpoints.");
  } finally {
    await pool.end();
  }
  const storageDir = process.env.STORAGE_LOCAL_DIR ?? path.join(process.cwd(), ".data", "storage");
  await fs.rm(storageDir, { recursive: true, force: true });
  console.log(`Removed local storage directory ${storageDir}.`);
  console.log("Neon Auth identities were NOT deleted (never alter the neon_auth schema from this script).");
  console.log("Run `npm run db:seed` to reseed deterministic development data.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
