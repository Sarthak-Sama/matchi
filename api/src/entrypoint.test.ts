import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "vitest";

import handler from "./app.js";

const { buildApp, createPool, reloadGraph } = vi.hoisted(() => ({
  buildApp: vi.fn(),
  createPool: vi.fn(),
  reloadGraph: vi.fn(),
}));

vi.mock("./application.js", () => ({ buildApp }));
vi.mock("./config.js", async () => {
  const { testConfig } = await import("./test-support/fixtures.js");
  return { loadConfig: testConfig };
});
vi.mock("./db.js", () => ({ createPool, createAgentReadPool: () => undefined }));
vi.mock("./domain/transit/loader.js", () => ({ reloadGraph }));

it("shares startup across requests and retries after a database connection timeout", async () => {
  const timeout = new Error("Connection terminated due to connection timeout");
  const failedPool = { end: vi.fn().mockResolvedValue(undefined) };
  const healthyPool = { end: vi.fn() };
  const graphs = {};
  const app = { ready: vi.fn().mockResolvedValue(undefined), server: { emit: vi.fn() } };
  createPool.mockReturnValueOnce(failedPool).mockReturnValue(healthyPool);
  reloadGraph.mockRejectedValueOnce(timeout).mockResolvedValue(graphs);
  buildApp.mockReturnValue(app);

  const request = new IncomingMessage(new Socket());
  const response = new ServerResponse(request);
  const failedRequests = await Promise.allSettled([
    handler(request, response),
    handler(request, response),
  ]);
  expect(failedRequests).toEqual([
    { status: "rejected", reason: timeout },
    { status: "rejected", reason: timeout },
  ]);
  expect(createPool).toHaveBeenCalledTimes(1);

  await handler(request, response);
  await handler(request, response);

  expect(failedPool.end).toHaveBeenCalledOnce();
  expect(healthyPool.end).not.toHaveBeenCalled();
  expect(reloadGraph.mock.calls).toEqual([[failedPool], [healthyPool]]);
  expect(app.ready).toHaveBeenCalledOnce();
  expect(app.server.emit.mock.calls).toEqual([
    ["request", request, response],
    ["request", request, response],
  ]);
});
