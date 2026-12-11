import { describe, expect, it, vi } from "vitest";

import {
  MAX_RATE_LIMIT_RETRIES,
  MAX_RATE_LIMIT_WAIT_MS,
  parseSse,
  postTurn,
  rateLimitWaitMs,
} from "./runner.js";

describe("runner pieces", () => {
  it("parseSse parses valid frames and reports invalid ones", () => {
    const body =
      'event: text\ndata: {"type":"text","delta":"hi"}\n\n' +
      'event: done\ndata: {"type":"done"}\n\n' +
      'event: bogus\ndata: {"type":"nope"}\n\n' +
      "event: text\ndata: not json\n\n";
    const { events, invalid } = parseSse(body);
    expect(events.map((e) => e.type)).toEqual(["text", "done"]);
    expect(invalid).toHaveLength(2);
  });

  it("rateLimitWaitMs honours Retry-After seconds, else backs off, and is bounded", () => {
    expect(rateLimitWaitMs("7", 0)).toBe(7000);
    expect(rateLimitWaitMs(null, 0)).toBe(15_000);
    expect(rateLimitWaitMs(null, 1)).toBe(30_000);
    expect(rateLimitWaitMs("Wed, 21 Oct 2026 07:28:00 GMT", 0)).toBe(15_000);
    expect(rateLimitWaitMs("3600", 0)).toBe(MAX_RATE_LIMIT_WAIT_MS);
    expect(rateLimitWaitMs(null, 99)).toBe(MAX_RATE_LIMIT_WAIT_MS);
  });

  it("postTurn waits out a 429 and retries, and gives up after the bounded retries", async () => {
    const limited = () =>
      new Response('{"error":{"code":"RATE_LIMITED"}}', {
        status: 429,
        headers: { "retry-after": "2" },
      });
    const sleep = vi.fn(async () => {});
    const recovers = vi
      .fn()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const first = await postTurn(recovers as unknown as typeof fetch, "http://x/turn", "{}", sleep);
    expect(first.res.status).toBe(200);
    expect(recovers).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(2000);

    sleep.mockClear();
    const stuck = vi.fn(async () => limited());
    const last = await postTurn(stuck as unknown as typeof fetch, "http://x/turn", "{}", sleep);
    expect(last.res.status).toBe(429);
    expect(stuck).toHaveBeenCalledTimes(MAX_RATE_LIMIT_RETRIES + 1);
    expect(sleep).toHaveBeenCalledTimes(MAX_RATE_LIMIT_RETRIES);

    // the daily limit will not clear in a minute, and other errors are not retried
    sleep.mockClear();
    const daily = vi.fn(
      async () => new Response('{"error":{"code":"DAILY_LIMIT"}}', { status: 429 }),
    );
    expect(
      (await postTurn(daily as unknown as typeof fetch, "http://x/turn", "{}", sleep)).res.status,
    ).toBe(429);
    expect(daily).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
