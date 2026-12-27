import {
  FACTS,
  FEE_KEYS,
  type Fee,
  type FactKey,
  type FeeKey,
  type HomeCard,
  type HomeCardPatch,
  type HomeChange,
  type HomeExclusion,
  type HomeRanked,
  type HomeSort,
  type HomeTerm,
  type HomesView,
  type Reason,
  type StayCost,
  type StayCostLine,
  type Wish,
} from "@tokyo/shared";
import { yen } from "./format";
import type { Anchor, LoggedEvidence, Profile } from "./types";

export const HOMES_PER_PAGE = 20;
export const TOKYO = "Asia/Tokyo";

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function joinWords(words: readonly string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

// Order

export function homeOrder(homes: HomesView): string[] {
  const picks = homes.recommendation.shortlist.map((home) => home.houseId);
  return [...picks, ...homes.rows.map((home) => home.houseId).filter((id) => !picks.includes(id))];
}

export function sameHomeOrder(a: HomesView, b: HomesView): boolean {
  return homeOrder(a).join("|") === homeOrder(b).join("|");
}

// New facts land on the page; the homes stay where the person last saw them.
export function keepHomeOrder(shown: HomesView, next: HomesView): HomesView {
  const { shortlist, total } = shown.recommendation;
  return {
    ...next,
    recommendation: { ...next.recommendation, shortlist, total },
    rows: shown.rows,
    cards: { ...shown.cards, ...next.cards },
  };
}

// New facts on the homes already shown. One the page doesn't know yet waits for the next list.
export function patchCards(homes: HomesView, patches: readonly HomeCardPatch[]): HomesView {
  const cards = { ...homes.cards };
  for (const patch of patches) {
    const card = { ...cards[patch.houseId], ...patch };
    if ("name" in card) cards[patch.houseId] = card as HomeCard;
  }
  return { ...homes, cards };
}

export function describeHomeChange(previous: HomesView, next: HomesView): string {
  const name = (id: string) => next.cards[id]?.name ?? previous.cards[id]?.name ?? "another home";
  const [before, after] = [previous, next].map((view) =>
    view.recommendation.shortlist.map((home) => home.houseId),
  ) as [string[], string[]];
  if (after.length === 0) return "No homes fit now.";
  const parts: string[] = [];
  if (before[0] !== after[0]) parts.push(`New #1: ${name(after[0]!)}.`);
  const entered = after.slice(1).filter((id) => !before.includes(id));
  if (entered.length > 0) parts.push(`Now in your top picks: ${joinWords(entered.map(name))}.`);
  return parts.join(" ") || "Homes further down changed places.";
}

// Time

const dayKey = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: TOKYO });

function daysSince(iso: string, now: number): number {
  const day = iso.length === 10 ? iso : dayKey(new Date(iso));
  return Math.round((Date.parse(dayKey(new Date(now))) - Date.parse(day)) / 86_400_000);
}

export function dayAgo(iso: string, now: number): string {
  const days = daysSince(iso, now);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function timeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  return dayAgo(iso, now);
}

export function clockTime(at: string | number): string {
  return new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TOKYO,
  });
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: TOKYO,
  });
}

// Who says the home is there

export function confirmedLine(card: HomeCard, now: number): string {
  const { by, how, at } = card.confirmed;
  if (how === "reported_gone") return `Reported gone${at ? ` ${dayAgo(at, now)}` : ""}`;
  if (card.status === "just_closed")
    return `No longer free on ${by}${at ? `, checked ${timeAgo(at, now)}` : ""}`;
  switch (how) {
    case "owner_page": {
      const checked = at ? `, checked ${timeAgo(at, now)}` : "";
      return card.status === "soon" ? `Listed on ${by}${checked}` : `Free on ${by}${checked}`;
    }
    case "agent_advert":
      return `${by} advertises it${at ? `, updated ${dayAgo(at, now)}` : ""}. Ask if it’s still free`;
    case "you_opened":
      return at ? `On ${by} when you opened it at ${clockTime(at)}` : `On ${by} when you opened it`;
    case "told_by_you":
      return at
        ? `From your screenshot at ${clockTime(at)}, with the figures you confirmed`
        : "From your screenshot, with the figures you confirmed";
    case "portal_only":
      return `${by} says it’s free. I couldn’t check with the owner`;
    case "stale":
      return at
        ? `Last seen ${dayAgo(at, now)}. I couldn’t check it today`
        : "I couldn’t check it today";
  }
}

export const CONFIRMED_MARKS: Record<HomeCard["confirmed"]["how"], string> = {
  owner_page: "Owner’s page",
  agent_advert: "Agent’s advert",
  you_opened: "Opened by you",
  told_by_you: "Told by you",
  portal_only: "Portal only",
  reported_gone: "Reported gone",
  stale: "Not checked today",
};

export function gateLine(home: HomeRanked): string | null {
  switch (home.gate) {
    case "portal_only":
    case "unchecked":
      return `If it’s still free, this would be your #${home.rank}`;
    case "bait":
      return "The rent is unusually low. Ask why before you go";
    case "reported_gone":
      return "Reported gone. I’ve moved it down until a check passes";
    case null:
      return null;
  }
}

const isOldAdvert = (home: HomeRanked, card: HomeCard): boolean =>
  home.gate === "unchecked" && card.confirmed.how === "portal_only";

export function rowMark(home: HomeRanked, card: HomeCard): string {
  return isOldAdvert(home, card) ? "Older advert" : CONFIRMED_MARKS[card.confirmed.how];
}

function doubtLine(home: HomeRanked, card: HomeCard, now: number): string {
  if (isOldAdvert(home, card)) return "The advert shows no update in the last 7 days";
  if (home.gate === "portal_only")
    return `Only ${card.confirmed.by} says it’s free, and I couldn’t check with the owner`;
  if (card.confirmed.how === "stale") return confirmedLine(card, now);
  return "I couldn’t confirm it’s still free";
}

// A row has no room for who confirmed the home, so its line says why it isn't a pick as well.
export function rowGateLine(home: HomeRanked, card: HomeCard, now: number): string | null {
  const line = gateLine(home);
  if (home.gate !== "portal_only" && home.gate !== "unchecked") return line;
  return `${doubtLine(home, card, now)}. ${line}`;
}

// The home itself

export const HOME_TYPES: Record<HomeCard["homeType"], string> = {
  share_house: "Share house",
  apartment: "Apartment",
  house: "House",
};

export function kindLine(card: HomeCard): string {
  const inShareHouse =
    card.homeType === "share_house"
      ? { private: "Private room", shared: "Shared room", dorm: "Dorm bed", unit: "Whole unit" }[
          card.roomType
        ]
      : null;
  return [
    HOME_TYPES[card.homeType],
    inShareHouse && lowerFirst(inShareHouse),
    card.layout,
    card.sizeSqm && `${card.sizeSqm} m²`,
    card.floor && `floor ${card.floor}`,
    card.yearBuilt && `built ${card.yearBuilt}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function placeLine(card: HomeCard): string {
  const station = card.stationName && `${card.stationName.replace(/\s+Station$/i, "")} Station`;
  const walk = station && card.walkMinutes !== null && `${card.walkMinutes} min walk to ${station}`;
  return [card.areaName, walk || station].filter(Boolean).join(" · ") || "Location not stated";
}

export function photoAlt(card: HomeCard): string {
  const looks = card.looks.slice(0, 3).map((look) => look.word);
  return [`Photo of ${card.name}`, ...looks].join(", ");
}

export function commutes(
  minutes: Record<string, number | null>,
  anchors: readonly Anchor[],
): { id: string; label: string; minutes: number | null }[] {
  return anchors.map(({ id, label }) => {
    const known = minutes[id];
    return { id, label, minutes: known === undefined || known === null ? null : Math.round(known) };
  });
}

// Money

const FEE_NAMES: Record<FeeKey, { en: string; ja: string }> = {
  common: { en: "Common fee", ja: "管理費・共益費" },
  utilities: { en: "Utilities", ja: "光熱費" },
  deposit: { en: "Deposit", ja: "敷金" },
  key_money: { en: "Key money", ja: "礼金" },
  agency: { en: "Agency fee", ja: "仲介手数料" },
  guarantor: { en: "Guarantor company", ja: "保証会社の費用" },
  cleaning: { en: "Cleaning fee", ja: "清掃費" },
  contract: { en: "Contract fee", ja: "契約事務手数料" },
  renewal: { en: "Renewal fee", ja: "更新料" },
};

export function costName(item: StayCostLine["item"]): string {
  if (item === "rent") return "Rent";
  if (item === "furniture") return "Furniture";
  if (item === "early_exit") return "Leaving early";
  return FEE_NAMES[item].en;
}

export function feeAmount(fee: Fee | undefined): string {
  if (fee?.state === "known") return yen(fee.yen);
  return fee?.state === "zero" ? "None" : "Not stated";
}

const MONTHLY_FEES: readonly FeeKey[] = ["common", "utilities"];

function unknownNames(keys: readonly FeeKey[]): string {
  return joinWords(keys.map((key) => lowerFirst(FEE_NAMES[key].en)));
}

export interface MoneyLines {
  monthly: string;
  monthlyGap: string | null;
  moveIn: string | null;
  moveInUnknown: number;
  moveInGap: string;
  overStay: string;
  each: string | null;
}

export function moneyLines(stay: StayCost): MoneyLines {
  const monthlyGaps = stay.unknown.filter((key) => MONTHLY_FEES.includes(key));
  const moveInGaps = stay.unknown.filter((key) => !MONTHLY_FEES.includes(key) && key !== "renewal");
  const nothingKnown = stay.cashKnownYen === 0 && moveInGaps.length > 0;
  return {
    monthly: yen(stay.monthlyYen),
    monthlyGap: monthlyGaps.length > 0 ? `+ ${unknownNames(monthlyGaps)}, not stated` : null,
    moveIn: nothingKnown ? null : yen(stay.cashKnownYen),
    moveInUnknown: moveInGaps.length,
    moveInGap: unknownNames(moveInGaps),
    overStay: `${yen(stay.perMonthOverStayYen)} a month over ${plural(stay.months, "month")}`,
    each: stay.sharedBy > 1 ? `Each of ${stay.sharedBy} people pays` : null,
  };
}

export function unknownFeeLine(keys: readonly FeeKey[]): string {
  return keys.length === 0 ? "" : `Not stated: ${unknownNames(keys)}`;
}

export interface SumLine {
  label: string;
  yen: number;
  note: string | null;
}

export function staySum(stay: StayCost): { lines: SumLine[]; back: SumLine[]; total: number } {
  const toLine = (line: StayCostLine): SumLine => {
    const monthly = line.when === "monthly";
    const notes = [
      monthly && `${yen(line.yen)} × ${stay.months}`,
      line.when === "move_out" && "when you leave",
      line.when === "later" && "during your stay",
      line.estimated && "my estimate",
    ].filter(Boolean);
    return {
      label: costName(line.item),
      yen: monthly ? line.yen * stay.months : line.yen,
      note: notes.join(", ") || null,
    };
  };
  return {
    lines: stay.lines.filter((line) => !line.comesBack).map(toLine),
    back: stay.lines.filter((line) => line.comesBack).map(toLine),
    total: stay.perMonthOverStayYen * stay.months,
  };
}

export function advertsLine(home: HomeRanked): string | null {
  const others = [...home.alsoAt].sort((a, b) => a.stayYen - b.stayYen);
  const nearest = others[0];
  if (!nearest) return null;
  const saved = Math.round(nearest.stayYen - home.stay.perMonthOverStayYen);
  const count = others.length + 1;
  if (saved > 0)
    return `Cheapest of ${count} adverts. ${yen(saved)} a month less than on ${nearest.by}`;
  return `${count} adverts for this home`;
}

// Why

const TERM_WORDS: Record<HomeTerm, [better: string, worse: string]> = {
  money: ["Lower monthly cost", "Higher monthly cost"],
  once: ["Less to pay up front", "More to pay up front"],
  fair_price: ["Well priced for what it is", "Priced high for what it is"],
  commute: ["Shorter commute", "Longer commute"],
  walk: ["Closer to the station", "Farther from the station"],
  area: ["An area that suits you", "An area that suits you less"],
  taste: ["Closer to the look you want", "Farther from the look you want"],
  condition: ["In better condition", "More worn"],
  room_size: ["More space", "Less space"],
  own_facilities: ["More of your own bath and kitchen", "Less of your own bath and kitchen"],
  shared_space: ["Better shared spaces", "Weaker shared spaces"],
  wishes: ["More of what you asked for", "Less of what you asked for"],
};

const LEARNING_STYLE = "I’m still learning your style";
const SMALLEST_REASON_YEN = 100;

function reasonLine(
  reason: Reason | null,
  better: boolean,
  learning: boolean,
  nameOf: (houseId: string) => string | undefined,
): string | null {
  if (!reason || Math.abs(reason.yen) < SMALLEST_REASON_YEN) return null;
  if (reason.term === "taste" && learning) return `${LEARNING_STYLE}.`;
  const words = TERM_WORDS[reason.term][better ? 0 : 1];
  const other =
    reason.against === null ? "a typical match" : (nameOf(reason.against) ?? "the next home");
  const size = `about ${yen(Math.round(Math.abs(reason.yen) / 100) * 100)} a month`;
  const worth = better ? `Worth ${size} to you` : `Counts ${size} against it`;
  return `${words}. ${worth}, compared with ${other}.`;
}

export function reasonsFor(
  home: HomeRanked,
  learning: boolean,
  nameOf: (houseId: string) => string | undefined,
): { strongest: string | null; compromise: string | null } {
  return {
    strongest: reasonLine(home.strongest, true, learning, nameOf),
    compromise: reasonLine(home.compromise, false, learning, nameOf),
  };
}

export function shortReason(home: HomeRanked, learning: boolean): string | null {
  const reason = home.strongest ?? home.compromise;
  if (!reason) return null;
  if (reason.term === "taste" && learning) return LEARNING_STYLE;
  return TERM_WORDS[reason.term][home.strongest ? 0 : 1];
}

export function nearLine(home: HomeRanked): string {
  const percent = Math.round(home.pNear * 100);
  let chance = `${percent}%`;
  if (percent >= 100) chance = "More than 99%";
  if (percent < 1) chance = "Less than 1%";
  return `${chance} likely to be within ${yen(home.nearYen)} a month of the best home I know of.`;
}

export function wishLabel(wish: Pick<Wish, "fact"> & Partial<Wish>): string {
  const { label, kind } = FACTS[wish.fact];
  if (kind !== "number") return label;
  const range = [
    wish.min !== undefined && `from ${wish.min}`,
    wish.max !== undefined && `up to ${wish.max}`,
  ].filter(Boolean);
  return [label, ...range].join(" ");
}

export function filterableWishes(profile: Profile | undefined): Wish[] {
  return (profile?.home?.wishes ?? []).filter((wish) => wish.strength !== "avoid");
}

// Asking

const ASK_WORDS: Record<string, { en: string; ja: string }> = {
  availability: { en: "Is it still free?", ja: "まだ空いていますか。" },
  friends_may_share: {
    en: "May friends share it?",
    ja: "友人同士での入居（ルームシェア）は可能ですか。",
  },
  own_doors: {
    en: "Can you reach each bedroom without crossing another?",
    ja: "それぞれの寝室に、ほかの寝室を通らずに入れますか。",
  },
  deposit: { en: "How much is the deposit?", ja: "敷金はいくらですか。" },
  ground_or_lift: {
    en: "Is it on the ground floor, or is there a lift?",
    ja: "お部屋は1階ですか。2階以上の場合、エレベーターはありますか。",
  },
  size_sqm: { en: "How big is it in m²?", ja: "専有面積を教えてください。" },
  bedrooms: { en: "How many bedrooms does it have?", ja: "寝室はいくつありますか。" },
  floor: { en: "Which floor is it on?", ja: "何階のお部屋ですか。" },
  built_year: { en: "When was it built?", ja: "築年を教えてください。" },
  walk_minutes: { en: "How far is the station on foot?", ja: "駅から徒歩何分ですか。" },
  min_age: { en: "Is there a youngest age?", ja: "入居の年齢制限（下限）はありますか。" },
  max_age: { en: "Is there an oldest age?", ja: "入居の年齢制限（上限）はありますか。" },
};

function askWords(ask: HomeRanked["asks"][number]): { en: string; ja: string } {
  const known = ASK_WORDS[ask];
  if (known) return known;
  const { label, yes } = FACTS[ask as FactKey];
  return { en: `${label}?`, ja: `「${yes[0]}」に当てはまりますか。` };
}

export function questionFor(home: HomeRanked, card: HomeCard): { en: string; ja: string } {
  const asks = [...new Set<HomeRanked["asks"][number]>(["availability", ...home.asks])];
  const unknown = home.stay.unknown.filter(
    (key) => !(key === "deposit" && asks.includes("deposit")),
  );
  const lines = asks.map(askWords);
  if (unknown.length > 0)
    lines.push({
      en: `How much are these: ${unknownNames(unknown)}?`,
      ja: `次の費用を教えてください：${unknown.map((key) => FEE_NAMES[key].ja).join("、")}。`,
    });
  if (!card.hasInsidePhoto)
    lines.push({
      en: "Could you send photos of the inside?",
      ja: "室内の写真を送っていただけますか。",
    });
  const list = (language: "en" | "ja") =>
    lines.map((line) => `${language === "ja" ? "・" : "- "}${line[language]}`).join("\n");
  return {
    en: `Hello. I have some questions about ${card.name}.\n${list("en")}\n${card.sourceUrl}\nThank you.`,
    ja: `お世話になっております。「${card.nameJa ?? card.name}」について質問があります。\n${list("ja")}\n${card.sourceUrl}\nよろしくお願いいたします。`,
  };
}

// What was left out

const EXCLUSION_WORDS: Record<HomeExclusion, string> = {
  home_type: "another kind of home",
  place: "outside the places you named",
  must: "missing something you must have",
  house_rule: "house rules that don’t allow your stay",
  move_in_date: "not free by your date",
  stay_length: "can’t be rented for that long",
  budget: "over your budget",
  move_in_budget: "too much to pay up front",
  deposit: "deposit too high",
  key_money: "key money too high",
  commute_cap: "too long a commute",
  not_enough_rooms: "not enough free rooms",
  walk_through: "one bedroom leads through another",
  layout: "not the layout you asked for",
  too_small: "too small for everyone",
  no_price: "no price stated",
  closed: "no longer free",
};

export function biggestExclusions(
  excluded: Record<HomeExclusion, number>,
  count = 4,
): { why: string; homes: number }[] {
  return (Object.entries(excluded) as [HomeExclusion, number][])
    .filter(([, homes]) => homes > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([why, homes]) => ({ why: EXCLUSION_WORDS[why], homes }));
}

// Near misses

const placesNamed = (profile: Profile | undefined): string =>
  (profile?.home?.places ?? []).map(({ name }) => name).join(" or ") || "the places you named";

// What would have to change, as the page says it and as the person would ask for it.
export function changeWords(
  change: HomeChange,
  profile: Profile | undefined,
): { what: string; ask: string } {
  const { limit, from, newValue } = change;
  const value = newValue ?? 0;
  const more = value - (from ?? 0);
  const party = profile?.home?.party;
  const each = party && party.people > 1 && party.moneyIs === "each" ? " each" : "";
  const to = profile?.anchors.find(({ id }) => id === change.anchorId)?.label ?? "there";
  switch (limit) {
    case "budget":
      return {
        what: `${yen(more)} more a month${each}`,
        ask: `I can pay up to ${yen(value)} a month${each}.`,
      };
    case "move_in_budget":
      return {
        what: `${yen(more)} more to move in${each}`,
        ask: `I can pay up to ${yen(value)}${each} to move in.`,
      };
    case "commute_cap":
      return {
        what: `${plural(more, "more minute")} to ${to}`,
        ask: `I can travel up to ${value} minutes to ${to}.`,
      };
    case "place":
      return newValue === null
        ? { what: "looking outside the places you named", ask: "Look outside the places I named." }
        : {
            what: `looking up to ${newValue} km from ${placesNamed(profile)}`,
            ask: `Look up to ${newValue} km from ${placesNamed(profile)}.`,
          };
    case "deposit":
      return { what: "paying a larger deposit", ask: "I don’t mind how much the deposit is." };
    case "key_money":
      return { what: "paying more key money", ask: "I don’t mind how much the key money is." };
    case "layout":
      return { what: "taking another layout", ask: "Any layout is fine." };
    case "must": {
      const label = change.fact ? lowerFirst(FACTS[change.fact].label) : "one must";
      return { what: `doing without “${label}”`, ask: `I can do without “${label}”.` };
    }
  }
}

export function silentFacts(silent: Partial<Record<FactKey, number>>) {
  return (Object.entries(silent) as [FactKey, number][])
    .filter(([, homes]) => homes > 0)
    .map(([fact, homes]) => ({ fact, homes, label: lowerFirst(FACTS[fact].label) }));
}

export const SORT_LABELS: Record<HomeSort, string> = {
  best: "Best for you",
  monthly: "Monthly cost",
  move_in: "Cost to move in",
  commute: "Commute",
  size: "Size",
  newest: "Newest",
};

export const HOME_SORTS = Object.keys(SORT_LABELS) as HomeSort[];

// What the person already said about a home

type HomeEvidenceItem = Extract<LoggedEvidence, { type: "choose_home" | "reject_home" }>;

export function verdictOn(
  evidence: readonly LoggedEvidence[],
  houseId: string,
): HomeEvidenceItem | undefined {
  return [...evidence]
    .reverse()
    .find(
      (item): item is HomeEvidenceItem =>
        (item.type === "choose_home" && item.chosen.house === houseId) ||
        (item.type === "reject_home" && item.home.house === houseId),
    );
}

export function isHomeEvidence(item: LoggedEvidence): boolean {
  return ["choose_home", "reject_home", "pick_style", "style_word"].includes(item.type);
}

export const ALL_FEES = FEE_KEYS.map((key) => ({ key, name: FEE_NAMES[key].en }));
