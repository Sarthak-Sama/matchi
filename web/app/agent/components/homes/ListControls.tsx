import type { HomeSort, Wish } from "@tokyo/shared";
import { HOME_SORTS, SORT_LABELS, wishLabel } from "../../lib/homes";
import type { HomeListState } from "../../lib/useHomes";

export function ListControls({ list, wishes }: { list: HomeListState; wishes: readonly Wish[] }) {
  const chips = [
    ...wishes.map((wish) => ({ key: wish.fact, label: wishLabel(wish) })),
    { key: "confirmed_today" as const, label: "Checked today" },
  ];
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-3 text-sm">
        Sort by
        <select
          value={list.sort}
          onChange={(e) => list.setSort(e.target.value as HomeSort)}
          className="field-control min-h-11 min-w-0 flex-1 px-3 text-base sm:text-sm"
        >
          {HOME_SORTS.map((sort) => (
            <option key={sort} value={sort}>
              {SORT_LABELS[sort]}
            </option>
          ))}
        </select>
      </label>
      <div role="group" aria-label="Show only homes with" className="flex flex-wrap gap-2">
        {chips.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className="choice"
            aria-pressed={list.only.includes(key)}
            onClick={() => list.toggleOnly(key)}
          >
            {list.only.includes(key) && <span aria-hidden>✓ </span>}
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
