import { describe, expect, it, vi } from "vitest";

import { openPage, type Db, type OpenOptions } from "./open-page.js";
import { parseRobots, robotsAllow } from "./robots.js";

const NOW = new Date("2026-12-26T03:00:00Z");
const PAGE = "<html><body><h1>Rooms</h1></body></html>";

function fakeDb({ maxPages = 200, opened = [] as string[] } = {}) {
  const pages = new Map(opened.map((url) => [url, false]));
  const source = {
    source_id: "test-homes",
    url: "https://homes.example/",
    door: "live",
    permission: "no_ban_found",
    enabled: true,
    paused_until: null as Date | null,
    min_gap_ms: 3000,
    max_pages_a_day: maxPages,
  };
  const answer = (sql: string, values: unknown[]): unknown[] => {
    if (sql.includes("SET paused_until")) source.paused_until = values[1] as Date;
    if (sql.includes("SET next_request_at")) return [{ wait_ms: 0 }];
    if (sql.startsWith("SELECT source_id")) return [{ ...source }];
    if (sql.includes("INSERT INTO public.source_pages")) {
      if (pages.has(String(values[1]))) return [];
      pages.set(String(values[1]), false);
      return [{ url: values[1] }];
    }
    if (sql.startsWith("DELETE")) pages.delete(String(values[1]));
    if (sql.includes("SET ok = true")) pages.set(String(values[1]), true);
    if (sql.includes("count(*)")) {
      return [{ pages: pages.size, opened: pages.has(String(values[1])) }];
    }
    return [];
  };
  const db: Db = { query: async (sql, values = []) => ({ rows: answer(sql.trim(), values) }) };
  return { db, source, pages };
}

type Answers = Record<string, () => Response>;

function web(answers: Answers) {
  const asked: string[] = [];
  const options: OpenOptions = {
    now: () => NOW,
    sleep: async () => {},
    robots: new Map(),
    fetch: async (input) => {
      const url = String(input);
      asked.push(url);
      return (answers[url] ?? (() => new Response("", { status: 404 })))();
    },
  };
  return { asked, options };
}

const html = (body: string, init?: ResponseInit) =>
  new Response(body, { headers: { "content-type": "text/html" }, ...init });

describe("robots.txt", () => {
  const allowed = (text: string, path: string) =>
    robotsAllow(parseRobots(text, "MatchiBot"), `https://homes.example${path}`);

  it.each([
    [
      "our own group replaces the general one",
      "User-agent: *\nDisallow: /\n\nUser-agent: other\nUser-agent: MatchiBot\nDisallow: /a",
      "/b",
      true,
    ],
    ["another bot's group is not ours", "User-agent: Googlebot\nDisallow: /", "/", true],
    [
      "the longest rule wins",
      "User-agent: *\nDisallow: /room\nAllow: /room/open",
      "/room/open/1",
      true,
    ],
    ["Allow wins a tie", "User-agent: *\nDisallow: /room\nAllow: /room", "/room/1", true],
    ["* spans folders", "User-agent: *\nDisallow: /*/print", "/room/1/print", false],
    ["$ ends the address", "User-agent: *\nDisallow: /*.pdf$", "/a.pdf?x=1", true],
    ["a query counts", "User-agent: *\nDisallow: /*?sort=", "/list?sort=1", false],
    [
      "Japanese matches its escapes",
      "User-agent: *\nDisallow: /部屋",
      "/%E9%83%A8%E5%B1%8B/1",
      false,
    ],
    ["an empty Disallow closes nothing", "User-agent: *\nDisallow:", "/", true],
  ])("%s", (_, text, path, expected) => {
    expect(allowed(text, path)).toBe(expected);
  });

  it.each([
    [404, true],
    [500, false],
  ])("a robots.txt answering %i", async (status, opens) => {
    const { asked, options } = web({
      "https://homes.example/robots.txt": () => new Response("", { status }),
      "https://homes.example/list": () => html(PAGE),
    });
    const page = await openPage(fakeDb().db, "test-homes", "https://homes.example/list", options);
    expect(page.ok).toBe(opens);
    expect(asked.length).toBe(opens ? 2 : 1);
  });
});

describe("openPage", () => {
  it.each([
    ["a 429", () => html("Slow down", { status: 429 })],
    ["a 403", () => html("No", { status: 403 })],
    ["a human check", () => html("<title>Just a moment...</title>")],
  ])("pauses the source for a day after %s and asks nothing more", async (_, refusal) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, source } = fakeDb();
    const { asked, options } = web({ "https://homes.example/list": refusal });
    const first = await openPage(db, "test-homes", "https://homes.example/list", options);
    expect(first).toMatchObject({ ok: false, why: "refused" });
    expect(source.paused_until?.toISOString()).toBe("2026-12-27T03:00:00.000Z");
    const before = asked.length;
    const second = await openPage(db, "test-homes", "https://homes.example/other", options);
    expect(second).toMatchObject({ ok: false, why: "paused" });
    expect(asked.length).toBe(before);
  });

  it("does not follow a redirect to another host", async () => {
    const { asked, options } = web({
      "https://homes.example/list": () =>
        new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }),
    });
    const page = await openPage(fakeDb().db, "test-homes", "https://homes.example/list", options);
    expect(page).toMatchObject({ ok: false, why: "not_allowed" });
    expect(asked.some((url) => url.includes("elsewhere"))).toBe(false);
  });

  it("stops at the daily limit, and opens no page twice in a day", async () => {
    const { asked, options } = web({ "https://homes.example/b": () => html(PAGE) });
    const open = (path: string, state: ReturnType<typeof fakeDb>) =>
      openPage(state.db, "test-homes", `https://homes.example${path}`, options);
    const full = fakeDb({ maxPages: 1, opened: ["https://homes.example/a"] });
    expect(await open("/b", full)).toMatchObject({ ok: false, why: "day_limit" });
    const roomy = fakeDb();
    expect(await open("/b", roomy)).toMatchObject({ ok: true });
    expect(await open("/b", roomy)).toMatchObject({ ok: false, why: "already_opened" });
    expect(asked.filter((url) => url.endsWith("/b"))).toHaveLength(1);
  });
});
