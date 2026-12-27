import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { bytesOf, EMBEDDING_DIMS, EMBEDDING_MODEL } from "../understand/embed.js";
import { embedUpload } from "./embed-upload.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const { seen } = vi.hoisted(() => ({ seen: { type: "lounge" } }));
vi.mock("../understand/embed.js", async (original) => {
  const real = await original<typeof import("../understand/embed.js")>();
  const embedding = Float32Array.from({ length: real.EMBEDDING_DIMS }, (_, i) => Number(i === 0));
  return { ...real, readPhoto: () => Promise.resolve({ width: 512, embedding }) };
});
vi.mock("../understand/photo-filter.js", async (original) => ({
  ...(await original<object>()),
  photoTypeOf: () => Promise.resolve({ type: seen.type, confidence: 1 }),
}));

describe.skipIf(!isLocal)("a picture somebody added", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const account = randomUUID();
  const sessionId = randomUUID();
  const space = `test-${account.slice(0, 8)}`;
  let activeBefore: string[] = [];

  const upload = async (): Promise<string> => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.taste_uploads (account_id, image, mime)
       VALUES ($1, 'picture', 'image/jpeg') RETURNING upload_id AS id`,
      [account],
    );
    return rows[0]!.id;
  };
  const conversation = async () => {
    const { rows } = await pool.query<{ evidence: { id: string }[]; version: number }>(
      `SELECT state->'evidence' AS evidence, version FROM public.agent_sessions WHERE id = $1`,
      [sessionId],
    );
    return rows[0]!;
  };

  beforeAll(async () => {
    const { rows } = await pool.query<{ id: string }>(
      "UPDATE public.taste_spaces SET active = false WHERE active RETURNING space_id AS id",
    );
    activeBefore = rows.map(({ id }) => id);
    const first = Float32Array.from({ length: EMBEDDING_DIMS }, (_, i) => Number(i === 0));
    const nothing = new Float32Array(EMBEDDING_DIMS * 11);
    await pool.query(
      `INSERT INTO public.taste_spaces
         (space_id, embedding_model, dims, projection, room_means, house_cov, words, grid, active)
       VALUES ($1, $2, 12, $3, $4, '{}', $5, '{}', true)`,
      [
        space,
        EMBEDDING_MODEL,
        Buffer.concat([bytesOf(first), bytesOf(nothing)]),
        JSON.stringify({ any: Array(EMBEDDING_DIMS).fill(0) }),
        JSON.stringify({ modern: [...first] }),
      ],
    );
    await pool.query("INSERT INTO auth.users (id, name, email) VALUES ($1, 'Test', $2)", [
      account,
      `${account}@example.com`,
    ]);
    await pool.query(
      `INSERT INTO public.agent_sessions (id, account_id, state, anchor_times, turns, schema_version)
       VALUES ($1, $2, '{"profile":{},"evidence":[],"seed":1}', '{}', '[]', 1)`,
      [sessionId, account],
    );
  });
  afterAll(async () => {
    await pool.query("DELETE FROM auth.users WHERE id = $1", [account]);
    await pool.query("DELETE FROM public.taste_spaces WHERE space_id = $1", [space]);
    await pool.query("UPDATE public.taste_spaces SET active = true WHERE space_id = ANY($1)", [
      activeBefore,
    ]);
    await pool.end();
  });

  it("tells the conversation that asked once, never during a turn, and nothing without a room", async () => {
    const uploadId = await upload();
    const asked = { uploadId, sessionId };
    const lease = (until: string) =>
      pool.query(
        `UPDATE public.agent_sessions SET lease_until = now() + $2::interval WHERE id = $1`,
        [sessionId, until],
      );
    await lease("1 minute");
    await expect(embedUpload(pool, asked, 1)).rejects.toThrow("busy");
    expect((await conversation()).evidence).toEqual([]);
    await lease("-1 minute");

    await Promise.all([embedUpload(pool, asked), embedUpload(pool, asked)]);
    await embedUpload(pool, asked);
    const { evidence, version } = await conversation();
    expect(evidence).toMatchObject([
      { id: `upload:${uploadId}`, type: "pick_style", space, chosen: [{ words: [1] }] },
    ]);

    seen.type = "outside";
    const garden = await upload();
    await embedUpload(pool, { uploadId: garden, sessionId });
    expect(await conversation()).toEqual({ evidence, version });
    const { rows } = await pool.query(
      `SELECT state, octet_length(image) AS size FROM public.taste_uploads
       WHERE account_id = $1 ORDER BY state`,
      [account],
    );
    expect(rows).toEqual([
      { state: "failed", size: 0 },
      { state: "ready", size: 7 },
    ]);
  });
});
