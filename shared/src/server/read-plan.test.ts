// A wrong "has its own door" puts two friends in one room, so the walk from the entrance is tested.
import { describe, expect, it } from "vitest";

import { bedroomsFromPlan, type PlanReading } from "./read-plan.js";

type Kind = PlanReading["spaces"][number]["kind"];

function plan(spaces: [string, Kind, number?][], doors: [string, string][]): PlanReading {
  return {
    spaces: spaces.map(([id, kind, tatami]) => ({ id, label: id, kind, tatami: tatami ?? null })),
    doors: doors.map(([from, to]) => ({ from, to })),
  };
}

const HOME: [string, Kind, number?][] = [
  ["in", "entrance"],
  ["dk", "kitchen", 6],
  ["a", "room", 6],
  ["b", "room", 4.5],
  ["bal", "balcony"],
];
const own = (doors: [string, string][], stated = [6, 4.5]) =>
  bedroomsFromPlan(plan(HOME, doors), stated).map((room) => room.ownDoor);

describe("the walk from the entrance", () => {
  it("gives each room its own door when both open off the kitchen", () => {
    expect(
      own([
        ["in", "dk"],
        ["dk", "a"],
        ["b", "dk"],
      ]),
    ).toEqual([true, true]);
  });

  it("finds the room behind the other, in the order the advert states them", () => {
    const doors: [string, string][] = [
      ["in", "dk"],
      ["dk", "a"],
      ["a", "b"],
    ];
    expect(own(doors)).toEqual([true, false]);
    expect(own(doors, [4.5, 6])).toEqual([false, true]);
  });

  it("does not count a way round over the balcony", () => {
    expect(
      own([
        ["in", "dk"],
        ["dk", "a"],
        ["a", "b"],
        ["a", "bal"],
        ["bal", "b"],
        ["dk", "bal"],
      ]),
    ).toEqual([true, false]);
  });

  it("says nothing about a room no door was seen to reach", () => {
    expect(
      own([
        ["in", "dk"],
        ["dk", "a"],
      ]),
    ).toEqual([true, null]);
  });

  it("says nothing when the plan's rooms are not the advert's", () => {
    const doors: [string, string][] = [
      ["in", "dk"],
      ["dk", "a"],
      ["dk", "b"],
    ];
    expect(own(doors, [6, 6])).toEqual([null, null]);
    expect(own(doors, [6])).toEqual([null]);
  });
});
