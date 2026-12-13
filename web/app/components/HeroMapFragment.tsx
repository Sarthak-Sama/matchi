"use client";

import { motion } from "motion/react";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";

import { PLATE_STATIONS, WARD_PLATE_VIEWBOX, WARD_SHAPES } from "./tokyo-wards";

export function HeroMapFragment({ onStation }: { onStation: (station: string) => void }) {
  const { width, height } = WARD_PLATE_VIEWBOX;
  const reducedMotion = usePrefersReducedMotion();

  return (
    <div className="relative mx-auto aspect-[62/56] max-h-[54svh] overflow-hidden rounded-3xl bg-sage">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        focusable="false"
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <rect width={width} height={height} className="fill-sage" />

        <g className="fill-paper-soft stroke-line-strong" strokeWidth="1.1">
          {WARD_SHAPES.map((ward, index) => (
            <motion.path
              key={ward.code}
              d={ward.d}
              fillRule="evenodd"
              initial={reducedMotion ? false : { opacity: 0.2, pathLength: 0 }}
              animate={{ opacity: 1, pathLength: 1 }}
              transition={{
                duration: reducedMotion ? 0 : 0.65,
                delay: reducedMotion ? 0 : index * 0.025,
                ease: [0.22, 0.61, 0.36, 1],
              }}
            />
          ))}
        </g>
      </svg>
      <p className="absolute top-4 left-5 text-xs font-medium text-ink-muted">
        Select a station to search
      </p>
      {PLATE_STATIONS.map(({ x, y, romanized, nameJa }) => (
        <button
          key={nameJa}
          type="button"
          aria-label={`Search for ${romanized} Station`}
          onClick={() => onStation(romanized)}
          style={{ top: (y / height) * 100 + "%", left: (x / width) * 100 + "%" }}
          className="group absolute flex min-h-11 -translate-x-1.5 -translate-y-1/2 items-center gap-1.5 rounded-full text-left text-xs font-semibold hover:z-10 focus-visible:z-10"
        >
          <span className="size-3 rounded-full border-[3px] border-vermilion bg-paper motion-safe:transition-transform group-hover:scale-125 group-focus-visible:scale-125" />
          <span className="rounded-lg bg-paper-soft/85 px-1.5 py-1 transition-colors group-hover:bg-ink group-hover:text-white group-focus-visible:bg-ink group-focus-visible:text-white">
            {romanized}
            <span lang="ja" className="block text-[10px]">
              {nameJa}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
