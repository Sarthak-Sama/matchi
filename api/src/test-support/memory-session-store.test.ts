import type { AreaFeatures, CreateEngine, Engine, ModelParams } from "@tokyo/shared";
import { describe, expect, it, vi } from "vitest";

import { MemorySessionStore } from "./memory-session-store.js";

const areas = [{ locality_id: "a" }] as AreaFeatures[];
const params: ModelParams = { rentElasticity: 0.36, layoutAreaSqm: {} };

describe("MemorySessionStore", () => {
  it("creates sessions with unique ids, the injected engine and a seed", async () => {
    const createEngine = vi.fn((() => ({}) as Engine) as CreateEngine);
    const store = new MemorySessionStore(createEngine, { areas, params }, { makeSeed: () => 42 });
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
    const store = new MemorySessionStore((() => ({}) as Engine) as CreateEngine, { areas, params });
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
    // The expired holder finishing late must not free its successor's lease.
    await store.release(id, expired!);
    expect(await store.acquire(id, 1000)).toBeNull();
    expect(await store.acquire("nope", 1000)).toBeNull();
  });
});
