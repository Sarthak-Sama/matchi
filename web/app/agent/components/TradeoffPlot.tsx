import { isLeadRow, numericColumns, splitName, type Block } from "../lib/markdown";
import { placeLabels } from "../lib/labelPlacement";
import { useElementWidth } from "../lib/useElementWidth";

const H = 196;
const PAD = { l: 12, r: 12, t: 22, b: 30 };
const LABEL_SIZE = 12;

export function TradeoffPlot({ table }: { table: Extract<Block, { kind: "table" }> }) {
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  const numeric = numericColumns(table);
  const rent = numeric.find((c) => c.unit === "yen");
  const time = numeric.find((c) => c.unit === "minutes");
  if (!rent || !time) return null;

  const points = table.rows
    .map((row, r) => ({
      name: splitName(row[0] ?? "")[0],
      lead: isLeadRow(row),
      x: time.values[r],
      y: rent.values[r],
    }))
    .filter(
      (p): p is { name: string; lead: boolean; x: number; y: number } =>
        p.x !== null && p.y !== null,
    );
  if (points.length < 3) return null;

  const W = Math.max(measured, 240);
  const span = (lo: number, hi: number) => {
    const pad = Math.max((hi - lo) * 0.12, hi * 0.03, 1);
    return [lo - pad, hi + pad] as const;
  };
  const [x0, x1] = span(time.min, time.max);
  const [y0, y1] = span(rent.min, rent.max);
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (v: number) => H - PAD.b - ((v - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
  const midX = sx((time.min + time.max) / 2);
  const midY = sy((rent.min + rent.max) / 2);
  const timeLabel = table.header[time.index] ?? "Time";
  const rentLabel = table.header[rent.index] ?? "Rent";
  const fmtYen = (v: number) => `¥${Math.round(v / 1000)}k`;

  const leadFirst = [...points].sort((a, b) => Number(b.lead) - Number(a.lead));
  const labelBounds = { x0: PAD.l + 2, y0: PAD.t - 4, x1: W - 2, y1: H - PAD.b - 2 };
  const placed =
    measured > 0
      ? placeLabels(
          leadFirst.map((p) => ({ cx: sx(p.x), cy: sy(p.y), name: p.name })),
          labelBounds,
          LABEL_SIZE,
        )
      : [];

  return (
    <figure className="mt-1">
      <figcaption className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="label-utility text-[10px] text-ink-muted">The trade-off</span>
        <span className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <span aria-hidden className="inline-block h-2.5 w-2.5 bg-sage" />
          cheaper and closer
        </span>
      </figcaption>
      <div ref={ref} className="w-full">
        {measured > 0 && (
          <svg
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            className="block"
            role="img"
            aria-label={`${rentLabel} against ${timeLabel}: ${points.map((p) => `${p.name} ${p.y} yen, ${p.x} min`).join("; ")}`}
          >
            <rect
              x={PAD.l}
              y={midY}
              width={midX - PAD.l}
              height={H - PAD.b - midY}
              fill="var(--color-sage)"
              opacity="0.6"
            />
            <line
              x1={midX}
              x2={midX}
              y1={PAD.t}
              y2={H - PAD.b}
              stroke="var(--color-line-strong)"
              strokeDasharray="2 3"
            />
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={midY}
              y2={midY}
              stroke="var(--color-line-strong)"
              strokeDasharray="2 3"
            />
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={H - PAD.b}
              y2={H - PAD.b}
              stroke="var(--color-ink)"
            />
            <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink)" />

            <g fontSize="10" fill="var(--color-ink-muted)" className="tnum">
              <text x={PAD.l} y={10} dominantBaseline="middle">
                ↑ {rentLabel} · {fmtYen(rent.min)}–{fmtYen(rent.max)}
              </text>
              <text x={PAD.l} y={H - 12}>
                {Math.round(time.min)} min
              </text>
              <text x={W / 2} y={H - 12} textAnchor="middle">
                {timeLabel} →
              </text>
              <text x={W - PAD.r} y={H - 12} textAnchor="end">
                {Math.round(time.max)} min
              </text>
            </g>

            {leadFirst.map((p, i) => {
              const cx = sx(p.x);
              const cy = sy(p.y);
              const label = placed[i];
              return (
                <g key={p.name}>
                  <title>{`${p.name}: ${p.y.toLocaleString("en")} yen, ${p.x} min`}</title>
                  {p.lead && (
                    <circle cx={cx} cy={cy} r="7.5" fill="none" stroke="var(--color-vermilion)" />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r="3.5"
                    fill={p.lead ? "var(--color-vermilion)" : "var(--color-moss)"}
                    stroke="var(--color-paper-soft)"
                    strokeWidth="1.5"
                  />
                  {label && (
                    <text
                      x={label.x}
                      y={label.y}
                      fontSize={LABEL_SIZE}
                      textAnchor={label.anchor}
                      fill={p.lead ? "var(--color-vermilion-deep)" : "var(--color-ink)"}
                      style={{ fontFamily: "var(--font-serif)" }}
                      paintOrder="stroke"
                      stroke="var(--color-paper-soft)"
                      strokeWidth="3"
                      strokeLinejoin="round"
                    >
                      {p.name}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {measured === 0 && <div style={{ height: H }} />}
      </div>
    </figure>
  );
}
