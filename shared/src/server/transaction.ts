import type { Db } from "./open-page.js";

interface Pooled extends Db {
  totalCount: number;
  connect(): Promise<Db & { release(broken?: boolean): void }>;
}
const isPool = (db: Db): db is Pooled => "totalCount" in db && "connect" in db;

async function run<T>(client: Db, work: (client: Db) => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

// Takes a pool, or one connection that is not already inside a transaction.
export async function inTransaction<T>(db: Db, work: (client: Db) => Promise<T>): Promise<T> {
  if (!isPool(db)) return run(db, work);
  const client = await db.connect();
  try {
    return await run(client, work);
  } finally {
    client.release();
  }
}
