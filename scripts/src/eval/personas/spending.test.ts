import { describe, expect, it } from "vitest";

import { notSetUp, spentYen, YEN_PER_MESSAGE } from "./spending.js";
import type { TurnRecordPayload } from "./turn-records.js";
import { done, text, tr, turn } from "./test-transcripts.js";

describe("what a run costs", () => {
  const turns = [turn([text("a"), done]), turn([text("b"), done])];
  const costing = (...yen: (number | null)[]) =>
    yen.map((costYen) => ({ costYen }) as TurnRecordPayload);

  it("counts what the server recorded, and the dearer guess when any of it is missing", () => {
    expect(spentYen(tr(turns, { turnRecords: costing(1.2, 0.8) }))).toBe(2);
    for (const turnRecords of [undefined, costing(1.2), costing(1.2, null)])
      expect(spentYen(tr(turns, { turnRecords }))).toBe(2 * YEN_PER_MESSAGE);
  });

  it("skips a server without a model key, and nothing else", () => {
    const failed = (code: string) => tr([turn([{ type: "error", code, message: "" }, done])]);
    expect(notSetUp(failed("MODEL_NOT_CONFIGURED"))).toMatch(/no model key/);
    expect(notSetUp(failed("MODEL_ERROR"))).toBeNull();
  });
});
