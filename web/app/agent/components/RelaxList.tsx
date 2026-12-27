import { yen, yenSigned } from "../lib/format";
import type { Profile, RelaxOption } from "../lib/types";
import { btn, btnPrimary } from "./ui";

function bestAfter(o: RelaxOption): string {
  return o.bestAfterYen === null
    ? "no area fits even then"
    : `your best match would then come to ${yenSigned(o.bestAfterYen)} a month overall`;
}

function relaxLimitLabel(o: RelaxOption, anchors: Profile["anchors"]): string {
  if (o.limit === "budget") return yen(o.newValue);
  const to = anchors.length > 1 && anchors.find((anchor) => anchor.id === o.anchorId)?.label;
  return `${o.newValue} min${to ? ` to ${to}` : ""}`;
}

function RelaxFacts({ options }: { options: readonly RelaxOption[] }) {
  return (
    <ul className="mt-3 space-y-1 text-[13px]" data-testid="relax-list">
      {options.map((o) => (
        <li key={`${o.limit}-${o.anchorId ?? ""}-${o.step}`} className="tnum">
          {o.limit === "budget"
            ? `Budget up to ${yen(o.newValue)}`
            : `Commute cap up to ${o.newValue} min`}
          : {o.areasGained} more area{o.areasGained === 1 ? "" : "s"}, up to {yen(o.yenGained)}
          /mo gained; {bestAfter(o)}
          {o.binding ? " (this limit is binding)" : ""}
        </li>
      ))}
    </ul>
  );
}

export function RelaxList({
  options,
  anchors = [],
  onApply,
  disabled,
}: {
  options: readonly RelaxOption[];
  anchors?: Profile["anchors"];
  onApply?: (option: RelaxOption) => void;
  disabled?: boolean;
}) {
  if (!onApply) return <RelaxFacts options={options} />;
  const best = options.find((o) => o.areasGained > 0);
  const others = options.filter((o) => o !== best);
  return (
    <>
      {best && (
        <button
          type="button"
          className={`${btnPrimary} tnum mt-3 w-full justify-between text-left`}
          disabled={disabled}
          onClick={() => onApply(best)}
        >
          <span>Allow up to {relaxLimitLabel(best, anchors)}</span>
          <span>+{best.areasGained} areas</span>
        </button>
      )}
      {others.length > 0 && (
        <>
          <p className="mt-3 text-xs text-ink-muted">{best ? "Or" : "Options"}</p>
          <ul className="mt-3 space-y-1 text-[13px]" data-testid="relax-list">
            {others.map((o) => (
              <li key={`${o.limit}-${o.anchorId ?? ""}-${o.step}`} className="tnum">
                <button
                  type="button"
                  className={`${btn} w-full justify-between text-left`}
                  disabled={disabled || o.areasGained === 0}
                  onClick={() => onApply(o)}
                  title={`Up to ${yen(o.yenGained)} a month gained; ${bestAfter(o)}${o.binding ? "; this is the limiting constraint" : ""}`}
                >
                  <span>Allow up to {relaxLimitLabel(o, anchors)}</span>
                  <span>+{o.areasGained} areas</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
