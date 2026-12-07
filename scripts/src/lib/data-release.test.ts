import { describe, expect, it } from "vitest";

import { dataReleaseId } from "./data-release.js";

describe("dataReleaseId", () => {
  const now = new Date("2026-12-05T10:00:00Z");

  it("is dated, and does not depend on the order of the runs", () => {
    const a = dataReleaseId(["2", "10"], "abc", now);
    expect(a).toMatch(/^20261205-[0-9a-f]{8}$/);
    expect(dataReleaseId(["10", "2"], "abc", now)).toBe(a);
  });

  it("changes when a run or the catalog changes", () => {
    const base = dataReleaseId(["1"], "abc", now);
    expect(dataReleaseId(["2"], "abc", now)).not.toBe(base);
    expect(dataReleaseId(["1"], "abd", now)).not.toBe(base);
  });
});
