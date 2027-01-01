// Japanese layout names. The number counts rooms besides the kitchen; the letters say how large the
// kitchen is: none of its own (R), a kitchen (K), with dining (DK), with a living room (LDK). An S
// is a storage room.
const KITCHENS = ["R", "K", "DK", "LDK"];

export const LAYOUT_NAMES = [
  "1R",
  ...[1, 2, 3, 4].flatMap((rooms) => ["K", "DK", "LDK"].map((kitchen) => `${rooms}${kitchen}`)),
];

interface Layout {
  rooms: number;
  kitchen: number;
}

export function layoutOf(name: string | null): Layout | null {
  const match = /^([1-9])(R|S?L?D?K)$/.exec(name ?? "");
  if (!match) return null;
  return { rooms: Number(match[1]), kitchen: KITCHENS.indexOf(match[2]!.replace("S", "")) };
}

// About the smallest home sold under each name, from the kitchen sizes the advertising rules ask for
// and the smallest ones we have seen. Only for adverts that give a size and no layout.
const LEAST_SQM: Readonly<Record<string, number>> = {
  "1DK": 17,
  "1LDK": 28,
  "2K": 20,
  "2DK": 28,
  "2LDK": 40,
  "3K": 28,
  "3DK": 42,
  "3LDK": 48,
  "4K": 38,
  "4DK": 60,
  "4LDK": 70,
};

// Whether a home this size can't be any of the layouts asked for.
export function isTooSmallFor(sizeSqm: number, wanted: readonly string[]): boolean {
  const least = wanted.map((name) => LEAST_SQM[name.replace("S", "")] ?? 0);
  return least.length > 0 && sizeSqm < Math.min(...least);
}

// Someone who asked for a 1DK is glad of a 1LDK or a 2DK, never of a 1K. Null when the name says
// nothing we can read.
export function meetsLayout(name: string | null, wanted: readonly string[]): boolean | null {
  const offered = layoutOf(name);
  if (!offered) return null;
  return wanted.some((one) => {
    const asked = layoutOf(one);
    return !asked || (offered.rooms >= asked.rooms && offered.kitchen >= asked.kitchen);
  });
}
