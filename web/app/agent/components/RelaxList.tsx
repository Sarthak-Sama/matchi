import { yen, yenSigned } from "../lib/format";
import type { RelaxOption } from "../lib/types";
import { btn } from "./ui";

function bestAfter(o: RelaxOption): string {
  return o.bestAfterYen === null
    ? "no area fits even then"
    : `your best match would then come to ${yenSigned(o.bestAfterYen)} a month overall`;
}

export function RelaxList({
  options,
  onApply,
  disabled,
}: {
  options: readonly RelaxOption[];
  onApply?: (option: RelaxOption) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="mt-3 space-y-1 text-[13px]" data-testid="relax-list">
      {options.map((o) => (
        <li key={`${o.limit}-${o.step}`} className="tnum">
          {onApply ? (
            <button
              type="button"
              className={`${btn} w-full justify-between text-left`}
              disabled={disabled || o.areasGained === 0}
              onClick={() => onApply(o)}
              title={`Up to ${yen(o.yenGained)} a month gained; ${bestAfter(o)}${o.binding ? "; this is the limiting constraint" : ""}`}
            >
              <span>
                Allow up to {o.limit === "budget" ? yen(o.newValue) : `${o.newValue} min`}
              </span>
              <span>+{o.areasGained} areas</span>
            </button>
          ) : (
            <>
              {o.limit === "budget"
                ? `Budget up to ${yen(o.newValue)}`
                : `Commute cap up to ${o.newValue} min`}
              : {o.areasGained} more area{o.areasGained === 1 ? "" : "s"}, up to {yen(o.yenGained)}
              /mo gained; {bestAfter(o)}
              {o.binding ? " (this limit is binding)" : ""}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
