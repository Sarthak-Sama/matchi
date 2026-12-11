import { describe, expect, it } from "vitest";

import { assertMayTarget, promptHash, targetOf } from "./run-info.js";

describe("assertMayTarget", () => {
  const env = { AGENT_PROD_URL: "https://api.example.com" };

  it("refuses production unless --allow-prod is given", () => {
    expect(() => assertMayTarget("https://matchi-web-ten.vercel.app", false, env)).toThrow(
      /--allow-prod/,
    );
    expect(() => assertMayTarget("https://api.example.com/v1", false, env)).toThrow(/--allow-prod/);
    expect(() => assertMayTarget("https://matchi-web-ten.vercel.app", true, env)).not.toThrow();
  });

  it("lets local and unlisted remote hosts through", () => {
    expect(targetOf("http://localhost:3001", env)).toBe("local");
    expect(targetOf("https://staging.example.com", env)).toBe("remote");
    expect(() => assertMayTarget("http://localhost:3001", false, env)).not.toThrow();
    expect(() => assertMayTarget("https://staging.example.com", false, env)).not.toThrow();
  });
});

describe("promptHash", () => {
  it("hashes the API system prompt loaded by path", async () => {
    expect(await promptHash()).toMatch(/^[0-9a-f]{40}$/);
  });
});
