"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";

// One crossing on arrival. The timetable button lets the visitor dispatch the next train.
export function Railway({ scenic = false }: { scenic?: boolean }) {
  const [trip, setTrip] = useState(0);
  const reduce = useReducedMotion();
  return (
    <div className="relative overflow-hidden pt-3">
      <div className="relative h-12 border-b-[3px] border-ink bg-[repeating-linear-gradient(90deg,#102d40_0_4px,transparent_4px_12px)] bg-size-[100%_4px] bg-bottom bg-no-repeat">
        <motion.div
          key={trip}
          aria-hidden="true"
          className="absolute bottom-1 left-0 w-full"
          initial={false}
          whileInView={reduce ? undefined : { transform: ["translateX(-100%)", "translateX(0%)"] }}
          viewport={{ once: true, amount: 0.1 }}
          transition={{ duration: 3.8, ease: [0.25, 0.5, 0.35, 1] }}
        >
          <svg
            viewBox="0 0 356 50"
            className="mr-[19%] ml-auto w-[min(62%,330px)]"
            fill="currentColor"
          >
            {[0, 1, 2].map((i) => (
              <g key={i} transform={`translate(${118 * i} 0)`}>
                <rect x="14" y="6" width="88" height="7" rx="3" />
                <path
                  d="M4 40V17Q4 10 11 10H104Q111 10 113 18L117 37Q117 42 112 42H7Q4 42 4 40"
                  fill="#ffe7b6"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path d="M5 32H115L116 37H5Z" fill="#da411e" />
                {[9, 27, 45, 63, 81, 99].map((x) => (
                  <rect key={x} x={x} y="15" width="13" height="14" rx="2" />
                ))}
                <path d="M24 11V41M42 11V41M78 11V41M96 11V41" stroke="currentColor" />
                <circle cx="21" cy="44" r="5" />
                <circle cx="98" cy="44" r="5" />
                {i === 2 ? (
                  <circle cx="111" cy="34" r="2.5" fill="#fff9da" />
                ) : (
                  <rect x="116" y="36" width="6" height="4" />
                )}
              </g>
            ))}
          </svg>
        </motion.div>
        <button
          type="button"
          className={`group absolute right-[5%] bottom-0 grid size-11 place-items-center rounded-t-lg text-ink hover:bg-sage motion-reduce:hidden ${scenic ? "bg-paper/90" : ""}`}
          title="Run the train again"
          aria-label="Run the train again"
          onClick={() => setTrip(trip + 1)}
        >
          <svg
            aria-hidden="true"
            className="size-5 transition-transform duration-300 group-hover:-rotate-45"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 4v6h6M3 10a9 9 0 1 1 1 7" />
          </svg>
        </button>
      </div>
    </div>
  );
}
