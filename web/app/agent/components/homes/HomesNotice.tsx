import type { HomesView } from "@tokyo/shared";
import { biggestExclusions, plural, silentFacts } from "../../lib/homes";
import type { Profile } from "../../lib/types";
import { btn, linkBtn } from "../ui";

const FEW_HOMES = 10;
const ASK_WHAT_OPENS = "What one change would open up more homes?";

type Ask = ((text: string) => void) | null;

function AskWhatOpens({ onAsk }: { onAsk: Ask }) {
  if (!onAsk) return null;
  return (
    <button className={btn} onClick={() => onAsk(ASK_WHAT_OPENS)}>
      Ask what one change would open
    </button>
  );
}

export function NothingFits({
  homes,
  onAsk,
  onDetails,
}: {
  homes: HomesView;
  onAsk: Ask;
  onDetails: () => void;
}) {
  if (homes.coverage.homes === 0)
    return (
      <div className="mt-5 border-y border-line py-5">
        <p className="font-serif text-2xl">I can’t see homes here yet.</p>
        <p className="mt-2 text-sm text-ink-muted">
          Try a nearby area, or a wider commute limit, and I’ll look again.
        </p>
        <button className={`${btn} mt-4`} onClick={onDetails}>
          Edit details
        </button>
      </div>
    );
  const left = biggestExclusions(homes.recommendation.excluded);
  return (
    <div className="mt-5 border-y border-line py-5">
      <p className="font-serif text-2xl">No home fits every limit.</p>
      <p className="mt-2 text-sm text-ink-muted">
        I compared {plural(homes.coverage.homes, "home")} from{" "}
        {plural(homes.coverage.sites, "site")}. Most were left out for these reasons:
      </p>
      <dl className="tnum mt-3 divide-y divide-line border-y border-line text-sm">
        {left.map(({ why, homes: count }) => (
          <div key={why} className="flex justify-between gap-4 py-2">
            <dt className="first-letter:uppercase">{why}</dt>
            <dd className="font-semibold">{count.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <AskWhatOpens onAsk={onAsk} />
        <button className={btn} onClick={onDetails}>
          Edit details
        </button>
      </div>
    </div>
  );
}

export function LeftOut({
  homes,
  profile,
  onAsk,
}: {
  homes: HomesView;
  profile: Profile | undefined;
  onAsk: Ask;
}) {
  const { silent, excluded, total } = homes.recommendation;
  const notes: { key: string; text: string; action: string; ask: string }[] = silentFacts(
    silent,
  ).map(({ fact, homes: count, label }) => ({
    key: fact,
    text: `${plural(count, "advert")} ${count === 1 ? "doesn’t" : "don’t"} mention “${label}”, so I left ${count === 1 ? "it" : "them"} out.`,
    action: "Show them",
    ask: `Also show me homes whose adverts don’t mention “${label}”.`,
  }));
  if (excluded.walk_through > 0)
    notes.push({
      key: "walk_through",
      text: `${plural(excluded.walk_through, "home")} left out: one bedroom leads through the other.`,
      action: "I don’t mind that",
      ask: "I don’t mind if one bedroom leads through the other.",
    });
  const wishes = profile?.home?.openWishes ?? [];
  const few = total > 0 && total < FEW_HOMES;
  if (notes.length + wishes.length === 0 && !few) return null;
  return (
    <section aria-label="What I left out or couldn’t check" className="mt-6 space-y-2 text-sm">
      {few && (
        <div className="space-y-2">
          <p>Only {plural(total, "home")} fit.</p>
          <AskWhatOpens onAsk={onAsk} />
        </div>
      )}
      {notes.map(({ key, text, action, ask }) => (
        <p key={key}>
          {text}{" "}
          {onAsk && (
            <button className={`${linkBtn} min-h-11 text-sm`} onClick={() => onAsk(ask)}>
              {action}
            </button>
          )}
        </p>
      ))}
      {wishes.map((wish) => (
        <p key={wish}>Adverts don’t say anything about “{wish}”, so ask before you go.</p>
      ))}
    </section>
  );
}

export function OrderChanged({
  newHomes,
  disabled,
  onUpdate,
}: {
  newHomes: number;
  disabled: boolean;
  onUpdate: () => void;
}) {
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-xl border border-line-strong bg-warning px-4 py-1 text-sm"
    >
      <p className="tnum">{newHomes > 0 ? `${plural(newHomes, "new home")}.` : "Order changed."}</p>
      <button
        className="min-h-11 font-semibold underline underline-offset-4"
        disabled={disabled}
        onClick={onUpdate}
      >
        Update list
      </button>
    </div>
  );
}

export function HomesLoading({ step }: { step: string | null }) {
  return (
    <div className="mt-6 space-y-4" role="status">
      <p className="text-sm">{step ?? "Comparing every home that fits…"}</p>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden className="space-y-3 rounded-2xl border border-line p-4">
          <div className="skeleton aspect-[16/9] rounded-xl" />
          <div className="skeleton h-6 w-2/3" />
          <div className="skeleton h-16" />
          <div className="skeleton h-28" />
        </div>
      ))}
    </div>
  );
}
