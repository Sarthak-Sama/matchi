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

const sha1 = (text: string | Buffer): string => createHash("sha1").update(text).digest("hex");

// YYYYMMDD plus 8 hex of the hash: the date reads well in a log, the hash says whether the inputs changed.
export function dataReleaseId(
  runs: readonly Pick<ReleaseImportRun, "id">[],
  catalogSha: string,
  now: Date = new Date(),
): string {
  const ids = runs.map((run) => run.id).sort();
  const hash = sha1(`${ids.join(",")}|${catalogSha}`).slice(0, 8);
  return `${now.toISOString().slice(0, 10).replaceAll("-", "")}-${hash}`;
}

async function catalogSha(): Promise<string> {
  return sha1(await readFile(path.join(DATA_DIR, "catalog.json")));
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

/** Records the current inputs as a release. Same inputs on the same day give the same id, so a rerun is a no-op. */
export async function recordDataRelease(client: Pool | PoolClient): Promise<string> {
  const [runs, sha] = await Promise.all([latestImportRuns(client), catalogSha()]);
  const id = dataReleaseId(runs, sha);
  await client.query(
    `INSERT INTO data_releases (id, catalog_sha, import_runs)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [id, sha, JSON.stringify(runs)],
  );
  console.log(`data release: ${id}`);
  return id;
}
