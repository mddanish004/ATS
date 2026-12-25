import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Pool } from "pg";

/**
 * Creates the LangGraph checkpoint schema/tables using the owner connection and
 * grants least-privilege runtime access to ats_app. Run with migrations.
 */
async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error("DATABASE_URL_UNPOOLED is required");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const saver = new PostgresSaver(pool, undefined, { schema: "langgraph" });
    await saver.setup();
    await pool.query(`
      GRANT USAGE ON SCHEMA langgraph TO ats_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA langgraph TO ats_app;
    `);
    console.log("LangGraph checkpoint schema ready (schema: langgraph).");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
