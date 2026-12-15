"use client";
import { useSyncExternalStore } from "react";
import { motion } from "motion/react";
import type { ShortlistItem } from "../lib/types";
import { areaName } from "../lib/evidence";

const key = "matchi-saved-places-v1";
type Stamp = { id: string; name: string; ja: string };
function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(key, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(key, update);
  };
}
function read() {
  try {
    return localStorage.getItem(key) || "[]";
  } catch {
    return "[]";
  }
}
function parse(raw: string): Stamp[] {
  try {
    const items: unknown = JSON.parse(raw);
    return Array.isArray(items)
      ? items.filter(
          (item) =>
            typeof item?.id === "string" &&
            typeof item.name === "string" &&
            typeof item.ja === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function StationStamps({ area }: { area?: ShortlistItem }) {
  const saved = parse(useSyncExternalStore(subscribe, read, () => "[]"));
  const current = area && saved.some((place) => place.id === area.localityId);
  function save(items: Stamp[]) {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      window.dispatchEvent(new Event(key));
    } catch {
      window.alert("Couldn’t save this change. Check browser storage permissions.");
    }
  }
  if (!area && !saved.length) return null;
  return (
    <div className="my-3">
      {area && (
        <button
          aria-pressed={current}
          className="choice"
          onClick={() =>
            save(
              current
                ? saved.filter((place) => place.id !== area.localityId)
                : [{ id: area.localityId, name: areaName(area), ja: area.nameJa }, ...saved],
            )
          }
        >
          {current ? "✓ Saved on this device" : "Save on this device"}
        </button>
      )}
      {saved.length > 0 && (
        <details className="mt-2" open={!!current}>
          <summary className="cursor-pointer py-3 text-sm font-semibold">
            Saved places on this device ({saved.length})
          </summary>
          <ul className="flex flex-wrap gap-4">
            {saved.map((place) => (
              <motion.li
                key={place.id}
                initial={{ scale: 1.09, opacity: 0.4 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.25 }}
                className="text-center"
              >
                <div className="grid min-h-20 min-w-24 content-center rounded-xl border-4 border-double border-current px-3 text-vermilion-deep">
                  <span lang="ja" className="border-b border-current text-xl font-bold">
                    {place.ja}
                  </span>
                  <span className="pt-1 font-mono text-xs">{place.name}</span>
                </div>
                <button
                  className="min-h-11 text-xs underline"
                  aria-label={"Remove " + place.name + " from saved places"}
                  onClick={() => save(saved.filter((item) => item.id !== place.id))}
                >
                  Remove
                </button>
              </motion.li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
