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
      <p className="text-xl font-semibold tracking-tight">
        <span className="tnum">
          {total} {total === 1 ? "area" : "areas"}
        </span>{" "}
        left out
      </p>
      <ul className="tnum mt-5 space-y-4 text-sm">
        {keys.map((k) => (
          <li
            key={k}
            className={`grid grid-cols-[1fr_auto] gap-1 ${excluded[k] === 0 ? "text-stone" : ""}`}
          >
            <span>{EXCLUDED_LABELS[k]}</span>
            <span className="font-medium">{excluded[k]}</span>
            {excluded[k] > 0 && (
              <div className="col-span-2 h-2 rounded-full bg-sage-deep">
                <div
                  className="h-full rounded-full bg-moss"
                  style={{ width: (excluded[k] / total) * 100 + "%" }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
