import { ProfileSchema } from "@tokyo/shared";
import type {
  AreaFeatures,
  ComputeAnchorTimes,
  CreateEngine,
  Engine,
  ModelParams,
  SessionState,
} from "@tokyo/shared";
import { describe, expect, it, vi } from "vitest";

import type { DbPool } from "../db.js";
import {
  MAX_STORED_TURNS,
  MemorySessionStore,
  PgSessionStore,
  SESSION_SCHEMA_VERSION,
  SessionConflictError,
  SessionOutdatedError,
} from "./session.js";

const areas = [{ locality_id: "a" }] as AreaFeatures[];
const params: ModelParams = { rentElasticity: 0.36, layoutAreaSqm: {} };
const STATE: SessionState = {
  profile: ProfileSchema.parse({}),
  evidence: [],
  seed: 42,
  questionsAsked: 0,
};
const ID = "6f1c2a4e-1b2c-4d3e-8f90-123456789abc";
const ROW = {
  state: STATE,
  anchor_times: {},
  turns: [],
  version: 0,
  schema_version: SESSION_SCHEMA_VERSION,
  data_release: null,
  tokens_used: "0",
};

function fakeEngine(state: SessionState = STATE): Engine {
  return { snapshot: vi.fn(() => state), restore: vi.fn() } as unknown as Engine;
}

describe("MemorySessionStore", () => {
  it("creates sessions with unique ids, the injected engine and a seed", async () => {
    const createEngine = vi.fn((() => ({}) as Engine) as CreateEngine);
    const store = new MemorySessionStore(
      createEngine,
      { areas, params, release: null },
      { makeSeed: () => 42 },
    );
    const s1 = await store.create();
    const s2 = await store.create();
    expect(s1.id).not.toBe(s2.id);
    expect(s1.seed).toBe(42);
    expect(s1.anchorTimes).toEqual({});
    expect(s1.turns).toEqual([]);
    expect(createEngine).toHaveBeenCalledWith(areas, params, 42);
    expect(await store.get(s1.id)).toBe(s1);
    expect(await store.get("nope")).toBeUndefined();
    await store.save(s1);
    expect(store.saves).toBe(1);
  });

  it("leases a session to one holder at a time until it is released or expires", async () => {
    const store = new MemorySessionStore((() => ({}) as Engine) as CreateEngine, {
      areas,
      params,
      release: null,
    });
    const { id } = await store.create();
    const first = await store.acquire(id, 1000);
    expect(first?.version).toBe(0);
    expect(await store.acquire(id, 1000)).toBeNull();
    await store.release(id, first!);
    const second = await store.acquire(id, 1000);
    expect(second?.version).toBe(0);
    await store.release(id, second!);
    const expired = await store.acquire(id, -1);
    const successor = await store.acquire(id, 1000);
    expect(successor?.version).toBe(0);
    await store.release(id, expired!);
    expect(await store.acquire(id, 1000)).toBeNull();
    expect(await store.acquire("nope", 1000)).toBeNull();
  });
});

describe("PgSessionStore", () => {
  it("create inserts the snapshot and cleans up old rows; a cleanup failure does not fail create", async () => {
    const query = vi.fn(async (text: string) => {
      if (text.includes("DELETE")) throw new Error("cleanup down");
      return { rows: [] };
    });
    const engine = fakeEngine();
    const store = new PgSessionStore(
      { query },
      () => engine,
      { areas, params, release: null },
      { makeSeed: () => 42, makeId: () => ID },
    );
    const session = await store.create();
    expect(session).toMatchObject({ id: ID, seed: 42, anchorTimes: {}, turns: [] });
    expect(query).toHaveBeenCalledTimes(2);
    const [insertSql, insertParams] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(insertSql).toContain("INSERT INTO public.agent_sessions");
    expect(insertParams).toEqual([ID, JSON.stringify(STATE), SESSION_SCHEMA_VERSION, null]);
    expect(query.mock.calls[1]![0]).toContain("DELETE FROM public.agent_sessions");
  });

  it("get returns undefined for a non-UUID id without querying", async () => {
    const query = vi.fn();
    const store = new PgSessionStore({ query } as DbPool, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    expect(await store.get("nope")).toBeUndefined();
    expect(query).not.toHaveBeenCalled();
  });

  it("get rebuilds the engine from the stored seed and restores state and anchor times", async () => {
    const state = { ...STATE, seed: 7 };
    const query = vi.fn(async () => ({
      rows: [
        {
          ...ROW,
          state,
          anchor_times: { work: [10, null] },
          turns: [{ role: "user", content: "hi" }, { bad: 1 }],
        },
      ],
    }));
    const engine = fakeEngine();
    const createEngine = vi.fn(() => engine);
    const store = new PgSessionStore({ query }, createEngine, { areas, params, release: null });
    const session = await store.get(ID);
    expect(createEngine).toHaveBeenCalledWith(areas, params, 7);
    const times = session!.anchorTimes["work"]!;
    expect(Array.from(times)).toEqual([10, Number.NaN]);
    expect(engine.restore).toHaveBeenCalledWith(state, session!.anchorTimes);
    expect(session).toMatchObject({ id: ID, seed: 7, turns: [{ role: "user", content: "hi" }] });
  });

  it("get treats a missing row as no session", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const store = new PgSessionStore({ query }, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    expect(await store.get(ID)).toBeUndefined();
  });

  it("get answers reset schema for a schema version or a state it cannot read", async () => {
    const rows = [
      { ...ROW, schema_version: SESSION_SCHEMA_VERSION + 1 },
      { ...ROW, state: { nonsense: true } },
    ];
    const query = vi.fn(async () => ({ rows: [rows.shift()] }));
    const createEngine = vi.fn(() => fakeEngine());
    const store = new PgSessionStore({ query }, createEngine, { areas, params, release: null });
    const outdated = await store.get(ID).catch((err: unknown) => err);
    expect(outdated).toBeInstanceOf(SessionOutdatedError);
    expect(outdated).toMatchObject({ reset: "schema" });
    await expect(store.get(ID)).rejects.toBeInstanceOf(SessionOutdatedError);
    expect(createEngine).not.toHaveBeenCalled();
  });

  it("a get at the version already held skips the replay and returns copies of what callers edit", async () => {
    const query = vi.fn(async () => ({
      rows: [
        { ...ROW, anchor_times: { work: [10, 20] }, turns: [{ role: "user", content: "hi" }] },
      ],
    }));
    const createEngine = vi.fn(() => fakeEngine());
    const store = new PgSessionStore({ query }, createEngine, { areas, params, release: null });
    const first = await store.get(ID);
    first!.turns.push({ role: "assistant", content: "edited" });
    const second = await store.get(ID);
    expect(createEngine).toHaveBeenCalledTimes(1);
    expect(second!.engine).toBe(first!.engine);
    expect(second!.engine.restore).toHaveBeenCalledTimes(1);
    expect(second!.turns).toEqual([{ role: "user", content: "hi" }]);
    expect(second!.anchorTimes["work"]).not.toBe(first!.anchorTimes["work"]);
  });

  it("replays when the stored version moved, when the engine changed unsaved, and after a conflict", async () => {
    const row = { ...ROW };
    const query = vi.fn(async (text: string) =>
      text.includes("UPDATE") ? { rows: [], rowCount: 0 } : { rows: [row] },
    );
    const engine = fakeEngine();
    const createEngine = vi.fn(() => engine);
    const store = new PgSessionStore({ query }, createEngine, { areas, params, release: null });
    await store.get(ID);
    row.version = 1;
    await store.get(ID);
    expect(createEngine).toHaveBeenCalledTimes(2);

    (engine.snapshot as ReturnType<typeof vi.fn>).mockReturnValue({ ...STATE, questionsAsked: 1 });
    await store.get(ID);
    expect(createEngine).toHaveBeenCalledTimes(3);

    await expect(
      store.save({
        id: ID,
        seed: 42,
        engine,
        anchorTimes: {},
        turns: [],
        tokensUsed: 0,
        version: 0,
      }),
    ).rejects.toBeInstanceOf(SessionConflictError);
    await store.get(ID);
    expect(createEngine).toHaveBeenCalledTimes(4);
  });

  it("recomputes anchor times when the data release or a vector length does not match, and only then", async () => {
    const withAnchor: SessionState = {
      ...STATE,
      profile: ProfileSchema.parse({
        anchors: [
          { id: "work", label: "Office", stationId: "st1", tripsPerWeek: 5, period: "peak" },
        ],
      }),
    };
    const fresh = { work: Float64Array.from([3]) };
    const computeAnchorTimes = vi.fn(async () => ({
      times: fresh,
      refused: [],
    })) as unknown as ComputeAnchorTimes & ReturnType<typeof vi.fn>;
    const row = { ...ROW, state: withAnchor, anchor_times: { work: [9] }, data_release: "r1" };
    const query = vi.fn(async () => ({ rows: [row] }));
    const engine = fakeEngine(withAnchor);
    const store = (release: string) =>
      new PgSessionStore(
        { query },
        () => engine,
        { areas, params, release },
        { computeAnchorTimes },
      );

    await store("r1").get(ID);
    expect(computeAnchorTimes).not.toHaveBeenCalled();

    const session = await store("r2").get(ID);
    expect(computeAnchorTimes).toHaveBeenCalledWith(withAnchor.profile.anchors, areas);
    expect(session!.anchorTimes).toBe(fresh);
    expect(engine.restore).toHaveBeenLastCalledWith(withAnchor, fresh);

    computeAnchorTimes.mockClear();
    row.anchor_times = { work: [9, 9, 9] };
    await store("r1").get(ID);
    expect(computeAnchorTimes).toHaveBeenCalledTimes(1);
  });

  it("save writes the snapshot, anchor times with NaN as null, and the last turns", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 1 }));
    const store = new PgSessionStore({ query }, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    const turns = Array.from({ length: MAX_STORED_TURNS + 4 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: String(i),
    }));
    const session = {
      id: ID,
      seed: 42,
      engine: fakeEngine(),
      anchorTimes: { work: Float64Array.from([5, Number.NaN]) },
      turns,
      tokensUsed: 0,
      version: 3,
    };
    await store.save(session);
    const [sql, values] = query.mock.calls[0] as unknown as [string, string[]];
    expect(sql).toContain("UPDATE public.agent_sessions");
    expect(values[4]).toBe(3);
    expect(session.version).toBe(4);
    expect(values[0]).toBe(ID);
    expect(JSON.parse(values[1]!)).toEqual(STATE);
    expect(JSON.parse(values[2]!)).toEqual({ work: [5, null] });
    const saved = JSON.parse(values[3]!) as { content: string }[];
    expect(saved).toHaveLength(MAX_STORED_TURNS);
    expect(saved[0]!.content).toBe("4");
  });

  it("reads tokens_used into the session and writes it back on save", async () => {
    const query = vi.fn(async (text: string) =>
      text.includes("UPDATE")
        ? { rows: [], rowCount: 1 }
        : { rows: [{ ...ROW, tokens_used: "12345" }] },
    );
    const store = new PgSessionStore({ query }, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    const session = await store.get(ID);
    expect(session!.tokensUsed).toBe(12_345);
    session!.tokensUsed = 20_000;
    await store.save(session!);
    const [sql, values] = query.mock.calls.at(-1) as unknown as [string, unknown[]];
    expect(sql).toContain("tokens_used");
    expect(values.at(-1)).toBe(20_000);
  });

  it("save throws a conflict when the stored version has moved on", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const store = new PgSessionStore({ query }, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    const session = {
      id: ID,
      seed: 42,
      engine: fakeEngine(),
      anchorTimes: {},
      turns: [],
      tokensUsed: 0,
      version: 1,
    };
    await expect(store.save(session)).rejects.toBeInstanceOf(SessionConflictError);
    expect(session.version).toBe(1);
  });

  it("acquire returns the version when the lease is taken and null when it is not", async () => {
    const rows: { version: number; token: string }[][] = [[{ version: 5, token: "t1" }], []];
    const query = vi.fn(async () => ({ rows: rows.shift() }));
    const store = new PgSessionStore({ query }, () => fakeEngine(), {
      areas,
      params,
      release: null,
    });
    expect(await store.acquire(ID, 1000)).toEqual({ version: 5, token: "t1" });
    expect(await store.acquire(ID, 1000)).toBeNull();
    expect(query.mock.calls[0]).toEqual([expect.stringContaining("lease_until"), [ID, 1000]]);
    expect(await store.acquire("nope", 1000)).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
