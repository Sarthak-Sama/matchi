"use client";
import { useState } from "react";
import { INDEX_NAMES } from "./tokyo-localities";

export function IndexBand() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="railway relative overflow-hidden bg-ink py-7 text-paper" data-paused={paused}>
      <div className="overflow-x-auto motion-safe:overflow-hidden">
        <div className="index-line flex w-max" aria-hidden="true">
          {[0, 1].map((copy) => (
            <div key={copy} lang="ja" className="flex gap-8 pr-8 font-serif text-xl">
              {INDEX_NAMES.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-8 whitespace-nowrap before:size-2 before:rounded-full before:border-2 before:border-[#ff926c]"
                >
                  {name}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="absolute top-1/2 right-[6%] -translate-y-1/2 focus-visible:outline-white grid size-11 place-items-center rounded-full border border-white/40 bg-ink hover:bg-moss motion-reduce:hidden"
        onClick={() => setPaused(!paused)}
        aria-label={paused ? "Play neighborhood names" : "Pause neighborhood names"}
      >
        <svg aria-hidden="true" viewBox="0 0 18 18" className="size-4 fill-current">
          <path d={paused ? "M4 2L16 9L4 16Z" : "M4 2h3v14H4zm7 0h3v14h-3z"} />
        </svg>
      </button>
    </div>
  );
}
