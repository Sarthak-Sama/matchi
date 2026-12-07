import { describe, expect, it } from "vitest";

import { parseDateFlag, parseFlagValues } from "./cli.js";

describe("parseDateFlag", () => {
  it("returns undefined when the flag is absent", () => {
    expect(parseDateFlag(["--other", "x"], "--source-date")).toBeUndefined();
  });

  it("parses the flag value as a date", () => {
    expect(parseDateFlag(["--source-date", "2026-03-01"], "--source-date")).toEqual(
      new Date("2026-03-01"),
    );
  });

  it("rejects a value that is not a date", () => {
    expect(() => parseDateFlag(["--source-date", "soon"], "--source-date")).toThrow(
      '--source-date "soon" is not a valid date',
    );
  });
});

describe("parseFlagValues", () => {
  it("collects every occurrence of a repeated flag", () => {
    expect(parseFlagValues(["--gtfs", "a.zip", "--x", "--gtfs", "b.zip"], "--gtfs")).toEqual([
      "a.zip",
      "b.zip",
    ]);
  });

  it("rejects a flag without a value", () => {
    expect(() => parseFlagValues(["--gtfs", "--x"], "--gtfs")).toThrow("--gtfs requires a value");
  });
});
