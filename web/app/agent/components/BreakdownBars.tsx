import { useState } from "react";
import { yenSigned } from "../lib/format";
import { termLabel, type BreakdownTerm } from "../lib/types";
import { linkBtn } from "./ui";

const COLLAPSED_ROWS = 4;

export function BreakdownBars({
  rows,
  total,
}: {
  rows: { term: BreakdownTerm; value: number }[];
  total: number;
}) {
  const [all, setAll] = useState(false);
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <section>
      <h3 className="font-serif text-xl">How this adds up</h3>
      <p className="mt-2 text-xs leading-relaxed text-ink-muted">
        Each bar is what this costs (−) or gives back (+) each month, at what I think you value.
      </p>
      <ul className="mt-4 space-y-3">
        {(all ? rows : rows.slice(0, COLLAPSED_ROWS)).map((r) => (
          <li
            key={r.term}
            className="grid grid-cols-[minmax(0,1fr)_minmax(3rem,1fr)_5rem] items-center gap-2 text-xs"
          >
            <span>{termLabel(r.term)}</span>
            <span aria-hidden="true" className="relative h-2 bg-sage">
              <span
                className={`absolute h-2 ${r.value < 0 ? "right-1/2 bg-brick/70" : "left-1/2 bg-moss"}`}
                style={{ width: `${(Math.abs(r.value) / max) * 50}%` }}
              />
              <span className="absolute left-1/2 h-2 w-px bg-ink/40" />
            </span>
            <span className="tnum text-right">{yenSigned(r.value)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-3">
        <button className={`${linkBtn} min-h-11`} onClick={() => setAll(!all)}>
          {all ? "Fewer factors" : `All ${rows.length} factors`}
        </button>
        <span className="tnum text-xs">Total {yenSigned(total)}</span>
      </div>
    </section>
  );
}
