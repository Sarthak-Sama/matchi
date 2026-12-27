// The signatures are checked here with node:crypto and a base rebuilt from RFC 9421, so nothing that
// made them also judges them.
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { keyDirectory } from "./identity.js";
import { openPage, type Db } from "./open-page.js";

const { privateKey } = generateKeyPairSync("ed25519");
const KEY = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const SITE = "https://matchi.example";
const NOW = new Date("2026-03-01T00:00:00Z");

const SOURCE = {
  source_id: "stand-in",
  url: "https://homes.example/",
  door: "stored",
  permission: "no_ban_found",
  enabled: true,
  paused_until: null,
  min_gap_ms: 3000,
  max_pages_a_day: 10,
};

const db: Db = {
  async query(text) {
    if (text.startsWith("SELECT source_id, url")) return { rows: [SOURCE] };
    if (text.includes("RETURNING (extract")) return { rows: [{ wait_ms: 0 }] };
    if (text.includes("bool_or")) return { rows: [{ pages: 0, opened: false }] };
    if (text.startsWith("INSERT INTO public.source_pages")) return { rows: [{ url: "" }] };
    if (text.includes("count(*)")) return { rows: [{ pages: 1 }] };
    return { rows: [] };
  },
};

async function sent(): Promise<{ url: URL; headers: Headers }[]> {
  const requests: { url: URL; headers: Headers }[] = [];
  const fetch = async (url: URL, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers) });
    return new Response("<title>Rooms</title>", { headers: { "content-type": "text/html" } });
  };
  const page = await openPage(db, "stand-in", "https://homes.example/rooms?ward=1", {
    fetch: fetch as typeof globalThis.fetch,
    now: () => NOW,
    robots: new Map(),
  });
  expect(page.ok).toBe(true);
  return requests;
}

async function directory() {
  const served = (await keyDirectory(NOW))!;
  const { keys } = JSON.parse(served.body) as { keys: { kty: string; crv: string; x: string }[] };
  return { ...served, keys };
}

// RFC 8037: the SHA-256 of the required members, in order.
const thumbprint = ({ crv, kty, x }: { crv: string; kty: string; x: string }) =>
  createHash("sha256").update(JSON.stringify({ crv, kty, x })).digest("base64url");

function parsed(headers: { input: string; signature: string }) {
  const params = headers.input.replace(/^sig1=/, "");
  const number = (name: string) => Number(new RegExp(`;${name}=(\\d+)`).exec(params)![1]);
  const text = (name: string) => new RegExp(`;${name}="([^"]+)"`).exec(params)![1]!;
  return {
    params,
    covered: /^\(([^)]*)\)/.exec(params)![1],
    created: number("created"),
    expires: number("expires"),
    keyid: text("keyid"),
    tag: text("tag"),
    signature: Buffer.from(/^sig1=:(.+):$/.exec(headers.signature)![1]!, "base64"),
  };
}

const holds = (jwk: object, lines: string[], signature: Buffer): boolean =>
  verify(
    null,
    Buffer.from(lines.join("\n")),
    createPublicKey({ key: jwk as never, format: "jwk" }),
    signature,
  );

function signing(): void {
  vi.stubEnv("BOT_SIGNING_KEY", KEY);
  vi.stubEnv("BOT_SITE_URL", SITE);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the reader's signature", () => {
  it("leaves requests as they were, and serves no key, until a key is set", async () => {
    vi.stubEnv("BOT_SIGNING_KEY", "");
    vi.stubEnv("BOT_SITE_URL", SITE);
    const requests = await sent();
    expect(requests).toHaveLength(2);
    for (const { headers } of requests) {
      expect([...headers.keys()].sort()).toEqual(["accept", "accept-language", "user-agent"]);
      expect(headers.get("user-agent")).toBe(
        "MatchiBot/0.1 (+personal testing; no contact address configured)",
      );
    }
    expect(await keyDirectory(NOW)).toBeNull();
  });

  it("signs robots.txt and the page so that the served key verifies them", async () => {
    signing();
    const requests = await sent();
    const { keys } = await directory();
    expect(requests.map(({ url }) => url.pathname)).toEqual(["/robots.txt", "/rooms"]);
    for (const { url, headers } of requests) {
      const got = parsed({
        input: headers.get("signature-input")!,
        signature: headers.get("signature")!,
      });
      expect(got.covered).toBe('"@authority" "signature-agent"');
      expect(got.tag).toBe("web-bot-auth");
      expect(got.keyid).toBe(thumbprint(keys[0]!));
      expect(got.created).toBe(NOW.getTime() / 1000);
      expect(got.expires - got.created).toBe(60);
      expect(headers.get("signature-agent")).toBe(`"${SITE}"`);
      expect(headers.get("user-agent")).toBe(`MatchiBot/0.1 (+${SITE}/bot)`);
      const lines = (host: string) => [
        `"@authority": ${host}`,
        `"signature-agent": "${SITE}"`,
        `"@signature-params": ${got.params}`,
      ];
      expect(holds(keys[0]!, lines(url.host), got.signature)).toBe(true);
      expect(holds(keys[0]!, lines("other.example"), got.signature)).toBe(false);
    }
  });

  it("serves only the public key, signed for its own host", async () => {
    signing();
    const served = await directory();
    expect(served.keys).toEqual([createPublicKey(privateKey).export({ format: "jwk" })]);
    expect(served.body).not.toContain('"d"');
    expect(served.headers["content-type"]).toBe(
      "application/http-message-signatures-directory+json",
    );
    const got = parsed({
      input: served.headers["signature-input"]!,
      signature: served.headers.signature!,
    });
    expect(got.covered).toBe('"@authority";req');
    expect(got.tag).toBe("http-message-signatures-directory");
    expect(got.keyid).toBe(thumbprint(served.keys[0]!));
    expect(got.expires - got.created).toBe(300);
    const lines = [`"@authority";req: matchi.example`, `"@signature-params": ${got.params}`];
    expect(holds(served.keys[0]!, lines, got.signature)).toBe(true);
  });

  it("says what is wrong with a setting without quoting the key", async () => {
    vi.stubEnv("BOT_SIGNING_KEY", "not-a-key-SECRET");
    await expect(keyDirectory(NOW)).rejects.toThrow(/^BOT_SIGNING_KEY is not/);
    await expect(keyDirectory(NOW)).rejects.not.toThrow(/SECRET/);
    vi.stubEnv("BOT_SIGNING_KEY", KEY);
    vi.stubEnv("BOT_SITE_URL", "http://matchi.example");
    await expect(keyDirectory(NOW)).rejects.toThrow(/BOT_SITE_URL/);
  });
});
