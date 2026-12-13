"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ComponentProps } from "react";
import { useCallback, useMemo, useState } from "react";

import type { NeighborhoodResult, OptimizeResponse } from "@tokyo/shared";

import { deriveResultsSummary, formatYenFull } from "../../lib/format";
import { ChevronDownIcon } from "./icons";
import { ComparisonTable } from "./ComparisonTable";
import { EmptyResults } from "./EmptyResults";
import { FeaturedResult } from "./FeaturedResult";
import { NeighborhoodDetail } from "./NeighborhoodDetail";
import { ResultRow } from "./ResultRow";
import { toMapPins } from "./mapPins";
import { ResultsMap } from "./ResultsMap";

const MAX_COMPARED = 3;

type SharedMapProps = Omit<ComponentProps<typeof ResultsMap>, "expanded">;

interface Coordinates {
  readonly lat: number;
  readonly lon: number;
}

function toMapDestination(coords: Coordinates | null, label: string | null) {
  if (!coords || !label) return null;
  return { ...coords, label };
}

function useComparedIds() {
  const [comparedIds, setComparedIds] = useState<readonly string[]>([]);

  const toggleCompared = useCallback((result: NeighborhoodResult, compared: boolean) => {
    setComparedIds((current) => {
      if (!compared) return current.filter((id) => id !== result.localityId);
      if (current.includes(result.localityId) || current.length >= MAX_COMPARED) return current;
      return [...current, result.localityId];
    });
  }, []);

  const removeCompared = (localityId: string) =>
    setComparedIds((current) => current.filter((id) => id !== localityId));
  const clearCompared = () => setComparedIds([]);

  return { comparedIds, toggleCompared, removeCompared, clearCompared };
}

export function ResultsSection({
  response,
  destinationLabel,
  destinationCoords,
  searchSummary,
  headingRef,
}: {
  readonly response: OptimizeResponse;
  readonly destinationLabel: string | null;
  readonly destinationCoords: Coordinates | null;
  readonly searchSummary: string;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [selectedResult, setSelectedResult] = useState<NeighborhoodResult | null>(null);
  const [mapExpanded, setMapExpanded] = useState(false);
  const { comparedIds, toggleCompared, removeCompared, clearCompared } = useComparedIds();

  const { results } = response;
  const pins = useMemo(() => toMapPins(results), [results]);
  const selectById = (localityId: string) =>
    setSelectedResult(results.find((result) => result.localityId === localityId) ?? null);

  const comparedResults = results.filter((result) => comparedIds.includes(result.localityId));
  const compareFull = comparedResults.length >= MAX_COMPARED;
  const mapProps: SharedMapProps = {
    pins,
    destination: toMapDestination(destinationCoords, destinationLabel),
    highlightedId,
    onHighlight: setHighlightedId,
    onSelect: selectById,
  };

  const rowProps = (result: NeighborhoodResult) => ({
    highlighted: highlightedId === result.localityId,
    compared: comparedIds.includes(result.localityId),
    compareFull,
    onCompare: toggleCompared,
    onHighlight: setHighlightedId,
    onOpen: setSelectedResult,
  });

  if (results.length === 0) {
    return <EmptyResults response={response} headingRef={headingRef} />;
  }

  return (
    <section aria-labelledby="results-heading" className="mt-14">
      <ResultsHeading
        results={results}
        destinationLabel={destinationLabel}
        searchSummary={searchSummary}
        headingRef={headingRef}
      />

      <ComparisonDrawer
        results={comparedResults}
        onRemove={removeCompared}
        onClear={clearCompared}
      />

      <CompactMap
        mapProps={mapProps}
        expanded={mapExpanded}
        onToggle={() => setMapExpanded((expanded) => !expanded)}
      />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,11fr)_minmax(0,10fr)] lg:items-start">
        <DesktopMap mapProps={mapProps} />

        <RankedList results={results} destinationLabel={destinationLabel} rowProps={rowProps} />
      </div>

      {selectedResult && (
        <NeighborhoodDetail
          result={selectedResult}
          destinationLabel={destinationLabel}
          onClose={() => setSelectedResult(null)}
        />
      )}
    </section>
  );
}

function ComparisonDrawer({
  results,
  onRemove,
  onClear,
}: {
  readonly results: readonly NeighborhoodResult[];
  readonly onRemove: (localityId: string) => void;
  readonly onClear: () => void;
}) {
  const reducedMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {results.length > 0 && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.3, ease: [0.22, 0.61, 0.36, 1] }}
          className="overflow-hidden"
        >
          <ComparisonTable
            results={results}
            onRemove={onRemove}
            onClear={onClear}
            headingId="comparison-heading"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type RowProps = Omit<ComponentProps<typeof ResultRow>, "result">;

function RankedList({
  results,
  destinationLabel,
  rowProps,
}: {
  readonly results: readonly NeighborhoodResult[];
  readonly destinationLabel: string | null;
  readonly rowProps: (result: NeighborhoodResult) => RowProps;
}) {
  const [featured, ...rest] = results;

  return (
    <div>
      {featured && (
        <FeaturedResult
          result={featured}
          destinationLabel={destinationLabel}
          {...rowProps(featured)}
        />
      )}
      {rest.length > 0 && (
        <ol className="mt-6 divide-y divide-line border-y border-line">
          {rest.map((result) => (
            <ResultRow key={result.localityId} result={result} {...rowProps(result)} />
          ))}
        </ol>
      )}
    </div>
  );
}

function ResultsHeading({
  results,
  destinationLabel,
  searchSummary,
  headingRef,
}: {
  readonly results: readonly NeighborhoodResult[];
  readonly destinationLabel: string | null;
  readonly searchSummary: string;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const count = results.length;
  const pattern = deriveResultsSummary(results, destinationLabel);

  return (
    <div className="border-t-2 border-ink pt-5">
      <p className="label-utility text-vermilion-deep">The shortlist</p>
      <h2
        id="results-heading"
        ref={headingRef}
        tabIndex={-1}
        className="mt-2 max-w-2xl font-serif text-3xl leading-tight font-medium tracking-editorial text-balance outline-none sm:text-4xl"
      >
        {count} neighborhood{count === 1 ? "" : "s"} fit your search
      </h2>
      {pattern && (
        <p className="mt-2 max-w-2xl font-serif text-[17px] leading-snug text-ink-muted italic">
          {pattern}
        </p>
      )}
      <p className="mt-3 font-mono text-[11px] text-ink-muted">{searchSummary}</p>
    </div>
  );
}

function CompactMap({
  mapProps,
  expanded,
  onToggle,
}: {
  readonly mapProps: SharedMapProps;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <div className="mt-6 lg:hidden">
      <div className="border border-line-strong">
        <div className={`relative overflow-hidden ${expanded ? "h-[68vh]" : "h-64"}`}>
          <ResultsMap {...mapProps} expanded={expanded} />
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-line bg-paper-soft text-[12px] font-semibold tracking-[0.08em] uppercase"
        >
          {expanded ? "Collapse map" : "Expand map"}
          <ChevronDownIcon
            className={`size-3.5 transition-transform duration-200 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      </div>
    </div>
  );
}

function DesktopMap({ mapProps }: { readonly mapProps: SharedMapProps }) {
  return (
    <div className="sticky top-20 hidden lg:block">
      <div className="relative aspect-[1000/720] overflow-hidden border border-line-strong">
        <ResultsMap {...mapProps} expanded />
      </div>
      <div className="mt-2 flex items-start justify-between gap-5 text-[11px] leading-relaxed text-ink-muted">
        <p className="max-w-xl">
          Locality boundaries from public data. Hover, focus, or select a numbered marker to connect
          it with the ranked list.
        </p>
        <p className="hidden shrink-0 font-mono text-[9px] tracking-[0.08em] text-stone uppercase xl:block">
          Geographic centroids · displaced pins use leaders
        </p>
      </div>
    </div>
  );
}

export function buildSearchSummary(
  destinationLabel: string | null,
  arrivalTime: string,
  maxCommuteMinutes: number,
  monthlyBudgetYen: number,
  layoutLabel: string,
): string {
  return [
    destinationLabel ? `to ${destinationLabel}` : null,
    `arrive ${arrivalTime}`,
    `≤ ${maxCommuteMinutes} min`,
    `${formatYenFull(monthlyBudgetYen)} / month`,
    layoutLabel,
  ]
    .filter(Boolean)
    .join("  ·  ");
}
