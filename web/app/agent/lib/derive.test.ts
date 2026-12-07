import { describe, expect, it } from "vitest";
import {
  chanceLabel,
  confidenceMeter,
  describeShortlistChange,
  groupEvidence,
  matchLabel,
  rankDeltas,
  tradeoffLine,
  whyLine,
} from "./derive";
import type { LoggedEvidence, ShortlistItem } from "./types";
describe("plain recommendation summaries", () => {
  it("preserves tiny chances", () => {
    expect(chanceLabel(0.000001)).toBe("less than 1%");
  });
  it("rounds a chance to a whole percent like the chat", () => {
    expect(chanceLabel(0.424)).toBe("42%");
    expect(chanceLabel(0.005)).toBe("1%");
    expect(chanceLabel(0)).toBe("0%");
  });
  describe("describeShortlistChange", () => {
    const list = (...ids: string[]) =>
      ids.map((id) => ({ localityId: id, nameEn: id.toUpperCase(), nameJa: id }) as ShortlistItem);
    it("names the new #1", () => {
      expect(describeShortlistChange(list("a", "b", "c"), list("b", "a", "c"))).toBe("New #1: B.");
    });
    it("names areas that entered and left, at most two each", () => {
      expect(describeShortlistChange(list("a", "b", "c"), list("a", "b", "d"))).toBe(
        "Added: D. Dropped: C.",
      );
      expect(describeShortlistChange(list("a", "b", "c", "d"), list("a", "e", "f", "g"))).toBe(
        "Added: E, F and 1 more. Dropped: B, C and 1 more.",
      );
    });
    it("says the places are the same when only the order below #1 moved", () => {
      expect(describeShortlistChange(list("a", "b", "c"), list("a", "c", "b"))).toBe(
        "Same places, new order.",
      );
    });
    it("says nothing when nothing changed or there was no earlier list", () => {
      expect(describeShortlistChange(list("a", "b"), list("a", "b"))).toBe("");
      expect(describeShortlistChange([], list("a"))).toBe("");
    });
  });
  it("never gives the top pick a weak label and reads the rest relative to it", () => {
    const at = (id: string, pBest: number) => ({ localityId: id, pBest }) as ShortlistItem;
    const list = [at("a", 0.03), at("b", 0.02), at("c", 0.0)];
    expect(list.map((s) => matchLabel(s, list))).toEqual([
      "Best fit so far",
      "One of 3 close options",
      "One of 3 close options",
    ]);
    const pair = [at("a", 0.5), at("b", 0.47), at("c", 0.1)];
    expect(pair.map((s) => matchLabel(s, pair))).toEqual([
      "Best fit so far",
      "Close second",
      "Worth a look",
    ]);
    const spread = [at("a", 0.5), at("b", 0.47), at("c", 0.46), at("d", 0.1)];
    expect(spread.map((s) => matchLabel(s, spread))).toEqual([
      "Best fit so far",
      "One of 3 close options",
      "One of 3 close options",
      "Worth a look",
    ]);
  });
  it("formats the trade-off against the top pick", () => {
    const area = (id: string, rentYen: number, commuteMinutes: number | null, calm: number) =>
      ({
        localityId: id,
        rentYen,
        commuteMinutes,
        breakdown: { features: { residential_calm: calm, bars: 0 } },
      }) as unknown as ShortlistItem;
    const top = area("a", 100_000, 20, 0);
    expect(tradeoffLine(area("b", 92_000, 26, 800), top)).toBe("¥8k cheaper, +6 min, quieter");
    expect(tradeoffLine(area("c", 100_000, null, 0), top)).toBe("");
    expect(tradeoffLine(top, top)).toBe("");
  });
  it("uses stopReason and risk for the confidence meter", () => {
    const rec = { riskYen: 5000, shouldStop: true, priorDriven: false };
    expect(confidenceMeter({ ...rec, stopReason: "risk_below_threshold" })).toMatchObject({
      steps: 5,
      caption: "That’s enough to go on.",
    });
    expect(confidenceMeter({ ...rec, stopReason: "nothing_left_to_learn" }).steps).toBe(5);
    expect(confidenceMeter({ ...rec, stopReason: "question_limit" })).toMatchObject({
      steps: 2,
      caption: "I’ve asked enough questions; the top few are still close.",
    });
    expect(
      confidenceMeter({ ...rec, stopReason: "risk_below_threshold", priorDriven: true }).caption,
    ).toBe("Based mostly on typical preferences so far.");
  });
  it("uses monthly uncertainty boundaries while still asking", () => {
    expect(
      [299, 300, 999, 1000, 2999, 3000, 7999, 8000].map(
        (riskYen) =>
          confidenceMeter({ riskYen, shouldStop: false, stopReason: null, priorDriven: false })
            .steps,
      ),
    ).toEqual([5, 4, 4, 3, 3, 2, 2, 1]);
  });
  it("never calls a missing commute the shortest and uses only positive features", () => {
    const item = {
      role: null,
      rentYen: 100,
      commuteMinutes: null,
      breakdown: { features: { green_space: 10, bars: -20 } },
    } as ShortlistItem;
    expect(whyLine(item, [item, { ...item, rentYen: 200 }])).toBe(
      "Strong on green space. Cheapest here.",
    );
    expect(whyLine({ ...item, role: { param: "gamma", direction: "higher" } }, [item])).toContain(
      "staying under your commute cap",
    );
  });
  it("groups repeated quotes by type, without mutating source", () => {
    const items = [
      { id: "a", type: "direction", quote: "quiet" },
      { id: "b", type: "direction", quote: "quiet" },
      { id: "c", type: "magnitude", quote: "quiet" },
    ] as LoggedEvidence[];
    expect(groupEvidence(items).map((g) => [g.item.id, g.count])).toEqual([
      ["a", 2],
      ["c", 1],
    ]);
    expect(items.length).toBe(3);
  });
  it("counts places moved and marks entrants", () => {
    expect(rankDeltas(["a", "b", "c"], ["c", "a", "d"])).toEqual({ c: 2, a: -1, d: "New" });
  });
});
