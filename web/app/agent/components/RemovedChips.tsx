import { describeEvidence, type NameOf } from "../lib/evidence";
import type { LoggedEvidence } from "../lib/types";
import { btn } from "./ui";

export function RemovedChips({
  removed,
  names,
  busy,
  onPutBack,
}: {
  removed: readonly LoggedEvidence[];
  names: NameOf;
  busy: boolean;
  onPutBack: (item: LoggedEvidence) => void;
}) {
  return (
    <section className="mt-6">
      <h3 className="font-serif text-xl">Removed from your brief</h3>
      <ul data-testid="removed-chips" className="mt-3 space-y-2">
        {removed.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-3 border-b border-line py-2 text-xs"
          >
            <span className="line-through">{item.quote ?? describeEvidence(item, names)}</span>
            <button className={`${btn} shrink-0`} disabled={busy} onClick={() => onPutBack(item)}>
              Put back
            </button>
          </li>
        ))}
      </ul>
      {!removed.length && <p className="text-xs text-ink-muted">Nothing removed.</p>}
    </section>
  );
}
