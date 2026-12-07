import type { PoolClient } from "pg";

interface WardForeignKeyRef {
  readonly table: string;
  readonly column: string;
  readonly nullable: boolean;
}

async function findWardForeignKeyRefs(client: PoolClient): Promise<WardForeignKeyRef[]> {
  const { rows } = await client.query<{
    table_name: string;
    column_name: string;
    nullable: boolean;
  }>(`
    SELECT
      c.conrelid::regclass::text AS table_name,
      a.attname AS column_name,
      NOT a.attnotnull AS nullable
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) AS ck(attnum) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ck.attnum
    WHERE c.contype = 'f' AND c.confrelid = 'wards'::regclass
  `);
  return rows.map((r) => ({ table: r.table_name, column: r.column_name, nullable: r.nullable }));
}

async function nullWardReferences(
  client: PoolClient,
  staleWardCodes: readonly string[],
): Promise<void> {
  const refs = await findWardForeignKeyRefs(client);
  for (const ref of refs.filter((r) => r.nullable)) {
    await client.query(
      `UPDATE ${ref.table} SET ${ref.column} = NULL WHERE ${ref.column} = ANY($1::text[])`,
      [staleWardCodes],
    );
  }
}

async function assertNoBlockingWardReferences(
  client: PoolClient,
  staleWardCodes: readonly string[],
): Promise<void> {
  const refs = await findWardForeignKeyRefs(client);
  const blockers: string[] = [];

  for (const ref of refs.filter((r) => !r.nullable)) {
    const { rows } = await client.query<{ ward_code: string; count: string }>(
      `SELECT ${ref.column} AS ward_code, count(*)::text AS count
       FROM ${ref.table}
       WHERE ${ref.column} = ANY($1::text[])
       GROUP BY ${ref.column}
       ORDER BY ${ref.column}`,
      [staleWardCodes],
    );
    for (const row of rows) {
      blockers.push(`ward ${row.ward_code} still has ${row.count} ${ref.table} row(s)`);
    }
  }

  if (blockers.length > 0) {
    throw new Error(
      `import:mlit — cannot remove ward(s) no longer present in this run's wards file: ` +
        `${blockers.join("; ")}. Re-run the relevant import (e.g. \`pnpm import:rent\`) after ` +
        `this one so those rows move off the ward being removed, or restore the ward(s) to your ` +
        `wards source file.`,
    );
  }
}

export async function removeStaleWards(
  client: PoolClient,
  staleWardCodes: readonly string[],
): Promise<void> {
  await assertNoBlockingWardReferences(client, staleWardCodes);
  await nullWardReferences(client, staleWardCodes);
  await client.query(`DELETE FROM wards WHERE ward_code = ANY($1::text[])`, [staleWardCodes]);
}
