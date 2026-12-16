"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";

import { LAYOUTS } from "@tokyo/shared";

import { useOptimizeSearch } from "../../lib/useOptimizeSearch";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";
import { HeroMapFragment } from "../components/HeroMapFragment";
import { LoadingResults } from "../components/LoadingResults";
import { Masthead } from "../components/Masthead";
import { MethodologyFooter } from "../components/MethodologyFooter";
import { ResultsSection, buildSearchSummary } from "../components/ResultsSection";
import { SearchForm } from "../components/SearchForm";

export default function Home() {
  const search = useOptimizeSearch();
  const reducedMotion = usePrefersReducedMotion();
  const resultsRegionRef = useRef<HTMLDivElement>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (search.isLoading) {
      resultsRegionRef.current?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  }, [search.isLoading, reducedMotion]);

  useEffect(() => {
    if (search.response) {
      resultsHeadingRef.current?.focus({ preventScroll: true });
      resultsRegionRef.current?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  }, [search.response, reducedMotion]);

  const response = search.response;
  const searchSummary = response
    ? buildSearchSummary(
        search.resultDestinationLabel,
        response.request.arrivalTime,
        response.request.maxCommuteMinutes,
        response.request.monthlyBudgetYen,
        LAYOUTS[response.request.layout].label,
      )
    : "";

  return (
    <div id="top" className="min-h-screen">
      <Masthead />

      <main id="main">
        <div className="mx-auto grid max-w-[1360px] items-start gap-8 px-5 pt-7 pb-14 sm:px-8 lg:grid-cols-[minmax(0,10fr)_minmax(0,11fr)] lg:gap-14 lg:pt-12">
          <div className="lg:sticky lg:top-24">
            <p className="route-label">Quick search</p>
            <h1 className="display-heading mt-4 lg:text-[clamp(48px,4.4vw,72px)]">
              Your route <em>home.</em>
            </h1>
            <p className="mt-3 max-w-md text-ink-muted">
              Choose a destination and a monthly budget to compare neighborhoods across Tokyo’s 23
              wards.
            </p>
            <div className="mt-7 hidden lg:block">
              <HeroMapFragment
                onStation={(station) => {
                  search.editDestinationQuery(station);
                  requestAnimationFrame(() =>
                    document.getElementById("destination-query")?.focus(),
                  );
                }}
              />
            </div>
          </div>
          <div className="rounded-3xl border border-line bg-paper-soft px-4 py-6 shadow-[0_10px_40px_#55281108] sm:px-8 sm:py-7">
            <SearchForm search={search} />
          </div>
        </div>

        <div ref={resultsRegionRef} className="mx-auto max-w-[1360px] scroll-mt-16 px-5 sm:px-8">
          <AnimatePresence mode="wait" initial={false}>
            {search.isLoading && (
              <motion.div
                key="loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.22 }}
              >
                <LoadingResults />
              </motion.div>
            )}
            {!search.isLoading && response && (
              <motion.div
                key="results"
                initial={reducedMotion ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.46, ease: [0.22, 0.61, 0.36, 1] }}
              >
                <ResultsSection
                  response={response}
                  destinationLabel={search.resultDestinationLabel}
                  destinationCoords={search.destinationCoords}
                  searchSummary={searchSummary}
                  headingRef={resultsHeadingRef}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      <div className="mt-4 pb-24">
        <MethodologyFooter response={response} />
      </div>
    </div>
  );
}
