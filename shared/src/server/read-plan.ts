import { z } from "zod";

import type { Bedroom } from "../contracts/homes.js";
import { visionJson, type ModelImage, type VisionOptions } from "./model-gateway.js";

const SPACE_KINDS = [
  "entrance",
  "hall",
  "kitchen",
  "room",
  "washroom",
  "bath",
  "toilet",
  "closet",
  "balcony",
  "other",
] as const;

const SpaceSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(SPACE_KINDS),
  tatami: z.number().nullable(),
});

const DoorSchema = z.object({ from: z.string(), to: z.string() });

export interface PlanReading {
  spaces: z.infer<typeof SpaceSchema>[];
  doors: z.infer<typeof DoorSchema>[];
}

const NOT_A_DOOR = new Set(["solid wall", "window"]);

// What the model is asked for. Going round each room wall by wall finds far fewer doors that aren't
// there than asking for a list of doors does.
const AnswerSchema = z.object({
  spaces: z.array(SpaceSchema),
  rooms: z.array(
    z.object({
      id: z.string(),
      walls: z.array(
        z.object({
          side: z.enum(["top", "right", "bottom", "left"]),
          beyond: z.string(),
          drawn: z.enum([
            "solid wall",
            "swing door",
            "sliding door",
            "folding door",
            "open gap",
            "window",
          ]),
        }),
      ),
    }),
  ),
  others: z.array(DoorSchema),
});

// A room's doors come from its own walls only.
function readingFrom(answer: z.infer<typeof AnswerSchema>): PlanReading {
  const rooms = new Set(answer.spaces.filter((s) => s.kind === "room").map((s) => s.id));
  const between = answer.others.filter((door) => !rooms.has(door.from) && !rooms.has(door.to));
  const ofRooms = answer.rooms.flatMap((room) =>
    room.walls
      .filter((wall) => !NOT_A_DOOR.has(wall.drawn))
      .map((wall) => ({ from: room.id, to: wall.beyond })),
  );
  return { spaces: answer.spaces, doors: [...between, ...ofRooms] };
}

const PROMPT = `This is the floor plan of a Japanese rental flat. Copy what is drawn into data. Do not judge the flat and do not fill in what a usual flat would have.

spaces: every separate area of the plan, each with its own id (s1, s2, ...), the text printed on it, its kind and its size.
- entrance: 玄関, where you come in from outside.
- hall: 廊下, ホール or a passage, often with no text on it.
- kitchen: K, DK, LDK, キッチン, リビング.
- room: 洋室, 和室, 洋, 和. Each one is its own space, even when two are side by side.
- washroom, bath, toilet: 洗面, 浴室 or UB, トイレ or WC.
- closet: CL, クローゼット, 押入, 収納, 物入, WIC, 納戸, S.
- balcony: バルコニー, ベランダ.
tatami: the size in mats printed on that space (洋6, 6帖, 6J, 6畳 all mean 6). null when no number is printed for it. Never convert square metres.

rooms: for every space of kind room, go round its four walls (top, right, bottom, left of the picture). For each wall list every space on the other side of it, or "outside", and what is drawn on the stretch of wall between the two. A swinging door is a quarter circle in a gap. A sliding door or 襖 is thin overlapping lines inside a gap in the wall. A folding door is a zigzag. A wide gap with no wall is also a way through. A thick unbroken wall is not a door, even when the two spaces touch.

others: every pair of spaces that are not rooms and that you can walk between directly.`;

// Nobody reaches a bedroom through these.
const NOT_A_WAY_THROUGH = new Set(["balcony", "bath", "toilet"]);
// How far a size on the plan may be from the size in the advert and still be the same room.
const SAME_SIZE = 0.25;

function reachable(reading: PlanReading, mayCross: (kind: string) => boolean): Set<string> {
  const kinds = new Map(reading.spaces.map((space) => [space.id, space.kind]));
  const seen = new Set(
    reading.spaces.filter((space) => space.kind === "entrance").map((space) => space.id),
  );
  // A set visits what is added to it while it is being walked.
  for (const id of seen) {
    const kind = kinds.get(id);
    if (!kind || (kind !== "entrance" && !mayCross(kind))) continue;
    for (const { from, to } of reading.doors) {
      if (from === id && kinds.has(to)) seen.add(to);
      if (to === id && kinds.has(from)) seen.add(from);
    }
  }
  return seen;
}

// For each room: true when it is reached from the entrance without crossing another room, false when
// only through one, null when the doors as read do not reach it at all.
export function walkPlan(reading: PlanReading): Map<string, boolean | null> {
  const past = (kind: string): boolean => !NOT_A_WAY_THROUGH.has(kind);
  const direct = reachable(reading, (kind) => kind !== "room" && past(kind));
  const atAll = reachable(reading, past);
  const verdict = (id: string): boolean | null => {
    if (direct.has(id)) return true;
    return atAll.has(id) ? false : null;
  };
  return new Map(
    reading.spaces.filter((space) => space.kind === "room").map(({ id }) => [id, verdict(id)]),
  );
}

const unread = (statedTatami: readonly number[]): Bedroom[] =>
  statedTatami.map((tatami) => ({ tatami, ownDoor: null }));

// The rooms of the plan must be the rooms of the advert, one for one and size for size.
export function bedroomsFromPlan(reading: PlanReading, statedTatami: readonly number[]): Bedroom[] {
  const rooms = reading.spaces
    .filter((space) => space.kind === "room")
    .sort((a, b) => (a.tatami ?? 0) - (b.tatami ?? 0));
  const stated = statedTatami
    .map((tatami, index) => ({ tatami, index }))
    .sort((a, b) => a.tatami - b.tatami);
  const matches =
    rooms.length === stated.length &&
    stated.every(({ tatami }, i) => Math.abs((rooms[i]!.tatami ?? 0) - tatami) <= SAME_SIZE);
  if (!matches) return unread(statedTatami);
  const walk = walkPlan(reading);
  const bedrooms = unread(statedTatami);
  stated.forEach(({ index }, i) => {
    bedrooms[index]!.ownDoor = walk.get(rooms[i]!.id) ?? null;
  });
  return bedrooms;
}

// Bedrooms with ownDoor null when the plan cannot be read or does not match the stated sizes.
export async function readPlan(
  plan: ModelImage,
  statedTatami: readonly number[],
  options: VisionOptions = {},
): Promise<Bedroom[]> {
  if (statedTatami.length === 0) return [];
  const answer = await visionJson("read_plan", [plan], PROMPT, AnswerSchema, options);
  return answer ? bedroomsFromPlan(readingFrom(answer), statedTatami) : unread(statedTatami);
}
