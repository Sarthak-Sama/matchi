import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";

import { storePart } from "./import-safety.js";

describe("storePart", () => {
  it("writes each value to the column it is keyed by, whatever the key order", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const client = { query } as unknown as PoolClient;

    await storePart(client, {
      source: "quake",
      columns: ["quake_rank", "fire_rank"],
      rows: [
        { localityId: "a", values: { fire_rank: 2, quake_rank: 5 }, detail: {} },
        { localityId: "b", values: { quake_rank: 4, fire_rank: 1 }, detail: {} },
      ],
    });

    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain(
      "INSERT INTO locality_safety (locality_id, quake_rank, fire_rank, sources)",
    );
    expect(params.slice(0, 3)).toEqual([
      ["a", "b"],
      [5, 4],
      [2, 1],
    ]);
  });
});
