import { databaseSslFor } from "@tokyo/shared/server";
import { Pool } from "pg";

export function createPool(url = process.env.DATABASE_URL, max = 4): Pool {
  if (!url) throw new Error("DATABASE_URL is required");
  return new Pool({ connectionString: url, ssl: databaseSslFor(url), max });
}
