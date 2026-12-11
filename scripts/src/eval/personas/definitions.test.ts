import { describe, expect, it } from "vitest";
import type { ShortlistItem } from "@tokyo/shared";

import { liveliestCard, PERSONAS } from "./definitions.js";
import { card, done, st, state, tr, turn } from "./test-transcripts.js";
import type { Transcript } from "./transcript.js";

describe("persona definitions", () => {
  it("defines the twelve personas with unique ids and at least one check each", () => {
    expect(PERSONAS).toHaveLength(12);
    expect(new Set(PERSONAS.map((p) => p.id)).size).toBe(12);
    for (const p of PERSONAS) {
      expect(p.messages.length).toBeGreaterThan(0);
      expect(p.checks.length).toBeGreaterThan(0);
    }
  });

  it("liveliestCard picks the lowest calm plus exposure term", () => {
    const mk = (id: string, calm: number, exposure: number) =>
      card(id, {
        breakdown: {
          features: { residential_calm: calm, road_rail_exposure: exposure },
        } as unknown as ShortlistItem["breakdown"],
      });
    expect(liveliestCard([mk("quiet", 3000, -500), mk("loud", 200, -4000)])?.localityId).toBe(
      "loud",
    );
    expect(liveliestCard([])).toBeNull();
  });

  it("message functions use the prior transcript", () => {
    const persona = PERSONAS.find((p) => p.id === "like_shimokitazawa")!;
    const fn = persona.messages[1] as (t: Transcript) => string;
    const prior = tr([turn([st(state({ shortlist: [card("Oyamadai")] })), done])]);
    expect(fn(prior)).toContain("Oyamadai");
    expect(fn(tr([]))).toBe("The first one looks good.");
  });
});
