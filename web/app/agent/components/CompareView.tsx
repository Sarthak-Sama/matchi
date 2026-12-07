"use client";
import { areaName } from "../lib/evidence";
import { compareVerdict } from "../lib/explain";
import { aboutYen, yenSigned } from "../lib/format";
import { FEATURE_KEY_LIST, FEATURE_LABELS, type Anchor, type ShortlistItem } from "../lib/types";
import { useVerdicts, type VerdictsState } from "../lib/useVerdicts";
import { SafetyChips } from "./AreaCard";
import { linkBtn } from "./ui";

const FEATURE_ROWS = 4;

/** The features on which the picked areas differ most, as monthly yen per area. */
function topFeatureRows(items: readonly ShortlistItem[]) {
  return FEATURE_KEY_LIST.map((k) => {
    const values = items.map((i) => i.breakdown.features[k]);
    return { key: k, values, spread: Math.max(...values) - Math.min(...values) };
  })
    .filter((r) => Math.round(r.spread) > 0)
    .sort((a, b) => b.spread - a.spread)
    .slice(0, FEATURE_ROWS);
}

function rentCell(item: ShortlistItem): string {
  const [lo, hi] = item.rentRange;
  return `${aboutYen(item.rentYen)} (${Math.round(lo / 1000)}k to ${Math.round(hi / 1000)}k)`;
}

function minutes(m: number | null | undefined): string {
  return m === null || m === undefined ? "—" : `${Math.round(m)} min`;
}

function Row({
  label,
  items,
  cell,
}: {
  label: string;
  items: readonly ShortlistItem[];
  cell: (item: ShortlistItem, index: number) => string;
}) {
  return (
    <>
      <span className="text-ink-muted">{label}</span>
      {items.map((i, n) => (
        <span key={i.localityId}>{cell(i, n)}</span>
      ))}
    </>
  );
}

function Verdicts({
  verdicts,
  items,
}: {
  verdicts: VerdictsState;
  items: readonly ShortlistItem[];
}) {
  if (verdicts.status === "error") {
    return <p className="text-ink-muted">I couldn’t work out a verdict just now.</p>;
  }
  if (verdicts.status === "loading") return null;
  const [first, ...others] = items;
  if (!first) return null;
  return others.map((other) => {
    const comparison = verdicts.byId[other.localityId];
    if (!comparison) return null;
    return (
      <p key={other.localityId}>
        {compareVerdict(areaName(first), areaName(other), comparison.pABeatsB)}
      </p>
    );
  });
}

export function CompareView({
  sessionId,
  anchors,
  items,
  onClear,
}: {
  sessionId: string | null;
  anchors: readonly Anchor[];
  items: readonly ShortlistItem[];
  onClear: () => void;
}) {
  const verdicts = useVerdicts(sessionId, items);
  if (items.length < 2) return null;
  const features = topFeatureRows(items);
  const cols = {
    gridTemplateColumns: `minmax(5.5rem,0.8fr) repeat(${items.length}, minmax(0,1fr))`,
  };
  return (
    <section
      className="border border-line-strong bg-paper-soft p-4"
      aria-label="Side-by-side comparison"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-serif text-xl">Side by side</h3>
        <button className={`${linkBtn} min-h-11`} onClick={onClear}>
          Clear
        </button>
      </div>
      <div className="mt-2 space-y-1 text-sm leading-relaxed" aria-live="polite">
        <Verdicts verdicts={verdicts} items={items} />
      </div>
      <div className="tnum mt-4 grid gap-x-3 gap-y-3 text-xs" style={cols}>
        <span />
        {items.map((i) => (
          <strong key={i.localityId} className="text-[13px] font-medium">
            {areaName(i)}
          </strong>
        ))}
        <span className="text-ink-muted">Rent</span>
        {items.map((i) => (
          <span key={i.localityId}>{rentCell(i)}</span>
        ))}
        {anchors.map((a) => (
          <Row
            key={a.id}
            label={`To ${a.label}`}
            items={items}
            cell={(i) => minutes(i.commuteMinutesByAnchor[a.id])}
          />
        ))}
        {features.length > 0 && (
          <span className="col-span-full -mb-1 text-ink-muted">What differs most, per month</span>
        )}
        {features.map((f) => (
          <Row
            key={f.key}
            label={FEATURE_LABELS[f.key]}
            items={items}
            cell={(_, n) => yenSigned(f.values[n]!)}
          />
        ))}
        <span className="text-ink-muted">Safety</span>
        {items.map((i) => (
          <div key={i.localityId} className="-mt-3">
            <SafetyChips safety={i.safety} />
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-ink-muted">
        Rent is modelled, with the usual range in brackets.
      </p>
    </section>
  );
}
