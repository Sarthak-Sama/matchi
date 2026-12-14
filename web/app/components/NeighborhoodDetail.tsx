"use client";

import { useRef } from "react";

import type { FactorEvidence, NeighborhoodResult } from "@tokyo/shared";
import { RENT_LABEL } from "@tokyo/shared";

import {
  commuteDisplayTerms,
  commuteRangeLabel,
  deriveDescriptor,
  fitScoreLabel,
  formatCoordinates,
  formatSourceDate,
  formatYenFull,
  localitySecondaryLabel,
  pickCompromise,
  rankLabel,
  rentRangeFull,
  resultDisplayName,
  sentenceCase,
  transferCountLabel,
} from "../../lib/format";
import { useModalDialog } from "../../lib/useModalDialog";
import { CloseIcon } from "./icons";
import { GoogleMapsLink } from "./GoogleMapsLink";
import { ScoreRing } from "./ScoreRing";

interface NeighborhoodDetailProps {
  readonly result: NeighborhoodResult;
  readonly destinationLabel: string | null;
  readonly onClose: () => void;
}

export function NeighborhoodDetail({ result, destinationLabel, onClose }: NeighborhoodDetailProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  useModalDialog(panelRef, closeRef, onClose);

  return (
    <div className="fixed inset-0 z-50" role="presentation">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-harbor/60 motion-reduce:transition-none"
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="neighborhood-entry-title"
        className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col border-l border-line-strong bg-paper shadow-[-24px_0_60px_rgba(40,36,31,0.25)]"
      >
        <DetailHeader result={result} closeRef={closeRef} onClose={onClose} />

        <div
          role="region"
          aria-label="Neighborhood entry details"
          tabIndex={0}
          className="flex-1 overflow-y-auto"
        >
          <KeyMetrics result={result} />
          <CommuteSection result={result} destinationLabel={destinationLabel} />
          <RecommendationSection result={result} />
          {result.factors.length > 0 && <EvidenceSection factors={result.factors} />}
          <MethodSection result={result} />
        </div>
      </aside>
    </div>
  );
}

function DetailHeader({
  result,
  closeRef,
  onClose,
}: {
  readonly result: NeighborhoodResult;
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}) {
  const name = resultDisplayName(result);
  const descriptor = deriveDescriptor(result);

  return (
    <div className="border-b border-line px-5 pt-5 pb-5 sm:px-8">
      <div className="flex items-center justify-between gap-3">
        <p className="label-utility text-vermilion-deep">
          <span className="font-mono tracking-normal">{rankLabel(result.rank)}</span>
          <span className="mx-2 text-line-strong" aria-hidden="true">
            /
          </span>
          Neighborhood entry
        </p>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close the neighborhood entry"
          className="flex min-h-11 min-w-11 items-center justify-center border border-line-strong text-ink transition-colors hover:border-ink"
        >
          <CloseIcon />
        </button>
      </div>
      <div className="mt-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2
              id="neighborhood-entry-title"
              className="font-serif text-4xl leading-[1.05] font-medium tracking-editorial break-words"
            >
              {name}
            </h2>
            <GoogleMapsLink lat={result.centroid.lat} lon={result.centroid.lon} name={name} />
          </div>
          <p className="mt-2 text-[14px] text-ink-muted">{localitySecondaryLabel(result)}</p>
          <p className="mt-1.5 font-mono text-[11px] text-ink-muted">
            {formatCoordinates(result.centroid.lat, result.centroid.lon)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1">
          <ScoreRing
            score={result.overallScore}
            size={64}
            label={fitScoreLabel(result.overallScore)}
          />
          <span className="label-utility text-[9px] text-ink-muted">Fit / 100</span>
        </div>
      </div>
      {descriptor && (
        <p className="mt-4 max-w-md font-serif text-[17px] leading-snug text-vermilion-deep italic">
          {sentenceCase(descriptor)}.
        </p>
      )}
    </div>
  );
}

function KeyMetrics({ result }: { readonly result: NeighborhoodResult }) {
  const commute = commuteDisplayTerms(result.commute);
  const isWalk = result.commute.mode === "walk";

  return (
    <section aria-label="Key metrics" className="border-b border-line">
      <dl className="grid grid-cols-2 divide-x divide-y divide-line sm:grid-cols-6 sm:divide-y-0">
        <MetricCell
          label="Commute"
          value={`${commute.total} min`}
          note={`${commuteRangeLabel(result.commute)} min range`}
          span="sm:col-span-2"
        />
        <MetricCell
          label="Modeled rent"
          value={rentRangeFull(result.rent)}
          note={`median ${formatYenFull(result.rent.medianYen)} · ${result.rent.confidence} confidence`}
          span="col-span-2 sm:col-span-3"
        />
        <MetricCell
          label={isWalk ? "On foot" : "Transfers"}
          value={transferCountLabel(result.commute)}
          note={isWalk ? "walkable directly" : `${commute.accessWalk} min walk`}
        />
      </dl>
    </section>
  );
}

function MetricCell({
  label,
  value,
  note,
  span = "",
}: {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly span?: string;
}) {
  return (
    <div className={`px-4 py-4 ${span}`}>
      <dt className="label-utility text-[9px] text-ink-muted">{label}</dt>
      <dd className="mt-1.5 font-serif text-[17px] leading-snug tnum">{value}</dd>
      <dd className="mt-1 text-[11px] text-ink-muted">{note}</dd>
    </div>
  );
}

function CommuteSection({
  result,
  destinationLabel,
}: {
  readonly result: NeighborhoodResult;
  readonly destinationLabel: string | null;
}) {
  return (
    <section aria-labelledby="commute-heading" className="border-b border-line px-5 py-5 sm:px-8">
      <h3 id="commute-heading" className="label-utility text-ink">
        The commute, composed
      </h3>
      {result.commute.mode === "walk" ? (
        <WalkOnlyNote />
      ) : (
        <RailBreakdown result={result} destinationLabel={destinationLabel} />
      )}
      <p className="mt-3 text-[12px] text-ink-muted">
        {result.commute.label} · {result.commute.confidence} confidence · {result.catchmentLabel}
      </p>
    </section>
  );
}

function WalkOnlyNote() {
  return (
    <p className="mt-3 border border-moss/30 bg-sage/50 px-3 py-2.5 text-[13px] leading-relaxed">
      Walk directly — living here, walking beats taking rail for this journey. Treat the time as a
      walk estimate, not a train ride.
    </p>
  );
}

function RailBreakdown({
  result,
  destinationLabel,
}: {
  readonly result: NeighborhoodResult;
  readonly destinationLabel: string | null;
}) {
  const commute = commuteDisplayTerms(result.commute);

  return (
    <>
      <CommuteBar result={result} />

      <ol className="mt-4 space-y-1.5 text-[13px] tnum">
        <CommuteLeg label="Walk to the station" minutes={commute.accessWalk} swatch="bg-stone" />
        <CommuteLeg label="On the rail" minutes={commute.rail} swatch="bg-moss" />
        {commute.wait > 0 && (
          <CommuteLeg label="Expected wait" minutes={commute.wait} swatch="bg-sage-deep" />
        )}
        {commute.destinationWalk > 0 && (
          <CommuteLeg
            label={`Walk to ${destinationLabel ?? "destination"}`}
            minutes={commute.destinationWalk}
            swatch="bg-stone"
          />
        )}
      </ol>
      {result.commute.path.length > 1 && (
        <p className="mt-4 text-[13px] leading-relaxed text-ink-muted">
          <span className="label-utility mr-2 text-[9px]">Route</span>
          {result.commute.path.map((stop, index) => (
            <span key={`${stop.stationGroupId}-${index}`}>
              {index > 0 && <span aria-hidden="true"> → </span>}
              <span lang="ja">{stop.nameJa}</span>
            </span>
          ))}
        </p>
      )}
    </>
  );
}

function CommuteBar({ result }: { readonly result: NeighborhoodResult }) {
  const terms = commuteDisplayTerms(result.commute);
  const segments = [
    { label: "Walk", minutes: terms.accessWalk, className: "bg-stone" },
    { label: "Rail", minutes: terms.rail, className: "bg-moss" },
    { label: "Wait", minutes: terms.wait, className: "bg-sage-deep" },
    { label: "Walk", minutes: terms.destinationWalk, className: "bg-stone" },
  ].filter((segment) => segment.minutes > 0);
  const total = Math.max(
    segments.reduce((sum, segment) => sum + segment.minutes, 0),
    1,
  );

  return (
    <div
      role="img"
      aria-label={`${terms.total} minutes total: ${terms.accessWalk} walking to the station, ${terms.rail} on rail, ${terms.wait} waiting, ${terms.destinationWalk} walking to the destination.`}
      className="mt-3 flex h-4 w-full overflow-hidden border border-line-strong"
    >
      {segments.map((segment, index) => (
        <span
          key={index}
          className={segment.className}
          style={{ width: `${(segment.minutes / total) * 100}%` }}
        />
      ))}
    </div>
  );
}

function CommuteLeg({
  label,
  minutes,
  swatch,
}: {
  readonly label: string;
  readonly minutes: number;
  readonly swatch: string;
}) {
  return (
    <li className="flex items-baseline justify-between gap-4">
      <span className="flex items-baseline gap-2 text-ink-muted">
        <span aria-hidden="true" className={`size-2 shrink-0 translate-y-px ${swatch}`} />
        {label}
      </span>
      <span className="font-medium">{minutes} min</span>
    </li>
  );
}

function RecommendationSection({ result }: { readonly result: NeighborhoodResult }) {
  return (
    <section aria-labelledby="fit-heading" className="border-b border-line px-5 py-5 sm:px-8">
      <h3 id="fit-heading" className="label-utility text-ink">
        The recommendation, in words
      </h3>
      {result.reasonsFor.length > 0 && (
        <ul className="mt-3 space-y-2">
          {result.reasonsFor.map((reason) => (
            <ReasonItem
              key={reason}
              sign="+"
              signClassName="text-moss"
              srLabel="Strength: "
              text={reason}
            />
          ))}
        </ul>
      )}
      <TradeoffsPanel result={result} />
    </section>
  );
}

interface Tradeoffs {
  readonly heading: string;
  readonly srLabel: string;
  readonly reasons: readonly string[];
}

function describeTradeoffs(result: NeighborhoodResult): Tradeoffs | null {
  if (result.reasonsAgainst.length > 0) {
    return { heading: "The trade-offs", srLabel: "Trade-off: ", reasons: result.reasonsAgainst };
  }
  const compromise = pickCompromise(result);
  if (!compromise) return null;
  return {
    heading: "The weakest part",
    srLabel: "Weakest component: ",
    reasons: [compromise.text],
  };
}

function TradeoffsPanel({ result }: { readonly result: NeighborhoodResult }) {
  const tradeoffs = describeTradeoffs(result);
  if (!tradeoffs) return null;

  return (
    <div className="mt-4 border border-brick/30 bg-warning px-4 py-3">
      <p className="label-utility text-[9px] text-brick">{tradeoffs.heading}</p>
      <ul className="mt-2 space-y-2">
        {tradeoffs.reasons.map((reason) => (
          <ReasonItem
            key={reason}
            sign="−"
            signClassName="text-brick"
            srLabel={tradeoffs.srLabel}
            text={reason}
          />
        ))}
      </ul>
    </div>
  );
}

function ReasonItem({
  sign,
  signClassName,
  srLabel,
  text,
}: {
  readonly sign: string;
  readonly signClassName: string;
  readonly srLabel: string;
  readonly text: string;
}) {
  return (
    <li className="flex gap-2.5 text-[14px] leading-relaxed">
      <span aria-hidden="true" className={`font-semibold ${signClassName}`}>
        {sign}
      </span>
      <span>
        <span className="sr-only">{srLabel}</span>
        {text}
      </span>
    </li>
  );
}

function EvidenceSection({ factors }: { readonly factors: readonly FactorEvidence[] }) {
  return (
    <section aria-labelledby="evidence-heading" className="border-b border-line px-5 py-5 sm:px-8">
      <h3 id="evidence-heading" className="label-utility text-ink">
        The evidence
      </h3>
      <ul className="mt-4 space-y-5">
        {factors.map((factor) => (
          <FactorRow key={factor.key} factor={factor} />
        ))}
      </ul>
    </section>
  );
}

const DIRECTION_STYLE: Record<
  FactorEvidence["direction"],
  { barClass: string; directionLabel: string }
> = {
  positive: { barClass: "bg-moss", directionLabel: "Strength" },
  negative: { barClass: "bg-brick", directionLabel: "Weakness" },
  neutral: { barClass: "bg-stone", directionLabel: "Neutral" },
};

function FactorRow({ factor }: { readonly factor: FactorEvidence }) {
  const score = Math.round(factor.componentScore);
  const { barClass, directionLabel } = DIRECTION_STYLE[factor.direction];

  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[14px] font-medium">{factor.label}</p>
        <p className="label-utility text-[9px] text-ink-muted">
          {directionLabel} · <span className="tnum">{score}/100</span>
        </p>
      </div>
      <div aria-hidden="true" className="mt-1.5 h-1 w-full bg-line">
        <div className={`h-full ${barClass}`} style={{ width: `${score}%` }} />
      </div>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">{factor.explanation}</p>
      <p className="mt-1 text-[11px] text-ink-muted">
        {factor.confidence} confidence · data as of {formatSourceDate(factor.sourceDate)}
      </p>
    </li>
  );
}

function MethodSection({ result }: { readonly result: NeighborhoodResult }) {
  const { rent } = result;

  return (
    <section aria-labelledby="method-heading" className="px-5 py-5 sm:px-8">
      <h3 id="method-heading" className="label-utility text-ink">
        Notes on this estimate
      </h3>
      <dl className="mt-3 space-y-2.5 text-[13px] leading-relaxed">
        <div className="flex gap-3">
          <dt className="w-28 shrink-0 text-ink-muted">Rent basis</dt>
          <dd>
            {RENT_LABEL} for a {rent.assumedSizeSqmMin}–{rent.assumedSizeSqmMax} m² {rent.layout} ·
            source {rent.source}, {rent.sourcePeriod} · {rent.confidence} confidence
          </dd>
        </div>
        {result.nearbyStations.length > 0 && (
          <div className="flex gap-3">
            <dt className="w-28 shrink-0 text-ink-muted">Stations</dt>
            <dd>
              {result.nearbyStations.map((station, index) => (
                <span key={station.stationGroupId}>
                  {index > 0 && ", "}
                  <span lang="ja">{station.nameJa}</span> ({station.walkMinutes} min)
                </span>
              ))}
            </dd>
          </div>
        )}
        <div className="flex gap-3">
          <dt className="w-28 shrink-0 text-ink-muted">Catchment</dt>
          <dd>{result.catchmentLabel}</dd>
        </div>
      </dl>
    </section>
  );
}
