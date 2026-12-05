import type { ExcludedSummary } from "../lib/types";

const EXCLUDED_LABELS: Record<keyof ExcludedSummary, string> = {
  nullRent: "No rent data",
  nullLifestyle: "Missing lifestyle data",
  missingAccess: "Missing access data",
  disconnected: "Cannot reach an anchor",
  overBudgetFirm: "Over the firm budget",
  overCommuteCapFirm: "Over the firm commute cap",
  uninhabited: "Almost no residents",
};

export function Excluded({ excluded }: { excluded: ExcludedSummary }) {
  const keys = (Object.keys(EXCLUDED_LABELS) as (keyof ExcludedSummary)[]).sort(
    (a, b) => excluded[b] - excluded[a],
  );
  const total = keys.reduce((n, k) => n + excluded[k], 0);
  return (
    <div data-testid="excluded" className="mt-2">
      <p className="label-utility text-[10px] text-ink-muted">
        Left out of the search <span className="tnum">({total} areas)</span>
      </p>
      <ul className="tnum mt-1 grid grid-cols-1 gap-x-4 text-[12px] sm:grid-cols-2">
        {keys.map((k) => (
          <li
            key={k}
            className={`flex justify-between border-b border-line/60 py-0.5 ${excluded[k] === 0 ? "opacity-50" : ""}`}
          >
            <span>{EXCLUDED_LABELS[k]}</span>
            <span className="font-medium">{excluded[k]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
