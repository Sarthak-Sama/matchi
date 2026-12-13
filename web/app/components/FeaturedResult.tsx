"use client";

import { motion, useReducedMotion } from "motion/react";
import type { NeighborhoodResult } from "@tokyo/shared";

import {
  commuteDisplayTerms,
  commuteRangeLabel,
  deriveDescriptor,
  fitScoreLabel,
  localitySecondaryLabel,
  pickCompromise,
  pickStrength,
  rentRangeCompact,
  resultDisplayName,
  sentenceCase,
  transferCountLabel,
} from "../../lib/format";
import { CompareToggle } from "./CompareToggle";
import { GoogleMapsLink } from "./GoogleMapsLink";
import { ArrowRightIcon } from "./icons";
import { ScoreRing } from "./ScoreRing";

export function FeaturedResult({
  result,
  destinationLabel,
  highlighted,
  compared,
  compareFull,
  onCompare,
  onHighlight,
  onOpen,
}: {
  readonly result: NeighborhoodResult;
  readonly destinationLabel: string | null;
  readonly highlighted: boolean;
  readonly compared: boolean;
  readonly compareFull: boolean;
  readonly onCompare: (result: NeighborhoodResult, compared: boolean) => void;
  readonly onHighlight: (id: string | null) => void;
  readonly onOpen: (result: NeighborhoodResult) => void;
}) {
  const descriptor = deriveDescriptor(result);

  return (
    <article
      onMouseEnter={() => onHighlight(result.localityId)}
      onMouseLeave={() => onHighlight(null)}
      className={`border transition-colors duration-200 motion-reduce:transition-none ${
        highlighted ? "border-vermilion" : "border-line-strong"
      } bg-paper-soft`}
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-2.5 sm:px-7">
        <p className="label-utility whitespace-nowrap text-vermilion-deep">
          <span className="font-mono tracking-normal">01</span>
          <span className="mx-2 text-line-strong" aria-hidden="true">
            /
          </span>
          Best overall fit
        </p>
        <div className="flex items-center gap-4">
          <CompareToggle
            checked={compared}
            disabled={compareFull}
            onChange={(next) => onCompare(result, next)}
            name={resultDisplayName(result)}
            showLabel
          />
        </div>
      </div>

      <div className="px-5 py-5 sm:px-7 sm:py-6">
        <FeaturedTitle result={result} />
        {descriptor && (
          <p className="mt-4 max-w-lg font-serif text-[18px] leading-snug text-vermilion-deep italic">
            {sentenceCase(descriptor)} &mdash; {commuteDisplayTerms(result.commute).total} minutes
            from {destinationLabel ?? "your destination"}.
          </p>
        )}
        <FeaturedMetrics result={result} />
        <FeaturedRationale result={result} />
        <OpenEntryButton onOpen={() => onOpen(result)} />
      </div>
    </article>
  );
}

function FeaturedTitle({ result }: { readonly result: NeighborhoodResult }) {
  const name = resultDisplayName(result);

  return (
    <div className="flex items-start justify-between gap-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h3 className="font-serif text-3xl leading-tight font-medium tracking-editorial text-balance break-words sm:text-4xl">
            {name}
          </h3>
          <GoogleMapsLink lat={result.centroid.lat} lon={result.centroid.lon} name={name} />
        </div>
        <p className="mt-1.5 text-[13px] text-ink-muted">{localitySecondaryLabel(result)}</p>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1">
        <ScoreRing
          score={result.overallScore}
          size={72}
          label={fitScoreLabel(result.overallScore)}
        />
        <span className="label-utility text-[9px] whitespace-nowrap text-ink-muted">Fit / 100</span>
      </div>
    </div>
  );
}

function FeaturedMetrics({ result }: { readonly result: NeighborhoodResult }) {
  const commute = commuteDisplayTerms(result.commute);
  const isWalk = result.commute.mode === "walk";

  return (
    <dl className="mt-5 grid grid-cols-3 divide-x divide-line border-y border-line">
      <div className="py-3 pr-3">
        <dt className="label-utility text-[9px] text-ink-muted">Commute</dt>
        <dd className="mt-1.5 font-serif text-2xl tnum sm:text-[1.7rem]">
          {commute.total}
          <span className="ml-1 font-sans text-[12px] text-ink-muted">min</span>
        </dd>
        <dd className="mt-0.5 text-[11px] text-ink-muted tnum">
          {commuteRangeLabel(result.commute)} min across the area
        </dd>
      </div>
      <div className="px-3 py-3">
        <dt className="label-utility text-[9px] text-ink-muted">Modeled rent</dt>
        <dd className="mt-1.5 font-serif text-2xl tnum sm:text-[1.7rem]">
          {rentRangeCompact(result.rent)}
        </dd>
        <dd className="mt-0.5 text-[11px] text-ink-muted">
          per month · {result.rent.confidence} confidence
        </dd>
      </div>
      <div className="py-3 pl-3">
        <dt className="label-utility text-[9px] text-ink-muted">Transfers</dt>
        <dd className="mt-1.5 font-serif text-2xl tnum sm:text-[1.7rem]">
          {transferCountLabel(result.commute)}
        </dd>
        <dd className="mt-0.5 text-[11px] text-ink-muted">
          {isWalk ? "walkable directly" : `${commute.accessWalk} min walk to the station`}
        </dd>
      </div>
    </dl>
  );
}

function FeaturedRationale({ result }: { readonly result: NeighborhoodResult }) {
  const strength = pickStrength(result);
  const compromise = pickCompromise(result);

  return (
    <div className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
      {strength && (
        <div>
          <p className="label-utility text-[9px] text-moss">Why it fits</p>
          <p className="mt-1.5 text-[14px] leading-relaxed">{strength.text}</p>
        </div>
      )}
      {compromise && (
        <div>
          <p className="label-utility text-[9px] text-brick">
            {compromise.derived ? "The weakest part" : "Consider carefully"}
          </p>
          <p className="mt-1.5 text-[14px] leading-relaxed">{compromise.text}</p>
        </div>
      )}
    </div>
  );
}

function OpenEntryButton({ onOpen }: { readonly onOpen: () => void }) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      whileHover={reducedMotion ? undefined : "hover"}
      whileTap={reducedMotion ? undefined : { scale: 0.985 }}
      className="mt-6 flex min-h-12 w-full items-center justify-between gap-3 bg-moss px-5 py-3.5 text-[13px] font-semibold tracking-[0.08em] text-white uppercase transition-colors hover:bg-moss-deep sm:w-auto sm:min-w-64"
    >
      Read the neighborhood entry
      <motion.span
        className="inline-flex"
        variants={{ hover: { x: 5 } }}
        transition={{ duration: 0.18, ease: [0.22, 0.61, 0.36, 1] }}
      >
        <ArrowRightIcon />
      </motion.span>
    </motion.button>
  );
}
