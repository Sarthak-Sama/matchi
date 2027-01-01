// Ranking divides every taste by this covariance. Were it out of step with the stored scores,
// nothing would fail: homes would only be ranked wrongly.
import { createRng } from "@tokyo/shared";
import { expect, it } from "vitest";

import { EMBEDDING_DIMS } from "./embed.js";
import {
  buildStyleSpace,
  homeVector,
  styleOf,
  withTaughtWord,
  wordScoresOf,
  type SeenHome,
} from "./style-space.js";

const rng = createRng(1);
const vector = () => Float32Array.from({ length: EMBEDDING_DIMS }, () => rng.normal() / 28);
const homes: SeenHome[] = Array.from({ length: 30 }, (_, i) => ({
  shareHouse: i % 3 === 0,
  photos: ["room", "kitchen"].map((type) => ({ type, embedding: vector() })),
}));

it("keeps the covariance in step with the scores when a word is taught and taken out", () => {
  const plain = buildStyleSpace(homes, new Map([["modern", vector()]]), new Map());
  const direction = Array.from({ length: 12 }, () => rng.normal());
  const taught = withTaughtWord(plain, "character", direction);

  const rows = homes.map((home) => {
    const seen = homeVector(taught, home)!;
    return [...styleOf(taught, seen), ...wordScoresOf(taught, seen)];
  });
  const side = 12 + taught.words.length;
  const mean = (at: (row: number[]) => number) =>
    rows.reduce((sum, row) => sum + at(row), 0) / rows.length;
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      const actual =
        mean((row) => row[r]! * row[c]!) - mean((row) => row[r]!) * mean((row) => row[c]!);
      expect(taught.covariance[r * side + c]).toBeCloseTo(actual, 5);
    }
  }
  expect(taught.words).toEqual(["modern", "character"]);
  expect(withTaughtWord(taught, "character", null)).toEqual(plain);
});
