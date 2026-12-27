import { describe, expect, it } from "vitest";

import { SAMPLE_TODAY } from "../../homes/sample/index.js";
import { createRandom } from "../../homes/sample/random.js";
import { recallOf } from "./recall.js";
import { checkAnswer, type World } from "./request-checks.js";
import { drawSeeker, engineFor, inventoryFor, makeCity } from "./users.js";

const city = makeCity({ houses: 2_500, areas: 150, seed: 11 });

describe.each(["anything, alone", "two friends, a room each"] as const)("%s", (kind) => {
  const seeker = drawSeeker(createRandom(4), city, kind, [0.6, 0.7]);
  const engine = engineFor(city, seeker, 42);
  const inventory = inventoryFor(city, seeker);

  it("looks closely at the home nearly everyone would choose", () => {
    const { found, lossYen, finalists, fitting } = recallOf(engine, inventory);
    expect(finalists).toBeLessThan(fitting);
    expect(found).toBeGreaterThanOrEqual(0.99);
    expect(lossYen).toBeLessThanOrEqual(100);
  });

  // Judged by filters written apart from the ranking, straight from the stored records.
  it("lists every home that fits once, none that does not, and no advert twice", () => {
    const world: World = {
      stored: city.stored,
      stations: [],
      minutes: (house, id) => city.minutes(house, seeker.destinations[Number(id.slice(1)) - 1]!),
      commuteSd: () => 0,
      today: SAMPLE_TODAY,
    };
    const failures = checkAnswer(world, seeker.profile, engine.homes(inventory));
    expect(Object.values(failures).flat()).toEqual([]);
  });
});
