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
