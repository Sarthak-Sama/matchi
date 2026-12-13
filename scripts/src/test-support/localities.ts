import type { Pool } from "pg";

export async function insertOneLocalityPerWard(pool: Pool): Promise<void> {
  await pool.query(`
    INSERT INTO localities (locality_id, ward_code, name_ja, geom, centroid, source)
    SELECT 'test-locality-' || ward_code, ward_code, 'テスト町', geom, ST_PointOnSurface(geom), 'test'
    FROM wards
  `);
}
