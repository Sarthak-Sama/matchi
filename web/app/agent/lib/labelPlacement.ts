export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelSpot {
  x: number;
  y: number;
  anchor: "start" | "end";
}

const OFFSETS: [dx: number, dy: number, anchor: "start" | "end"][] = [
  [8, -6, "start"],
  [8, 13, "start"],
  [-8, -6, "end"],
  [-8, 13, "end"],
  [8, 4, "start"],
  [-8, 4, "end"],
  [0, -12, "start"],
  [0, 22, "start"],
];

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Rough rendered width: CJK glyphs are a full em, Latin about 0.56 em. */
function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? size : size * 0.56;
  return w;
}

/** Greedy label placement: try eight spots around each point, skip the label if none is free. */
export function placeLabels(
  points: { cx: number; cy: number; name: string }[],
  bounds: Box,
  labelSize: number,
): (LabelSpot | null)[] {
  const taken: Box[] = points.map((p) => ({
    x0: p.cx - 5,
    y0: p.cy - 5,
    x1: p.cx + 5,
    y1: p.cy + 5,
  }));
  return points.map((p) => {
    const w = textWidth(p.name, labelSize);
    for (const [dx, dy, anchor] of OFFSETS) {
      const x = p.cx + dx - (dx === 0 ? w / 2 : 0);
      const y = p.cy + dy;
      const x0 = anchor === "start" ? x : x - w;
      const box = { x0: x0 - 1, y0: y - labelSize + 1, x1: x0 + w + 1, y1: y + 3 };
      if (box.x0 < bounds.x0 || box.x1 > bounds.x1 || box.y0 < bounds.y0 || box.y1 > bounds.y1)
        continue;
      if (taken.some((t) => overlaps(t, box))) continue;
      taken.push(box);
      return { x, y, anchor };
    }
    return null;
  });
}
