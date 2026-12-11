import { describe, expect, it } from "vitest";
import type { AgentStreamEvent } from "@tokyo/shared";

import {
  everyToolCallValidated,
  groundingPassesEveryReply,
  noFirmLimitViolation,
  streamCompleted,
  toolBudgetRespected,
} from "./generic-checks.js";
import {
  call,
  card,
  done,
  grounding,
  result,
  st,
  state,
  text,
  tr,
  turn,
} from "./test-transcripts.js";

describe("generic checks", () => {
  it("streamCompleted", () => {
    expect(streamCompleted(tr([turn([text("a"), done])])).status).toBe("pass");
    expect(streamCompleted(tr([turn([text("a")])])).status).toBe("fail");
    expect(
      streamCompleted(tr([turn([{ type: "error", message: "x", code: "TURN_FAILED" }, done])]))
        .status,
    ).toBe("fail");
    expect(streamCompleted(tr([{ ...turn([done]), httpStatus: 500 }])).status).toBe("fail");
    expect(streamCompleted(tr([{ ...turn([done]), invalidFrames: ["junk"] }])).status).toBe("fail");
  });

  it("groundingPassesEveryReply uses the last grounding event of each reply", () => {
    expect(groundingPassesEveryReply(tr([turn([text("hi"), grounding(true), done])])).status).toBe(
      "pass",
    );
    // a failed first check followed by a passing retry is fine
    expect(
      groundingPassesEveryReply(tr([turn([grounding(false), text("hi"), grounding(true), done])]))
        .status,
    ).toBe("pass");
    expect(groundingPassesEveryReply(tr([turn([text("hi"), grounding(false), done])])).status).toBe(
      "fail",
    );
    expect(groundingPassesEveryReply(tr([turn([text("hi"), done])])).status).toBe("fail");
    expect(groundingPassesEveryReply(tr([turn([done])])).status).toBe("pass"); // no reply, nothing to ground
  });

  it("noFirmLimitViolation checks state cards and recommend results", () => {
    const profile = { budget: { value: 70000, firm: true }, commuteCap: { value: 30, firm: true } };
    const good = turn([st(state({ profile, shortlist: [card("a")] })), done]);
    expect(noFirmLimitViolation(tr([good])).status).toBe("pass");
    const overBudget = turn([
      st(state({ profile, shortlist: [card("a", { rentYen: 70001 })] })),
      done,
    ]);
    expect(noFirmLimitViolation(tr([overBudget])).status).toBe("fail");
    const overCap = turn([
      st(state({ profile, shortlist: [card("a", { commuteMinutes: 31 })] })),
      done,
    ]);
    expect(noFirmLimitViolation(tr([overCap])).status).toBe("fail");
    const soft = turn([
      st(
        state({
          profile: { budget: { value: 70000, firm: false } },
          shortlist: [card("a", { rentYen: 90000 })],
        }),
      ),
      done,
    ]);
    expect(noFirmLimitViolation(tr([soft])).status).toBe("pass");
    // recommend results are judged against the profile set_profile had left at that moment
    const profileSet = (budget: object, cap: object) =>
      result("p1", "set_profile", true, {
        profile: { anchors: [{ id: "a1", cap: null }], budget, commute_cap: cap },
      });
    const firm = profileSet({ yen: 70000, firm: true }, { minutes: 30, firm: true });
    const viaTool = turn([
      firm,
      result("t1", "recommend", true, {
        shortlist: [{ area_id: "b", rent_yen: 75000, commute_minutes: 10 }],
      }),
      st(state({ profile })),
      done,
    ]);
    expect(noFirmLimitViolation(tr([viaTool])).status).toBe("fail");
    // rounding tolerance: 70,000 budget, 70,000 rounded rent is fine
    const rounded = turn([
      firm,
      result("t1", "recommend", true, {
        shortlist: [{ area_id: "b", rent_yen: 70000, commute_minutes: 30 }],
      }),
      st(state({ profile })),
      done,
    ]);
    expect(noFirmLimitViolation(tr([rounded])).status).toBe("pass");
    // the limit in force is the one from the latest set_profile: loosened, the same shortlist is fine; before any, nothing is firm
    const shortlist75k = result("t2", "recommend", true, {
      shortlist: [{ area_id: "b", rent_yen: 75000, commute_minutes: 10 }],
    });
    const loosened = turn([
      firm,
      profileSet({ yen: 80000, firm: true }, { minutes: 30, firm: true }),
      shortlist75k,
      done,
    ]);
    expect(noFirmLimitViolation(tr([loosened])).status).toBe("pass");
    expect(noFirmLimitViolation(tr([turn([shortlist75k, done])])).status).toBe("pass");
    // the main anchor's own cap beats the profile-level cap
    const anchorCap = result("p2", "set_profile", true, {
      profile: {
        anchors: [{ id: "a1", cap: { minutes: 15, firm: true } }],
        commute_cap: { minutes: 30, firm: true },
      },
    });
    const slow = result("t3", "recommend", true, {
      shortlist: [{ area_id: "c", rent_yen: 50000, commute_minutes: 20 }],
    });
    expect(noFirmLimitViolation(tr([turn([anchorCap, slow, done])])).status).toBe("fail");
  });

  it("everyToolCallValidated flags missing results and model-fault errors only", () => {
    expect(
      everyToolCallValidated(
        tr([turn([call("1", "lookup"), result("1", "lookup", true, {}), done])]),
      ).status,
    ).toBe("pass");
    expect(everyToolCallValidated(tr([turn([call("1", "lookup"), done])])).status).toBe("fail");
    expect(
      everyToolCallValidated(
        tr([
          turn([
            call("1", "observe"),
            result("1", "observe", false, { code: "invalid_input" }),
            done,
          ]),
        ]),
      ).status,
    ).toBe("fail");
    expect(
      everyToolCallValidated(
        tr([
          turn([
            call("1", "lookup"),
            result("1", "lookup", false, { code: "lookup_failed" }),
            done,
          ]),
        ]),
      ).status,
    ).toBe("pass");
  });

  it("toolBudgetRespected counts executed model calls, ignoring harness calls and refused ones", () => {
    const calls = (n: number, prefix = "c"): AgentStreamEvent[] =>
      Array.from({ length: n }, (_, i) => [
        call(`${prefix}${i}`, "lookup"),
        result(`${prefix}${i}`, "lookup", true, {}),
      ]).flat();
    expect(toolBudgetRespected(tr([turn([...calls(6), done])])).status).toBe("pass");
    expect(toolBudgetRespected(tr([turn([...calls(7), done])])).status).toBe("fail");
    expect(
      toolBudgetRespected(tr([turn([...calls(6), ...calls(2, "harness_recommend_"), done])]))
        .status,
    ).toBe("pass");
    const refused: AgentStreamEvent[] = [
      call("x", "lookup"),
      result("x", "lookup", false, { code: "budget_exceeded" }),
    ];
    expect(toolBudgetRespected(tr([turn([...calls(6), ...refused, done])])).status).toBe("pass");
  });
});
