import { describe, expect, it } from "vitest";

import { sanitizeReply } from "./reply-guard.js";

describe("sanitizeReply", () => {
  it.each([
    ["Sure. <｜DSML｜ function_calls>x", "Sure."],
    ["Sure. ＜｜DSML｜calls>x", "Sure."],
    ["Sure. <\u200b｜DSML｜ calls>x", "Sure."],
    ["Sure. < ｜ DSML｜calls>x", "Sure."],
    ["Sure. <tool_call>{}</tool_call>", "Sure."],
    ['Sure. <function_calls><invoke name="x">', "Sure."],
    ["Sure. <｜tool▁calls▁begin｜><｜tool▁call▁begin｜>x", "Sure."],
    ["<｜DSML｜ calls>", ""],
  ])("cuts %j", (input, expected) => {
    expect(sanitizeReply(input)).toEqual({ text: expected, flagged: true });
  });

  it("leaves ordinary text alone", () => {
    expect(sanitizeReply("  Ebisu leads, 3 < 5.  ")).toEqual({
      text: "Ebisu leads, 3 < 5.",
      flagged: false,
    });
  });
});
