import { describe, expect, it } from "vitest";

import { PERSONAS } from "./definitions.js";
import { noMarkupLeaks } from "./generic-checks.js";
import { expectedScore, personaPasses, runChecks } from "./results.js";
import type { TurnRecordPayload } from "./turn-records.js";
import { done, grounding, st, state, text, tr, turn } from "./test-transcripts.js";

describe("check results", () => {
  it("runChecks combines generic and persona checks; expected-severity failures do not fail a persona", () => {
    const persona = PERSONAS.find((p) => p.id === "impossible_limits")!;
    const relax = [
      {
        limit: "budget",
        step: 0.2,
        newValue: 60000,
        areasGained: 12,
        yenGained: 900,
        binding: true,
      },
    ];
    const t = tr([
      turn([
        text("Nothing fits, but raising the budget would open areas."),
        grounding(true),
        st(state({ shortlist: [], relax })),
        done,
      ]),
    ]);
    const results = runChecks(t, persona);
    expect(results).toHaveLength(6 + persona.checks.length);
    expect(personaPasses(results)).toBe(true);
    // no turn records were read, so the markup check has nothing to judge
    expect(results.find((r) => r.name.includes("markup"))?.status).toBe("n/a");
    const record: TurnRecordPayload = {
      traceId: "t",
      ms: 1,
      modelCalls: [],
      outcome: "ok",
      markupLeaked: false,
      fallbackUsed: false,
      firstGrounding: { pass: false, unmatched: ["9 min"], markup: false },
      finalGrounding: { pass: true, unmatched: [], markup: false },
    };
    expect(noMarkupLeaks({ ...t, probes: { turnRecords: [record] } }).status).toBe("pass");
    expect(
      noMarkupLeaks({ ...t, probes: { turnRecords: [{ ...record, markupLeaked: true }] } }).status,
    ).toBe("fail");
    expect(noMarkupLeaks({ ...t, probes: { turnRecords: [] } }).status).toBe("fail");
    expect(
      expectedScore([
        { name: "x", status: "pass", severity: "expected", detail: "" },
        { name: "y", status: "fail", severity: "expected", detail: "" },
        { name: "z", status: "n/a", severity: "expected", detail: "" },
      ]),
    ).toEqual({ passed: 1, total: 2 });
    expect(personaPasses([{ name: "x", status: "fail", severity: "expected", detail: "" }])).toBe(
      true,
    );
    expect(personaPasses([{ name: "x", status: "fail", severity: "must", detail: "" }])).toBe(
      false,
    );
  });
});
