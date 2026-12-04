import type { DbPool } from "../../db.js";

const LATEST_IMPORT_RUNS_SQL = `
  SELECT DISTINCT ON (source)
    source,
    status,
    source_updated_at AS "sourceUpdatedAt",
    started_at AS "startedAt",
    finished_at AS "finishedAt",
    rows_imported AS "rowsImported",
    error
  FROM public.import_runs
  ORDER BY source, started_at DESC
`;

const LATEST_SUCCESSFUL_IMPORT_RUNS_SQL = `
  SELECT DISTINCT ON (source)
    source,
    status,
    source_updated_at AS "sourceUpdatedAt",
    started_at AS "startedAt",
    finished_at AS "finishedAt",
    rows_imported AS "rowsImported",
    error
  FROM public.import_runs
  WHERE status = 'success'
  ORDER BY source, started_at DESC
`;

interface LatestImportRunRow {
  readonly source: string;
  readonly status: string;
  readonly sourceUpdatedAt: Date | null;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly rowsImported: number | null;
  readonly error: string | null;
}

export interface LatestImportRun {
  readonly source: string;
  readonly status: string;
  readonly sourceUpdatedAt: string | null;

  readonly importedAt: string | null;
  readonly rowsImported: number | null;
  readonly error: string | null;
}

function mapRow(row: LatestImportRunRow): LatestImportRun {
  return {
    source: row.source,
    status: row.status,
    sourceUpdatedAt: row.sourceUpdatedAt ? row.sourceUpdatedAt.toISOString() : null,
    importedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    rowsImported: row.rowsImported,
    error: row.error,
  };
}

export async function loadLatestImportRuns(pool: DbPool): Promise<LatestImportRun[]> {
  const result = (await pool.query(LATEST_IMPORT_RUNS_SQL)) as { rows: LatestImportRunRow[] };
  return result.rows.map(mapRow);
}

export async function loadLatestSuccessfulImportRuns(pool: DbPool): Promise<LatestImportRun[]> {
  const result = (await pool.query(LATEST_SUCCESSFUL_IMPORT_RUNS_SQL)) as {
    rows: LatestImportRunRow[];
  };
  return result.rows.map(mapRow);
}

// Census and land-survey data are annual, so a release over a year old (with slack for a late refresh) is stale.
export const DATA_STALE_DAYS = 400;

export interface DataReleaseInfo {
  readonly id: string;
  readonly createdAt: string;
}

export interface FeatureSourceInfo {
  readonly feature: string;
  readonly source: string;
  readonly vintage: string | null;
  readonly confidence: string | null;
}

const UNDEFINED_TABLE = "42P01";

// A relation that a migration has not created yet reads as empty, so the route works on an older database.
async function queryOrEmpty<Row>(pool: DbPool, sql: string): Promise<Row[]> {
  try {
    return ((await pool.query(sql)) as { rows: Row[] }).rows;
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) return [];
    throw error;
  }
}

export async function loadLatestDataRelease(pool: DbPool): Promise<DataReleaseInfo | null> {
  const rows = await queryOrEmpty<{ id: string; createdAt: Date }>(
    pool,
    `SELECT id, created_at AS "createdAt" FROM public.data_releases ORDER BY created_at DESC LIMIT 1`,
  );
  const row = rows[0];
  return row ? { id: row.id, createdAt: row.createdAt.toISOString() } : null;
}

export function isReleaseStale(release: DataReleaseInfo | null, now: Date = new Date()): boolean {
  if (!release) return true;
  const ageDays = (now.getTime() - new Date(release.createdAt).getTime()) / 86_400_000;
  return ageDays > DATA_STALE_DAYS;
}

export async function loadFeatureSources(pool: DbPool): Promise<FeatureSourceInfo[]> {
  return queryOrEmpty<FeatureSourceInfo>(
    pool,
    "SELECT feature, source, vintage, confidence FROM agent.feature_sources ORDER BY feature, source",
  );
}
