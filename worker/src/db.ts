import { databaseSslFor } from "@tokyo/shared/server";
import { Pool } from "pg";

export function createPool(url = process.env.DATABASE_URL, max = 4): Pool {
  if (!url) throw new Error("DATABASE_URL is required");
  return new Pool({ connectionString: url, ssl: databaseSslFor(url), max });
}

// The commands run by hand write homes, and the .env beside them may name the live database.
export async function withLocalPool(work: (pool: Pool) => Promise<void>): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url || databaseSslFor(url) !== false) {
    throw new Error("Refusing to run: DATABASE_URL must name a database on this computer");
  }
  const pool = createPool(url);
  try {
    await work(pool);
  } finally {
    await pool.end();
  }
}
