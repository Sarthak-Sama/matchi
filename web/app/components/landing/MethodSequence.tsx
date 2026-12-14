"use client";

import { motion } from "motion/react";
import { usePrefersReducedMotion } from "../../../lib/usePrefersReducedMotion";
import { useEffect, useRef, useState } from "react";

import { bilingualLabel, wardDisplayName } from "../../../lib/format";
import { NarrowingPlate } from "./NarrowingPlate";
import { ArrowRightIcon } from "../icons";
import { EXAMPLE_SEARCH } from "./tokyo-localities";

const YEN = (value: number) => `¥${Math.round(value / 1000)}k`;

export function MethodSequence() {
  const { funnel, topResult } = EXAMPLE_SEARCH;

  const [step, setStep] = useState(0);
  const reduced = usePrefersReducedMotion();
  const labels = ["Destination", "Limits", "Shortlist"];
  return (
    <div className="mt-7 atlas-pair">
      <div>
        <h3 className="mb-4 font-serif text-2xl sm:text-3xl">
          {["Your destination in Tokyo", "Your commute and budget", "Your Tokyo shortlist"][step]}
        </h3>
        <div
          className="relative flex justify-between"
          role="group"
          aria-label="Example search steps"
        >
          <div aria-hidden="true" className="absolute inset-x-0 top-5 h-0.5 bg-line">
            <motion.div
              className="h-full origin-left bg-vermilion"
              initial={false}
              animate={{ scaleX: step / 2 }}
              transition={{ duration: reduced ? 0 : 0.28 }}
            />
          </div>
          {labels.map((label, i) => (
            <button
              key={label}
              className="group relative flex flex-col items-center gap-2 bg-paper px-2 text-sm font-semibold first-of-type:items-start first-of-type:pl-0 last:items-end last:pr-0"
              aria-pressed={step === i}
              onClick={() => setStep(i)}
            >
              <span
                className={`grid size-10 place-items-center rounded-full border-2 font-mono text-sm transition-colors group-hover:border-vermilion ${step === i ? "border-ink bg-ink text-paper" : i < step ? "border-vermilion text-vermilion-deep" : "border-line-strong"}`}
              >
                0{i + 1}
              </span>
              {label}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="mt-4 lg:min-h-[226px]">
          <motion.div
            key={step}
            initial={reduced || step === 0 ? false : { opacity: 0.5, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0 : 0.22 }}
          >
            {step === 0 ? (
              <>
                <p className="mt-3 max-w-md leading-relaxed text-ink-muted">
                  “I need to reach Shibuya Station by 8:30 every weekday.”
                </p>
                <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-line-strong bg-paper-soft p-4 sm:p-5">
                  <span className="font-semibold">
                    Shibuya Station{" "}
                    <span lang="ja" className="ml-2 text-vermilion-deep">
                      {EXAMPLE_SEARCH.destinationNameJa}
                    </span>
                  </span>
                  <span className="font-mono">{EXAMPLE_SEARCH.arrivalTime}</span>
                </div>
              </>
            ) : step === 1 ? (
              <>
                <p className="mb-4 leading-relaxed text-ink-muted">
                  In this example, you have 45 minutes to commute and ¥200,000 a month for a 1LDK
                  and travel.
                </p>
                <Funnel
                  considered={funnel.considered}
                  excluded={[
                    {
                      label: `Over ${EXAMPLE_SEARCH.maxCommuteMinutes} min`,
                      count: funnel.excludedByCommute,
                    },
                    { label: "Over budget", count: funnel.excludedByRent },
                    { label: "No rail route", count: funnel.excludedByDisconnected },
                  ]}
                  qualified={funnel.qualified}
                  shortlisted={funnel.shortlisted}
                />
              </>
            ) : (
              <div className="rounded-2xl border border-line-strong bg-paper-soft">
                <p className="label-utility border-b border-line px-4 py-2 text-vermilion-deep">
                  <span className="font-mono tracking-normal">01</span>
                  <span className="mx-2 text-line-strong" aria-hidden="true">
                    /
                  </span>
                  Best overall fit
                </p>
                <div className="px-4 py-4">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="font-serif text-[26px] leading-none tracking-editorial">
                      {bilingualLabel(topResult.nameEn, topResult.nameJa)}
                    </p>
                    <p className="font-serif text-[22px] tnum">
                      {topResult.score}
                      <span className="ml-1 font-sans text-[11px] text-ink-muted">/ 100</span>
                    </p>
                  </div>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    {wardDisplayName(topResult.wardNameEn)}
                  </p>
                  <dl className="mt-3 grid gap-2 sm:grid-cols-2 sm:gap-x-4 border-y border-line py-2.5 text-[14px]">
                    <div className="flex items-baseline justify-between">
                      <dt className="text-ink-muted">Commute</dt>
                      <dd className="font-medium tnum">{topResult.commuteMinutes} min</dd>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <dt className="text-ink-muted">Rent</dt>
                      <dd className="font-medium tnum">
                        {YEN(topResult.rentLowYen)}–{YEN(topResult.rentHighYen)}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-2.5 text-[13px] leading-snug">
                    <span aria-hidden="true" className="font-semibold text-moss">
                      +
                    </span>{" "}
                    <span className="text-ink-muted">{topResult.strength}</span>
                  </p>
                  <p className="mt-1 text-[13px] leading-snug">
                    <span aria-hidden="true" className="font-semibold text-brick">
                      −
                    </span>{" "}
                    <span className="text-ink-muted">
                      {topResult.weakest.label} is the weakest component ({topResult.weakest.score}
                      /100)
                    </span>
                  </p>
                </div>
              </div>
            )}
          </motion.div>
        </div>
        <button
          className="rail-link group mt-3 inline-flex gap-2 text-vermilion-deep"
          onClick={() => setStep((step + 1) % 3)}
        >
          {["Set the limits", "See the best match", "Replay example"][step]}
          <ArrowRightIcon className="size-5 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
        </button>
      </div>
      <NarrowingPlate step={step} />
    </div>
  );
}

function Funnel({
  considered,
  excluded,
  qualified,
  shortlisted,
}: {
  readonly considered: number;
  readonly excluded: readonly { readonly label: string; readonly count: number }[];
  readonly qualified: number;
  readonly shortlisted: number;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const bars = [
    { label: `All areas`, count: considered, tone: "bg-stone" },
    ...excluded
      .filter((row) => row.count > 0)
      .map((row) => ({ label: row.label, count: row.count, tone: "bg-brick/70" })),
    { label: "Cleared every limit", count: qualified, tone: "bg-moss" },
  ];

  return (
    <div ref={ref} className="rounded-2xl border border-line-strong bg-paper-soft px-4 py-4">
      <p className="label-utility text-[10px] text-ink-muted">This example, area by area</p>
      <dl className="mt-3 space-y-2.5">
        {bars.map((bar, index) => (
          <div key={bar.label}>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <dt className="text-ink-muted">{bar.label}</dt>
              <dd className="font-medium tnum">{bar.count.toLocaleString("en-US")}</dd>
            </div>
            <div aria-hidden="true" className="mt-1 h-1.5 w-full bg-line">
              <motion.div
                className={`h-full ${bar.tone}`}
                initial={{ scaleX: reducedMotion ? bar.count / considered : 0 }}
                animate={{ scaleX: shown ? bar.count / considered : 0 }}
                style={{ transformOrigin: "left" }}
                transition={{
                  duration: reducedMotion ? 0 : 0.6,
                  delay: reducedMotion ? 0 : 0.08 * index,
                  ease: [0.22, 0.61, 0.36, 1],
                }}
              />
            </div>
          </div>
        ))}
      </dl>
      <p className="mt-3.5 border-t border-line pt-3 text-[13px] leading-relaxed text-ink-muted">
        {qualified.toLocaleString("en-US")} areas cleared every limit. Matchi ranks those and
        returns the best <span className="font-medium text-ink">{shortlisted}</span>.
      </p>
    </div>
  );
}
