import { expect, it } from "vitest";

import { dropClauses } from "./reply-repair.js";

it("cuts only the wrong clause, and never a figure at its decimal point", () => {
  const wrong = [{ raw: "near Ueno", kind: "home_claim" as const }];
  expect(dropClauses("It is 16.4 m², near Ueno. It opens in May.", wrong)).toBe(
    "It is 16.4 m². It opens in May.",
  );
  expect(dropClauses("- 16.4m2のワンルームです。near Ueno", wrong)).toBe("");
  expect(dropClauses("広さは16.4m2です。near Ueno。", wrong)).toBe("広さは16.4m2です。");
});
