import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { backfillStationNames } from "./backfill-station-names.js";

function stubPool(stationNames: readonly string[]): {
  pool: Pool;
  connect: ReturnType<typeof vi.fn>;
} {
  const rows = stationNames.map((name_ja, i) => ({ station_group_id: `s${String(i)}`, name_ja }));
  const connect = vi.fn();
  const pool = { query: vi.fn().mockResolvedValue({ rows }), connect } as unknown as Pool;
  return { pool, connect };
}

describe("backfillStationNames", () => {
  it("throws before opening a transaction when a station has no romanization", async () => {
    const { pool, connect } = stubPool(["新宿", "存在しない駅"]);
    await expect(backfillStationNames(pool)).rejects.toThrow(/no romanization for 1 station name/);
    expect(connect).not.toHaveBeenCalled();
  });
});
