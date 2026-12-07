import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Pool, PoolClient } from "pg";

import { DATA_DIR } from "../data-catalog.js";

interface ReleaseImportRun {
  readonly id: string;
  readonly source: string;
  readonly status: string;
  readonly sourceUpdatedAt: string | null;
  readonly finishedAt: string | null;
}

function sha1(content: string | Buffer): string {
  return createHash("sha1").update(content).digest("hex");
}

export function dataReleaseId(
  runIds: readonly string[],
  catalogSha: string,
  now: Date = new Date(),
): string {
  const hash = sha1(`${[...runIds].sort().join(",")}|${catalogSha}`).slice(0, 8);
  return `${now.toISOString().slice(0, 10).replaceAll("-", "")}-${hash}`;
}

async function latestImportRuns(client: Pool | PoolClient): Promise<ReleaseImportRun[]> {
  const { rows } = await client.query<ReleaseImportRun>(
    `SELECT DISTINCT ON (source)
       id::text AS id, source, status,
       source_updated_at AS "sourceUpdatedAt", finished_at AS "finishedAt"
     FROM import_runs
     ORDER BY source, started_at DESC, id DESC`,
  );
  return rows;
}

export async function recordDataRelease(client: Pool | PoolClient): Promise<string> {
  const runs = await latestImportRuns(client);
  const catalogSha = sha1(await readFile(path.join(DATA_DIR, "catalog.json")));
  const id = dataReleaseId(
    runs.map((run) => run.id),
    catalogSha,
  );
  await client.query(
    `INSERT INTO data_releases (id, catalog_sha, import_runs)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [id, catalogSha, JSON.stringify(runs)],
  );
  return id;
}
