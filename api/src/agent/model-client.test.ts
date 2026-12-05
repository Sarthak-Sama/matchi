import { describe, expect, it } from "vitest";

import { ModelTruncatedError, createOpenAiCompatibleModel } from "./model-client.js";
import type { FetchLike } from "./model-client.js";

const sse = (...chunks: unknown[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      controller.close();
    },
  });
const reply = (text: string, finish: string) =>
  sse({ choices: [{ delta: { content: text }, finish_reason: finish }] });
const clientFor = (fetchImpl: FetchLike) =>
  createOpenAiCompatibleModel({ baseUrl: "http://model.test", apiKey: "k", model: "m", fetchImpl });
const request = { messages: [{ role: "user", content: "hi" } as const] };

describe("model client", () => {
  it("retries once on a 503 and then returns the reply", async () => {
    let calls = 0;
    const model = clientFor(async () => {
      calls += 1;
      return calls === 1
        ? { ok: false, status: 503, body: null, headers: { get: () => "0.01" } }
        : { ok: true, status: 200, body: reply("hello", "stop") };
    });
    await expect(model.complete(request)).resolves.toMatchObject({ text: "hello", finishReason: "stop" });
    expect(calls).toBe(2);
  });

  it("throws ModelTruncatedError on a length finish", async () => {
    const model = clientFor(async () => ({ ok: true, status: 200, body: reply("cut off mid", "length") }));
    await expect(model.complete(request)).rejects.toBeInstanceOf(ModelTruncatedError);
  });

  it("throws ModelHttpError carrying the status when the retry also fails", async () => {
    const model = clientFor(async () => ({ ok: false, status: 502, body: null, headers: { get: () => "0.01" } }));
    await expect(model.complete(request)).rejects.toMatchObject({ name: "ModelHttpError", status: 502 });
  });
});
