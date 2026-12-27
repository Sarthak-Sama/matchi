import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  begunSessionId,
  forgetEverything,
  markBegun,
  rememberSession,
  writeBrief,
} from "../app/agent/lib/storage";
import { saveBegun } from "./account";
import { credentialsFor } from "./api";

const ID = "00000000-0000-4000-8000-000000000001";

// Like the browser's: keys are its own properties, methods are not.
class FakeStorage {
  getItem(key: string): string | null {
    return (this as unknown as Record<string, string>)[key] ?? null;
  }
  setItem(key: string, value: string): void {
    (this as unknown as Record<string, string>)[key] = value;
  }
  removeItem(key: string): void {
    delete (this as unknown as Record<string, string>)[key];
  }
}

const answer = (status: number, code = "X") =>
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(status === 204 ? null : JSON.stringify({ error: { code, message: code } }), {
        status,
      }),
    ),
  );

beforeEach(() => {
  vi.stubGlobal("localStorage", new FakeStorage());
  vi.stubGlobal("sessionStorage", new FakeStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe("saving the conversation begun before signing in", () => {
  it("keeps the mark until the server has it, so a failure loses nothing", async () => {
    markBegun(ID);
    answer(503);
    expect(await saveBegun()).toBe("failed");
    answer(401, "SIGN_IN_REQUIRED");
    expect(await saveBegun()).toBe("failed");
    expect(begunSessionId()).toBe(ID);

    answer(204);
    expect(await saveBegun()).toBe("saved");
    expect(begunSessionId()).toBeNull();
  });

  it("never takes a conversation that was only opened here", async () => {
    vi.stubGlobal("window", {
      location: { href: "http://localhost/agent" },
      history: { state: null, replaceState: vi.fn() },
    });
    rememberSession(ID);
    answer(204);
    expect(await saveBegun()).toBe("none");
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("leaves nothing of Matchi's in the browser, and nothing of anyone else's gone", () => {
  markBegun(ID);
  writeBrief(ID, { profile: null, evidence: [] });
  localStorage.setItem("matchi-saved-places-v1", "[]");
  localStorage.setItem("other", "1");
  sessionStorage.setItem("matchi-intro", "text");
  forgetEverything();
  expect(Object.keys(localStorage)).toEqual(["other"]);
  expect(Object.keys(sessionStorage)).toEqual([]);
});

it("sends the cookie only with accounts on, and only where something can be private", () => {
  expect(credentialsFor("/v1/me")).toBeUndefined();
  vi.stubGlobal("document", { documentElement: { dataset: { accounts: "on" } } });
  const sent = [
    "/v1/me",
    "/v1/me/export",
    "/v1/billing/checkout",
    "/v1/auth/get-session",
    "/v1/agent/session",
    "/v1/agent/turn",
  ];
  const notSent = [
    "/v1/optimize",
    "/v1/stations?query=me",
    "/v1/agent/areas/x/profile",
    "/v1/menu",
  ];
  expect(sent.map(credentialsFor)).toEqual(sent.map(() => "include"));
  expect(notSent.map(credentialsFor)).toEqual(notSent.map(() => undefined));
});
