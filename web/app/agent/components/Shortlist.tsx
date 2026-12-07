"use client";
import { useEffect, useState } from "react";
import type { DataStatus } from "@tokyo/shared";
import { getJson } from "../../../lib/api";
import { formatSourceDate } from "../../../lib/format";
import { yen, yenSigned } from "../lib/format";
import { btn, btnPrimary } from "./ui";
import { FEATURE_LABELS, type ExcludedSummary, type FeatureKey, type RelaxOption } from "../lib/types";

const EXCLUDED_LABELS: Record<keyof ExcludedSummary, string> = {
  nullRent: "No rent data",
  nullLifestyle: "Missing lifestyle data",
  missingAccess: "Missing access data",
  disconnected: "Cannot reach an anchor",
  overBudgetFirm: "Over the firm budget",
  overCommuteCapFirm: "Over the firm commute cap",
  uninhabited: "Almost no residents",
};

/** What the best area would be worth after the change, in the same monthly yen as an area's total. */
function bestAfter(o: RelaxOption): string {
  return o.bestAfterYen === null
    ? "no area fits even then"
    : `your best match would then come to ${yenSigned(o.bestAfterYen)} a month overall`;
}

export function relaxLimitLabel(o: RelaxOption): string {
  return o.limit === "budget" ? yen(o.newValue) : `${o.newValue} min`;
}

function RelaxFacts({ options }: { options: readonly RelaxOption[] }) {
  return (
    <ul className="mt-3 space-y-1 text-[13px]" data-testid="relax-list">
      {options.map((o) => (
        <li key={`${o.limit}-${o.step}`} className="tnum">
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

/** With `onApply`, the first option that frees any area is the smallest change the engine found, so it is offered first. */
export function RelaxList({
  options,
  onApply,
  disabled,
}: {
  options: readonly RelaxOption[];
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
          <span>Allow up to {relaxLimitLabel(best)}</span>
          <span>+{best.areasGained} areas</span>
        </button>
      )}
      {others.length > 0 && (
        <>
          <p className="mt-3 text-xs text-ink-muted">{best ? "Or" : "Options"}</p>
          <ul className="mt-3 space-y-1 text-[13px]" data-testid="relax-list">
            {others.map((o) => (
              <li key={`${o.limit}-${o.step}`} className="tnum">
                <button
                  type="button"
                  className={`${btn} w-full justify-between text-left`}
                  disabled={disabled || o.areasGained === 0}
                  onClick={() => onApply(o)}
                  title={`Up to ${yen(o.yenGained)} a month gained; ${bestAfter(o)}${o.binding ? "; this is the limiting constraint" : ""}`}
                >
                  <span>Allow up to {relaxLimitLabel(o)}</span>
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

export function Excluded({ excluded }: { excluded: ExcludedSummary }) {
  const keys = (Object.keys(EXCLUDED_LABELS) as (keyof ExcludedSummary)[]).sort(
    (a, b) => excluded[b] - excluded[a],
  );
  const total = keys.reduce((n, k) => n + excluded[k], 0);
  return (
    <div data-testid="excluded" className="mt-2">
      <p className="label-utility text-xs text-ink-muted">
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

type FeatureSource = NonNullable<DataStatus["featureSources"]>[number];

/** Where the figures come from and how old they are, from the same endpoint as the /find page's vintages. */
export function DataSources() {
  const [sources, setSources] = useState<DataStatus["sources"]>([]);
  const [features, setFeatures] = useState<FeatureSource[]>([]);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let active = true;
    getJson<DataStatus>("/v1/data-status")
      .then((status) => {
        if (!active) return;
        setSources(status.sources.filter((s) => s.status === "success"));
        setFeatures(status.featureSources ?? []);
        setStale(status.stale === true);
      })
      .catch(() => undefined); // The footer is informational; hide it when unavailable.
    return () => {
      active = false;
    };
  }, []);
  if (sources.length === 0 && features.length === 0) return null;
  return (
    <details className="mt-6 border-t border-line pt-3 text-xs text-ink-muted">
      <summary className="min-h-11 cursor-pointer leading-[2.75rem]">Sources and data dates</summary>
      {stale && <p className="pb-2">This data may be out of date.</p>}
      {features.length > 0 && (
        <ul className="space-y-1 pb-2" aria-label="Where each figure comes from">
          {features.map((f) => (
            <li key={f.feature} className="flex justify-between gap-3">
              <span>{FEATURE_LABELS[f.feature as FeatureKey] ?? f.feature}</span>
              <span className="tnum text-right">
                {f.source}, {formatSourceDate(f.vintage)}
                {f.confidence ? `, ${f.confidence} confidence` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-1 pb-2">
        {sources.map((s) => (
          <li key={s.source} className="flex justify-between gap-3">
            <span className="font-mono">{s.source}</span>
            <span className="tnum text-right">
              {formatSourceDate(s.sourceUpdatedAt ?? s.importedAt)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
