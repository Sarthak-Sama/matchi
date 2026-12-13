import {
  isLeadRow,
  numericColumns,
  splitName,
  type Block,
  type NumericColumn,
} from "../lib/markdown";
import { placeLabels, type LabelSpot } from "../lib/labelPlacement";
import { useElementWidth } from "../lib/useElementWidth";

const H = 196;
const PAD = { l: 12, r: 12, t: 22, b: 30 };
const LABEL_SIZE = 12;
const MIN_WIDTH = 240;
const MIN_POINTS = 3;

interface PlotPoint {
  name: string;
  lead: boolean;
  x: number;
  y: number;
}

function plotPoints(
  table: Extract<Block, { kind: "table" }>,
  time: NumericColumn,
  rent: NumericColumn,
): PlotPoint[] {
  return table.rows
    .map((row, r) => ({
      name: splitName(row[0] ?? "")[0],
      lead: isLeadRow(row),
      x: time.values[r],
      y: rent.values[r],
    }))
    .filter((p): p is PlotPoint => p.x !== null && p.y !== null);
}

function paddedSpan(lo: number, hi: number) {
  const pad = Math.max((hi - lo) * 0.12, hi * 0.03, 1);
  return [lo - pad, hi + pad] as const;
}

const formatThousandsOfYen = (v: number) => `¥${Math.round(v / 1000)}k`;

interface PlotGeometry {
  width: number;
  scaleX: (value: number) => number;
  scaleY: (value: number) => number;
  midX: number;
  midY: number;
}

function plotGeometry(width: number, time: NumericColumn, rent: NumericColumn): PlotGeometry {
  const [x0, x1] = paddedSpan(time.min, time.max);
  const [y0, y1] = paddedSpan(rent.min, rent.max);
  const scaleX = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (width - PAD.l - PAD.r);
  const scaleY = (v: number) => H - PAD.b - ((v - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
  return {
    width,
    scaleX,
    scaleY,
    midX: scaleX((time.min + time.max) / 2),
    midY: scaleY((rent.min + rent.max) / 2),
  };
}

function PlotAxes({
  geometry: { width, midX, midY },
  time,
  rent,
  timeLabel,
  rentLabel,
}: {
  geometry: PlotGeometry;
  time: NumericColumn;
  rent: NumericColumn;
  timeLabel: string;
  rentLabel: string;
}) {
  return (
    <>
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
        x2={width - PAD.r}
        y1={midY}
        y2={midY}
        stroke="var(--color-line-strong)"
        strokeDasharray="2 3"
      />
      <line x1={PAD.l} x2={width - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--color-ink)" />
      <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink)" />

      <g fontSize="10" fill="var(--color-ink-muted)" className="tnum">
        <text x={PAD.l} y={10} dominantBaseline="middle">
          ↑ {rentLabel} · {formatThousandsOfYen(rent.min)}–{formatThousandsOfYen(rent.max)}
        </text>
        <text x={PAD.l} y={H - 12}>
          {Math.round(time.min)} min
        </text>
        <text x={width / 2} y={H - 12} textAnchor="middle">
          {timeLabel} →
        </text>
        <text x={width - PAD.r} y={H - 12} textAnchor="end">
          {Math.round(time.max)} min
        </text>
      </g>
    </>
  );
}

function PlotMarker({
  point,
  cx,
  cy,
  label,
}: {
  point: PlotPoint;
  cx: number;
  cy: number;
  label: LabelSpot | null | undefined;
}) {
  return (
    <g>
      <title>{`${point.name}: ${point.y.toLocaleString("en")} yen, ${point.x} min`}</title>
      {point.lead && <circle cx={cx} cy={cy} r="7.5" fill="none" stroke="var(--color-vermilion)" />}
      <circle
        cx={cx}
        cy={cy}
        r="3.5"
        fill={point.lead ? "var(--color-vermilion)" : "var(--color-moss)"}
        stroke="var(--color-paper-soft)"
        strokeWidth="1.5"
      />
      {label && (
        <text
          x={label.x}
          y={label.y}
          fontSize={LABEL_SIZE}
          textAnchor={label.anchor}
          fill={point.lead ? "var(--color-vermilion-deep)" : "var(--color-ink)"}
          style={{ fontFamily: "var(--font-serif)" }}
          paintOrder="stroke"
          stroke="var(--color-paper-soft)"
          strokeWidth="3"
          strokeLinejoin="round"
        >
          {point.name}
        </text>
      )}
    </g>
  );
}

function PlotSvg({
  geometry,
  points,
  time,
  rent,
  timeLabel,
  rentLabel,
}: {
  geometry: PlotGeometry;
  points: PlotPoint[];
  time: NumericColumn;
  rent: NumericColumn;
  timeLabel: string;
  rentLabel: string;
}) {
  const { width, scaleX, scaleY } = geometry;
  const leadFirst = [...points].sort((a, b) => Number(b.lead) - Number(a.lead));
  const labelBounds = { x0: PAD.l + 2, y0: PAD.t - 4, x1: width - 2, y1: H - PAD.b - 2 };
  const placed = placeLabels(
    leadFirst.map((p) => ({ cx: scaleX(p.x), cy: scaleY(p.y), name: p.name })),
    labelBounds,
    LABEL_SIZE,
  );
  const description = points.map((p) => `${p.name} ${p.y} yen, ${p.x} min`).join("; ");

  return (
    <svg
      width={width}
      height={H}
      viewBox={`0 0 ${width} ${H}`}
      className="block"
      role="img"
      aria-label={`${rentLabel} against ${timeLabel}: ${description}`}
    >
      <PlotAxes
        geometry={geometry}
        time={time}
        rent={rent}
        timeLabel={timeLabel}
        rentLabel={rentLabel}
      />
      {leadFirst.map((point, i) => (
        <PlotMarker
          key={point.name}
          point={point}
          cx={scaleX(point.x)}
          cy={scaleY(point.y)}
          label={placed[i]}
        />
      ))}
    </svg>
  );
}

export function TradeoffPlot({ table }: { table: Extract<Block, { kind: "table" }> }) {
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  const numeric = numericColumns(table);
  const rent = numeric.find((c) => c.unit === "yen");
  const time = numeric.find((c) => c.unit === "minutes");
  if (!rent || !time) return null;

  const points = plotPoints(table, time, rent);
  if (points.length < MIN_POINTS) return null;

  return (
    <figure className="mt-1">
      <figcaption className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="label-utility text-xs text-ink-muted">The trade-off</span>
        <span className="flex items-center gap-1.5 text-xs text-ink-muted">
          <span aria-hidden className="inline-block h-2.5 w-2.5 bg-sage" />
          cheaper and closer
        </span>
      </figcaption>
      <div ref={ref} className="w-full">
        {measured > 0 && (
          <PlotSvg
            geometry={plotGeometry(Math.max(measured, MIN_WIDTH), time, rent)}
            points={points}
            time={time}
            rent={rent}
            timeLabel={table.header[time.index] ?? "Time"}
            rentLabel={table.header[rent.index] ?? "Rent"}
          />
        )}
        {measured === 0 && <div style={{ height: H }} />}
      </div>
    </figure>
  );
}
