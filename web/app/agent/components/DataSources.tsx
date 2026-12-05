"use client";
import { useEffect, useState } from "react";
import type { DataStatus } from "@tokyo/shared";
import { getJson } from "../../../lib/api";
import { formatSourceDate } from "../../../lib/format";
import { FEATURE_LABELS, type FeatureKey } from "../lib/types";

type FeatureSource = NonNullable<DataStatus["featureSources"]>[number];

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
    <details className="mt-6 border-t border-line pt-3 text-[11px] text-ink-muted">
      <summary className="min-h-11 cursor-pointer leading-[2.75rem]">
        Sources and data dates
      </summary>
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
