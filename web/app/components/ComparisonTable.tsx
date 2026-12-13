"use client";

import type { NeighborhoodResult } from "@tokyo/shared";

import {
  commuteDisplayTerms,
  isLifestyleFactor,
  localitySecondaryLabel,
  pickCompromise,
  pickStrength,
  rankLabel,
  rentRangeCompact,
  resultDisplayName,
  transferCountLabel,
} from "../../lib/format";
import { CloseIcon } from "./icons";

const NO_VALUE = "—";

const MATERIAL_SPREAD = {
  score: 3,
  rentRatio: 0.05,
  minutes: 3,
  transfers: 1,
  factor: 8,
} as const;

type Better = "lower" | "higher";

function standoutIndex(
  values: readonly number[],
  better: Better,
  threshold: number,
): number | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max - min < threshold) return null;
  const target = better === "lower" ? min : max;
  const winners = values.reduce<number[]>(
    (found, value, index) => (value === target ? [...found, index] : found),
    [],
  );
  return winners.length === 1 ? (winners[0] ?? null) : null;
}

interface Row {
  readonly id: string;
  readonly label: string;
  readonly values: readonly string[];
  readonly standout: number | null;
  readonly prose?: boolean;
}

function outOf100(score: number): string {
  return `${score} / 100`;
}

function fitRow(results: readonly NeighborhoodResult[]): Row {
  const scores = results.map((result) => result.overallScore);
  return {
    id: "fit",
    label: "Fit score",
    values: scores.map((score) => outOf100(Math.round(score))),
    standout: standoutIndex(scores, "higher", MATERIAL_SPREAD.score),
  };
}

function rentRow(results: readonly NeighborhoodResult[]): Row {
  const medians = results.map((result) => result.rent.medianYen);
  return {
    id: "rent",
    label: "Modeled rent",
    values: results.map((result) => rentRangeCompact(result.rent)),
    standout: standoutIndex(medians, "lower", Math.min(...medians) * MATERIAL_SPREAD.rentRatio),
  };
}

function commuteRow(commutes: readonly ReturnType<typeof commuteDisplayTerms>[]): Row {
  const totals = commutes.map((commute) => commute.total);
  return {
    id: "commute",
    label: "Commute",
    values: totals.map((total) => `${total} min`),
    standout: standoutIndex(totals, "lower", MATERIAL_SPREAD.minutes),
  };
}

function transfersRow(results: readonly NeighborhoodResult[]): Row {
  const noneWalking = results.every((result) => result.commute.mode !== "walk");
  const transferCounts = results.map((result) => result.commute.transferCount);
  return {
    id: "transfers",
    label: "Transfers",
    values: results.map((result) => transferCountLabel(result.commute)),
    standout: noneWalking
      ? standoutIndex(transferCounts, "lower", MATERIAL_SPREAD.transfers)
      : null,
  };
}

function walkRow(commutes: readonly ReturnType<typeof commuteDisplayTerms>[]): Row {
  const walks = commutes.map((commute) => commute.accessWalk);
  return {
    id: "walk",
    label: "Walk to the station",
    values: walks.map((walk) => `${walk} min`),
    standout: standoutIndex(walks, "lower", MATERIAL_SPREAD.minutes),
  };
}

function sharedFactorRows(results: readonly NeighborhoodResult[]): Row[] {
  const sharedKeys = (results[0]?.factors ?? [])
    .map((factor) => factor.key)
    .filter(
      (key) =>
        isLifestyleFactor(key) &&
        results.every((result) => result.factors.some((factor) => factor.key === key)),
    );

  return sharedKeys.map((key) => {
    const factors = results.map((result) => result.factors.find((factor) => factor.key === key)!);
    const scores = factors.map((factor) => Math.round(factor.componentScore));
    return {
      id: `factor:${key}`,
      label: factors[0]?.label ?? key,
      values: scores.map(outOf100),
      standout: standoutIndex(scores, "higher", MATERIAL_SPREAD.factor),
    };
  });
}

function proseRows(results: readonly NeighborhoodResult[]): Row[] {
  return [
    {
      id: "strength",
      label: "Strongest point",
      values: results.map((result) => pickStrength(result)?.short ?? NO_VALUE),
      standout: null,
      prose: true,
    },
    {
      id: "compromise",
      label: "Main compromise",
      values: results.map((result) => pickCompromise(result)?.short ?? NO_VALUE),
      standout: null,
      prose: true,
    },
  ];
}

function buildRows(results: readonly NeighborhoodResult[]): readonly Row[] {
  const commutes = results.map((result) => commuteDisplayTerms(result.commute));
  return [
    fitRow(results),
    rentRow(results),
    commuteRow(commutes),
    transfersRow(results),
    walkRow(commutes),
    ...sharedFactorRows(results),
    ...proseRows(results),
  ];
}

export function ComparisonTable({
  results,
  onRemove,
  onClear,
  headingId,
}: {
  readonly results: readonly NeighborhoodResult[];
  readonly onRemove: (localityId: string) => void;
  readonly onClear: () => void;
  readonly headingId: string;
}) {
  const needsPartner = results.length === 1;
  const title = needsPartner
    ? "Pick one more to compare"
    : `Comparing ${results.length} neighborhoods`;

  return (
    <section aria-labelledby={headingId} className="mt-10 border-t-2 border-ink pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div>
          <p className="label-utility text-vermilion-deep">Side by side</p>
          <h3
            id={headingId}
            className="mt-2 font-serif text-2xl font-medium tracking-editorial sm:text-3xl"
          >
            {title}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="label-utility flex min-h-11 items-center gap-2 border border-line-strong px-3 text-ink transition-colors hover:border-ink"
        >
          <CloseIcon className="size-3.5" />
          Clear comparison
        </button>
      </div>

      {needsPartner ? <ComparePrompt /> : <CompareGrid results={results} onRemove={onRemove} />}
    </section>
  );
}

function ComparePrompt() {
  return (
    <p className="mt-3 max-w-xl text-[14px] leading-relaxed text-ink-muted">
      Tick <span className="font-medium text-ink">Compare</span> on another neighborhood in the
      shortlist and the two will be laid out column by column.
    </p>
  );
}

function CompareGrid({
  results,
  onRemove,
}: {
  readonly results: readonly NeighborhoodResult[];
  readonly onRemove: (localityId: string) => void;
}) {
  return (
    <>
      <div
        role="region"
        aria-label="Neighborhood comparison, scrolls horizontally"
        tabIndex={0}
        className="mt-5 overflow-x-auto border border-line-strong"
      >
        <table className="w-full min-w-[34rem] border-collapse text-left">
          <caption className="sr-only">
            Comparison of {results.length} shortlisted neighborhoods. Values that stand out from the
            others are marked &ldquo;best of these&rdquo;.
          </caption>
          <thead>
            <tr className="border-b border-line-strong bg-paper-soft align-bottom">
              <th scope="col" className="label-utility w-40 px-4 py-3 text-ink-muted">
                Measure
              </th>
              {results.map((result) => (
                <ColumnHeader key={result.localityId} result={result} onRemove={onRemove} />
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {buildRows(results).map((row) => (
              <MeasureRow key={row.id} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-muted">
        <span className="sm:hidden">Scroll the table sideways to see every column. </span>
        Only differences large enough to matter are marked — a point or two between modeled scores
        is noise. This comparison lives in this tab and is not saved; reloading clears it.
      </p>
    </>
  );
}

function ColumnHeader({
  result,
  onRemove,
}: {
  readonly result: NeighborhoodResult;
  readonly onRemove: (localityId: string) => void;
}) {
  const name = resultDisplayName(result);

  return (
    <th scope="col" className="min-w-[10rem] px-4 py-3 font-normal">
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block font-mono text-[11px] text-vermilion-deep">
            {rankLabel(result.rank)}
          </span>
          <span className="mt-0.5 block font-serif text-[19px] leading-snug font-medium tracking-editorial break-words">
            {name}
          </span>
          <span className="mt-0.5 block text-[12px] text-ink-muted">
            {localitySecondaryLabel(result)}
          </span>
        </span>
        <button
          type="button"
          onClick={() => onRemove(result.localityId)}
          aria-label={`Remove ${name} from the comparison`}
          className="flex size-11 shrink-0 items-center justify-center text-ink-muted transition-colors hover:text-brick"
        >
          <CloseIcon className="size-3.5" />
        </button>
      </span>
    </th>
  );
}

function MeasureRow({ row }: { readonly row: Row }) {
  const valueClassName = row.prose ? "text-[13px] leading-relaxed" : "text-[15px] font-medium tnum";

  return (
    <tr className="align-top">
      <th scope="row" className="px-4 py-3 text-[13px] font-medium text-ink-muted">
        {row.label}
      </th>
      {row.values.map((value, index) => (
        <td key={`${row.id}-${index}`} className={`px-4 py-3 ${valueClassName}`}>
          {value}
          {row.standout === index && (
            <span className="mt-1 flex items-center gap-1.5 text-[11px] font-normal text-vermilion-deep">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-vermilion" />
              best of these
            </span>
          )}
        </td>
      ))}
    </tr>
  );
}
