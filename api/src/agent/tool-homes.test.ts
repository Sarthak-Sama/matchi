import type { HomeCard, HomeNearMiss, HomesView } from "@tokyo/shared";
import { expect, it } from "vitest";

import { notYetSaid } from "./tool-homes.js";

const miss = {
  kind: "change",
  changes: [{ limit: "budget", fact: null, anchorId: null, from: 80_000, newValue: 84_000 }],
  best: { houseId: "h1", houseIds: ["h1"] },
} as unknown as HomeNearMiss;
const card = { houseId: "h1", name: "Invented Heights", nameJa: null, sizeSqm: 20 } as HomeCard;
const viewWith = (total: number) =>
  ({ nearMisses: [miss], recommendation: { total }, cards: { h1: card } }) as unknown as HomesView;
const reply = (content: string) => [{ role: "assistant" as const, content }];

it("offers a near miss in words once, unless it is all there is to say", () => {
  const view = viewWith(12);
  expect(notYetSaid(view, [])).toEqual([miss]);
  expect(notYetSaid(view, reply("Here are three flats."))).toEqual([miss]);
  expect(notYetSaid(view, reply("Up to ¥84,000 opens 12 more."))).toEqual([]);
  expect(notYetSaid(view, reply("The best is Invented Heights."))).toEqual([]);
  expect(notYetSaid(viewWith(0), reply("Up to ¥84,000 opens 12 more."))).toEqual([miss]);
});
