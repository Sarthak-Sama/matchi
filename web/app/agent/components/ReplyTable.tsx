import { useMemo } from "react";

import {
  isLeadRow,
  numericColumns,
  parseInline,
  splitName,
  type Block,
  type NumericColumn,
} from "../lib/markdown";
import { aboutFigures } from "../lib/reply";
import { InlineNodes } from "./InlineNodes";
import { JaText } from "../../components/JaText";

const UNIT_LABEL: Record<NumericColumn["unit"], string> = {
  yen: "lowest",
  minutes: "shortest",
  hours: "fewest",
  percent: "highest",
};

function headerClass(index: number, numericIndexes: ReadonlyMap<number, NumericColumn>): string {
  if (index === 0) return "pr-3 text-left";
  if (numericIndexes.has(index)) return "px-2 text-right";
  return "px-2 text-left";
}

export function ReplyTable({ table }: { table: Extract<Block, { kind: "table" }> }) {
  const numeric = useMemo(() => numericColumns(table), [table]);
  const byIndex = new Map(numeric.map((c) => [c.index, c]));

  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-ink/70">
            {table.header.map((h, c) => (
              <th
                key={c}
                scope="col"
                className={`label-utility pb-1.5 text-xs font-semibold text-ink-muted ${headerClass(c, byIndex)}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => {
            const lead = isLeadRow(row);
            return (
              <tr
                key={r}
                className={`border-b border-line last:border-b-0 ${lead ? "bg-vermilion/[0.05]" : ""}`}
              >
                {row.map((cell, c) => {
                  if (c === 0) {
                    const [primary, secondary] = splitName(cell);
                    return (
                      <th
                        key={c}
                        scope="row"
                        className="relative py-2 pr-3 text-left align-top font-normal"
                      >
                        {lead && (
                          <span
                            aria-hidden
                            className="absolute top-2 bottom-2 -left-1 w-[2px] bg-vermilion"
                          />
                        )}
                        <span className="block font-serif text-[15px] leading-tight text-ink">
                          <JaText text={primary} />
                        </span>
                        {secondary && (
                          <span className="block text-xs leading-tight text-ink-muted">
                            {secondary}
                          </span>
                        )}
                        {lead && <span className="sr-only"> (leading)</span>}
                      </th>
                    );
                  }
                  const col = byIndex.get(c);
                  const value = col?.values[r] ?? null;
                  if (!col || value === null) {
                    return (
                      <td key={c} className="px-2 py-2 align-top text-ink-muted">
                        <InlineNodes nodes={parseInline(cell)} k={`c${r}.${c}`} />
                      </td>
                    );
                  }
                  const isBest = col.max !== col.min && value === col.best;
                  const width = col.max === 0 ? 0 : Math.max(6, (value / col.max) * 100);
                  return (
                    <td key={c} className="px-2 py-2 text-right align-top">
                      <span
                        className={`tnum whitespace-nowrap ${isBest ? "font-semibold text-moss" : "text-ink"}`}
                      >
                        {aboutFigures(cell.replace(/\*\*/g, ""))}
                      </span>
                      <span
                        aria-hidden
                        className="mt-1 ml-auto block h-[3px] w-full max-w-24 bg-line/70"
                      >
                        <span
                          className={`ml-auto block h-full ${isBest ? "bg-moss" : "bg-stone"}`}
                          style={{ width: `${width}%` }}
                        />
                      </span>
                      {isBest && <span className="sr-only"> ({UNIT_LABEL[col.unit]})</span>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
