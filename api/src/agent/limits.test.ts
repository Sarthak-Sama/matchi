import { expect, it } from "vitest";

import { settleLimit } from "./limits.js";

const soft = { value: 90_000, firm: false };

it.each([
  ["a plain new amount after a soft one", { value: 160_000 }, "change it to 160k", true],
  ["softening words nobody said", { value: 160_000, softWords: "around" }, "make it 160k", true],
  ["the amount quoted as softening", { value: 160_000, softWords: "to 160k" }, "to 160k", true],
  ["words that do soften it", { value: 95_000, softWords: "Around" }, "around 95k", false],
  ["a softened amount the model didn't point at", { value: 75_000 }, "around 75k each", false],
  ["another amount being soft", { value: 75_000 }, "75k, about 30 min", true],
  ["くらい without being pointed at", { value: 80_000 }, "家賃8万円くらい", false],
  ["くらい", { value: 80_000, softWords: "くらい" }, "家賃8万くらい", false],
  ["the same amount said again", { value: 90_000 }, "two rooms, 90k", false],
  ["the same amount made hard", { value: 90_000, firm: true } as const, "never above 90k", true],
])("settles %s", (_what, input, message, firm) => {
  expect(settleLimit(input, soft, message)).toEqual({ value: input.value, firm });
});
