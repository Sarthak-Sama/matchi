import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HAND_SET_PRIORS } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { fittedPriorsParam } from "./fitted-priors.js";

function priorsFile(contents: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "priors-")), "priors.json");
  writeFileSync(path, contents);
  return path;
}

describe("fitted priors loader", () => {
  it("adds nothing without a path, for a missing or broken file, or a fit below its sample gate", () => {
    expect(fittedPriorsParam(undefined)).toEqual({});
    expect(fittedPriorsParam("/definitely/not/there.json")).toEqual({});
    expect(fittedPriorsParam(priorsFile("{not json"))).toEqual({});
    expect(fittedPriorsParam(priorsFile(JSON.stringify(HAND_SET_PRIORS)))).toEqual({});
  });

  it("loads a fitted file", () => {
    const fitted = { ...HAND_SET_PRIORS, fitted: true, version: "2026-12-05", sessions: 300 };
    expect(fittedPriorsParam(priorsFile(JSON.stringify(fitted))).fittedPriors?.version).toBe(
      "2026-12-05",
    );
  });
});
