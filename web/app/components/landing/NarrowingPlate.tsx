"use client";

import { motion } from "motion/react";
import { usePrefersReducedMotion } from "../../../lib/usePrefersReducedMotion";
import { useId, useState } from "react";

import { WARD_PLATE_VIEWBOX, WARD_SHAPES } from "../tokyo-wards";
import { EXAMPLE_SEARCH, LOCALITY_COUNT, localityPoint } from "./tokyo-localities";

export function NarrowingPlate({ step, visits = false }: { step: number; visits?: boolean }) {
  const sweepId = useId();
  const reducedMotion = usePrefersReducedMotion();
  const { width, height } = WARD_PLATE_VIEWBOX;
  const showField = step > 0;
  const showMatches = step === 2;
  const [ward, setWard] = useState("");
  const sweepRadius =
    Math.hypot(
      Math.max(EXAMPLE_SEARCH.destination.x, width - EXAMPLE_SEARCH.destination.x),
      Math.max(EXAMPLE_SEARCH.destination.y, height - EXAMPLE_SEARCH.destination.y),
    ) + 20;

  return (
    <figure className="m-0">
      <div className="relative overflow-hidden rounded-3xl bg-sage">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={
            visits
              ? "Work in Shibuya and visits to Ueno"
              : showMatches
                ? "Tokyo’s 23 wards with the top 20 matches in red"
                : showField
                  ? "937 areas around the Shibuya destination"
                  : "Shibuya Station in Tokyo’s 23 wards"
          }
          className="block h-[min(62vw,44svh)] w-full"
        >
          <defs>
            <clipPath id={sweepId}>
              <motion.circle
                cx={EXAMPLE_SEARCH.destination.x}
                cy={EXAMPLE_SEARCH.destination.y}
                initial={{ r: reducedMotion ? sweepRadius : 0 }}
                animate={{ r: showField ? sweepRadius : 0 }}
                transition={{ duration: reducedMotion ? 0 : 1.1, ease: [0.22, 0.61, 0.36, 1] }}
              />
            </clipPath>
          </defs>

          <g className="fill-paper-soft stroke-line-strong" strokeWidth="1.1">
            {WARD_SHAPES.map((ward, index) => (
              <motion.path
                key={ward.code}
                className="transition-colors hover:fill-sage-deep"
                onPointerEnter={() => setWard(ward.nameEn + " · " + ward.nameJa)}
                onPointerLeave={() => setWard("")}
                d={ward.d}
                fillRule="evenodd"
                initial={{ opacity: reducedMotion ? 1 : 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: reducedMotion ? 0 : 0.5,
                  delay: reducedMotion ? 0 : index * 0.035,
                  ease: "easeOut",
                }}
              />
            ))}
          </g>

          <motion.g
            clipPath={`url(#${sweepId})`}
            className="pointer-events-none fill-moss"
            initial={{ opacity: reducedMotion ? 0.22 : 0 }}
            animate={{ opacity: showField ? (showMatches ? 0.22 : 0.72) : 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.55, ease: "easeOut" }}
          >
            {Array.from({ length: LOCALITY_COUNT }, (_, index) => {
              const { x, y } = localityPoint(index);
              return <circle key={index} cx={x} cy={y} r="2.1" />;
            })}
          </motion.g>

          {showField && (
            <motion.circle
              cx={EXAMPLE_SEARCH.destination.x}
              cy={EXAMPLE_SEARCH.destination.y}
              fill="none"
              className="stroke-vermilion"
              strokeWidth="1.2"
              strokeDasharray="3 6"
              initial={{ r: reducedMotion ? 132 : 0, opacity: reducedMotion ? 0.5 : 0.9 }}
              animate={{ r: 132, opacity: 0.5 }}
              transition={{ duration: reducedMotion ? 0 : 0.85, ease: [0.22, 0.61, 0.36, 1] }}
            />
          )}

          {showMatches &&
            EXAMPLE_SEARCH.matchedIndices.map((localityIndex, order) => {
              const { x, y } = localityPoint(localityIndex);
              return (
                <motion.circle
                  key={localityIndex}
                  cx={x}
                  cy={y}
                  className="pointer-events-none fill-vermilion"
                  initial={{ r: reducedMotion ? 4.2 : 0, opacity: reducedMotion ? 1 : 0 }}
                  animate={{ r: 4.2, opacity: 1 }}
                  transition={{
                    duration: reducedMotion ? 0 : 0.34,
                    delay: reducedMotion ? 0 : order * 0.035,
                    ease: "easeOut",
                  }}
                />
              );
            })}

          {visits && (
            <g className="fill-vermilion-deep">
              <circle cx="357" cy="209" r="7" />
              <text
                x="369"
                y="214"
                fontSize="17"
                className="font-bold stroke-paper-soft stroke-[4px] [paint-order:stroke]"
              >
                Ueno 上野
              </text>
            </g>
          )}
          <g className="pointer-events-none">
            <rect
              x={EXAMPLE_SEARCH.destination.x - 5}
              y={EXAMPLE_SEARCH.destination.y - 5}
              width="10"
              height="10"
              transform={`rotate(45 ${EXAMPLE_SEARCH.destination.x} ${EXAMPLE_SEARCH.destination.y})`}
              className="fill-ink"
            />
            <text
              x={EXAMPLE_SEARCH.destination.x + 12}
              y={EXAMPLE_SEARCH.destination.y + 4}
              className="fill-ink font-sans font-bold stroke-paper-soft stroke-[4px] [paint-order:stroke]"
              fontSize="15"
            >
              {visits ? "Shibuya 渋谷" : EXAMPLE_SEARCH.destinationNameJa}
            </text>
          </g>
        </svg>
        <div className="pointer-events-none flex justify-between gap-2 p-3 text-xs font-semibold">
          <span className="rounded-full bg-ink px-4 py-2 text-paper">
            {ward || "Tokyo · 23 wards"}
          </span>
          <span className="rounded-full bg-paper px-4 py-2">
            {step === 0
              ? visits
                ? "Approximate locations"
                : "Shibuya"
              : showMatches
                ? EXAMPLE_SEARCH.funnel.shortlisted + " matches"
                : LOCALITY_COUNT + " areas"}
          </span>
        </div>
      </div>
    </figure>
  );
}
