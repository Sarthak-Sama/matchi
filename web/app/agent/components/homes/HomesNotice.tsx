import type { HomeCard, HomeNearMiss, HomeRanked, HomesView } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import {
  biggestExclusions,
  changeWords,
  joinWords,
  moneyLines,
  placeLine,
  plural,
  silentFacts,
} from "../../lib/homes";
import type { Profile } from "../../lib/types";
import { btn, linkBtn } from "../ui";
import { Commutes } from "./HomeCard";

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

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function CostLine({ stay, label }: { stay: HomeNearMiss["best"]["stays"][number]; label: string }) {
  const money = moneyLines(stay);
  return (
    <span className="tnum block">
      {label}
      <b className="font-semibold">{money.monthly}</b> {money.per}
      {money.monthlyGap && ` (${money.monthlyGap})`},{" "}
      {money.moveIn ? `${money.moveIn} to move in` : "move-in cost not stated"}
      {money.moveIn && money.moveInUnknown > 0 && ` (${money.moveInGap} not stated)`}
    </span>
  );
}

function Advert({ card, label }: { card: HomeCard; label: string }) {
  return (
    <a
      href={card.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1 font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
    >
      {label}
      <ExternalLinkIcon className="size-3" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

const NUMBER_WORDS = ["", "One", "Two", "Three", "Four"];

function NearMiss({
  miss,
  cards,
  profile,
  onAsk,
}: {
  miss: HomeNearMiss;
  cards: Record<string, HomeCard>;
  profile: Profile | undefined;
  onAsk: Ask;
}) {
  const { kind, changes, homesGained, isBetter, best } = miss;
  const card = cards[best.houseId];
  if (!card) return null;
  const words = changes.map((change) => changeWords(change, profile));
  const isFlatsEach = kind === "flats_each";
  const contracts = best.stays.length;
  const count = NUMBER_WORDS[contracts] ?? String(contracts);
  const adverts = [...new Set(best.houseIds)].flatMap((id) => cards[id] ?? []);
  return (
    <li className="py-4 text-[13.5px] leading-relaxed">
      <h4 className="tnum text-base font-semibold">
        {isFlatsEach
          ? `${count} separate flats in one building`
          : `${upperFirst(words.map(({ what }) => what).join(" and "))} would open ${plural(homesGained, "home")}`}
      </h4>
      {isFlatsEach && (
        <p className="text-ink-muted">
          Not one shared flat. Each of you rents your own, so that’s {count.toLowerCase()} contracts
          and nobody has to allow friends to share. {plural(homesGained, "building")}{" "}
          {homesGained === 1 ? "has" : "have"} this.
        </p>
      )}
      {changes.length > 1 && <p className="text-ink-muted">Neither change is enough alone.</p>}
      <p className="mt-2">
        {homesGained > 1 ? "The best of them: " : ""}
        <b className="font-semibold">
          <JaText text={card.name} />
        </b>
        <span className="block text-ink-muted">
          <JaText text={placeLine(card)} />
        </span>
        {best.stays.map((stay, i) => (
          <CostLine
            key={best.roomIds[i]}
            stay={stay}
            label={contracts > 1 ? `${isFlatsEach ? "Flat" : "Room"} ${i + 1}: ` : ""}
          />
        ))}
        <Commutes minutes={best.minutesByAnchor} anchors={profile?.anchors ?? []} />
      </p>
      {isBetter && <p>I think it would suit you better than the homes that fit.</p>}
      {best.gate !== null && <p>Ask if it’s still free. Nobody has confirmed it today.</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {!isFlatsEach && onAsk && (
          <button className={btn} onClick={() => onAsk(words.map(({ ask }) => ask).join(" "))}>
            Search with {changes.length > 1 ? "these changes" : "this change"}
          </button>
        )}
        {adverts.map((advert, i) => (
          <Advert
            key={advert.houseId}
            card={advert}
            label={
              adverts.length > 1
                ? `Flat ${i + 1} on ${advert.sourceName}`
                : `Open on ${advert.sourceName}`
            }
          />
        ))}
      </div>
    </li>
  );
}

export function NearMisses({
  homes,
  profile,
  onAsk,
}: {
  homes: HomesView;
  profile: Profile | undefined;
  onAsk: Ask;
}) {
  const misses = homes.nearMisses ?? [];
  if (misses.length === 0) return null;
  return (
    <section aria-label="Just outside what you asked for" className="mt-8">
      <h3 className="text-xl font-semibold tracking-tight">Just outside what you asked for</h3>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {misses.map((miss) => (
          <NearMiss
            key={miss.kind + miss.changes.map(({ limit, fact }) => `${limit}${fact ?? ""}`).join()}
            miss={miss}
            cards={homes.cards}
            profile={profile}
            onAsk={onAsk}
          />
        ))}
      </ul>
    </section>
  );
}

const ONE_SEX = [
  { rule: "women_only", who: "women", leaveOut: "Leave out women-only homes." },
  { rule: "men_only", who: "men", leaveOut: "Leave out men-only homes." },
] as const;

/** Picks only one sex may rent, while the person hasn't said whether that suits them. */
export function ForOneSexOnly({
  picks,
  cards,
  onAsk,
}: {
  picks: readonly HomeRanked[];
  cards: Record<string, HomeCard>;
  onAsk: Ask;
}) {
  return ONE_SEX.map(({ rule, who, leaveOut }) => {
    const names = picks
      .filter((home) => home.asks.includes(rule))
      .flatMap((home) => cards[home.houseId]?.name ?? []);
    if (names.length === 0) return null;
    const isAll = names.length > 1 && names.length === picks.length;
    const whom = isAll
      ? "These are all"
      : `${joinWords(names)} ${names.length === 1 ? "is" : "are"}`;
    return (
      <div
        key={rule}
        className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-y border-line py-2 text-sm"
      >
        <p>
          {whom} for {who} only.
        </p>
        {onAsk && (
          <button className={btn} onClick={() => onAsk(leaveOut)}>
            Leave {names.length === 1 ? "it" : "them"} out
          </button>
        )}
      </div>
    );
  });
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
  const { excluded } = homes.recommendation;
  const left = biggestExclusions({ ...excluded, home_type: 0, closed: 0 });
  const ofKind = homes.coverage.homes - excluded.home_type;
  return (
    <div className="mt-5 border-y border-line py-5">
      <p className="font-serif text-2xl">No home fits every limit.</p>
      <p className="mt-2 text-sm text-ink-muted">
        I compared {plural(homes.coverage.homes, "home")} from{" "}
        {plural(homes.coverage.sites, "site")}.
        {excluded.home_type > 0 &&
          ` ${ofKind.toLocaleString("en-US")} ${ofKind === 1 ? "is" : "are"} the kind you asked for.`}
        {left.length > 0 && " Most of those were left out for these reasons:"}
      </p>
      <ReasonList reasons={left} />
      <div className="mt-4 flex flex-wrap gap-2">
        {!homes.nearMisses?.length && <AskWhatOpens onAsk={onAsk} />}
        <button className={btn} onClick={onDetails}>
          Edit details
        </button>
      </div>
    </div>
  );
}

function ReasonList({ reasons }: { reasons: ReturnType<typeof biggestExclusions> }) {
  return (
    <dl className="tnum mt-3 divide-y divide-line border-y border-line text-sm">
      {reasons.map(({ why, homes }) => (
        <div key={why} className="flex justify-between gap-4 py-2">
          <dt className="first-letter:uppercase">{why}</dt>
          <dd className="font-semibold">{homes.toLocaleString("en-US")}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Every reason homes were left out, for the search controls. */
export function HomesLeftOut({ homes }: { homes: HomesView }) {
  const reasons = biggestExclusions({ ...homes.recommendation.excluded, closed: 0 }, Infinity);
  const total = reasons.reduce((sum, reason) => sum + reason.homes, 0);
  if (total === 0) return <p>No homes were left out.</p>;
  return (
    <div className="mt-2" data-testid="excluded">
      <p className="tnum text-xl font-semibold tracking-tight">{plural(total, "home")} left out</p>
      <p className="mt-1 text-ink-muted">Each is counted once, under the first reason it met.</p>
      <ReasonList reasons={reasons} />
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
          {!homes.nearMisses?.length && <AskWhatOpens onAsk={onAsk} />}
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

/** Under the last message, when the list beside it has moved on and no longer leads with what it says. */
export function PicksMoved({ homes }: { homes: HomesView }) {
  const [first] = homes.recommendation.shortlist;
  const card = first && homes.cards[first.houseId];
  if (!homes.picksTold || !first || !card) return null;
  const isStillFirst = homes.picksTold[0] === first.houseId;
  return (
    <p role="status" className="border-l-2 border-line-strong pl-3 text-sm">
      My picks changed after my last message. <JaText text={card.name} />{" "}
      {isStillFirst ? "is still first." : "comes first now."}
    </p>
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
