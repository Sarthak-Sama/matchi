import { FACTS, FACT_KEYS, FEE_KEYS } from "@tokyo/shared";
import type {
  FactKey,
  FeeKey,
  Fees,
  HomeCard,
  HomeChange,
  HomeDetail,
  HomeExclusion,
  HomeKind,
  HomeNearMiss,
  HomeQuestion,
  HomeRanked,
  HomeRelaxOption,
  HomeTerm,
  HomeWants,
  HomeWhyNot,
  HomesView,
  LoggedEvidence,
  Profile,
  Reason,
  StayCost,
  TasteView,
  Wish,
} from "@tokyo/shared";

import { optionalFields, toPercent } from "./tool-format.js";

const TOKYO = "Asia/Tokyo";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const NAME_CHARS = 60;
const SMALLEST_REASON_YEN = 100;
const LEFT_OUT_SHOWN = 5;
const WAITING_SHOWN = 2;

export const FEE_WORDS: Record<FeeKey, string> = {
  common: "common fee",
  utilities: "utilities",
  deposit: "deposit",
  key_money: "key money",
  agency: "agency fee",
  guarantor: "guarantor company fee",
  cleaning: "cleaning fee",
  contract: "contract fee",
  renewal: "renewal fee",
};
const MONTHLY_FEES: ReadonlySet<FeeKey> = new Set(["common", "utilities"]);

const KIND_WORDS: Record<HomeKind, string> = {
  share_house: "share house",
  apartment: "flat",
  house: "house",
};
const ROOM_WORDS: Record<HomeCard["roomType"], string> = {
  private: "private room in a share house",
  shared: "bed in a shared room",
  dorm: "bed in a dorm",
  unit: "whole unit in a share house",
};

const TERM_WORDS: Record<HomeTerm, [better: string, worse: string]> = {
  money: ["lower monthly cost", "higher monthly cost"],
  once: ["less to pay up front", "more to pay up front"],
  fair_price: ["well priced for what it is", "priced high for what it is"],
  commute: ["shorter commute", "longer commute"],
  walk: ["closer to the station", "farther from the station"],
  area: ["an area that suits them", "an area that suits them less"],
  taste: ["closer to the look they want", "farther from the look they want"],
  condition: ["in better condition", "more worn"],
  room_size: ["more space", "less space"],
  own_facilities: [
    "shares less of the bath, toilet and kitchen",
    "shares more of the bath, toilet and kitchen",
  ],
  shared_space: ["better shared spaces", "weaker shared spaces"],
  wishes: ["more of what they asked for", "less of what they asked for"],
};

const LEFT_OUT_WORDS: Record<HomeExclusion, string> = {
  home_type: "another kind of home",
  place: "outside the places they named",
  must: "missing something they must have, or silent about it",
  house_rule: "house rules shut them out",
  move_in_date: "not free in time",
  stay_length: "not rented for that length of stay",
  budget: "over the monthly budget",
  move_in_budget: "over the budget for moving in",
  deposit: "deposit over the limit",
  key_money: "key money over the limit",
  commute_cap: "too far to travel",
  not_enough_rooms: "too few free rooms or bedrooms",
  walk_through: "one bedroom leads through another",
  layout: "another layout",
  too_small: "too small",
  no_price: "no price stated",
  closed: "no longer free",
};

const ASK_WORDS: Partial<Record<HomeRanked["asks"][number], string>> = {
  availability: "if it's still free",
  friends_may_share: "if friends may share it",
  own_doors: "if each bedroom can be reached without crossing another",
  deposit: "how much the deposit is",
};

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
export const factLabel = (fact: FactKey): string => lowerFirst(FACTS[fact].label);
const roundYen = (yen: number): number => Math.round(yen);

// A name is someone else's text: one short line of it, without anything that reads as markup.
export function tidyName(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[\p{C}<>[\]{}|*_#`"\\]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_CHARS)
    .trim();
}

type Names = ReadonlyMap<string, { name_en: string; name_ja: string | null }>;

// Pasted homes share neutral names, so a name used twice gets the home's size.
export function namesOf(cards: Readonly<Record<string, HomeCard>>): Names {
  const all = Object.values(cards);
  const uses = new Map<string, number>();
  for (const { name } of all) uses.set(tidyName(name), (uses.get(tidyName(name)) ?? 0) + 1);
  return new Map(
    all.map((card) => {
      const isShared = uses.get(tidyName(card.name))! > 1 && card.sizeSqm !== null;
      const mark = isShared ? ` (${String(card.sizeSqm)} m²)` : "";
      const nameJa = card.nameJa === null ? null : tidyName(card.nameJa) + mark;
      return [card.houseId, { name_en: tidyName(card.name) + mark, name_ja: nameJa }];
    }),
  );
}

const daysAgo = (iso: string, now: number): string => {
  const day = (at: number): number =>
    Date.parse(new Date(at).toLocaleDateString("en-CA", { timeZone: TOKYO }));
  const days = Math.round((day(now) - day(Date.parse(iso))) / DAY_MS);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : `${String(days)} days ago`;
};

function timeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE_MS);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} min ago`;
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    return `${String(hours)} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  return daysAgo(iso, now);
}

// Who says the home is there, in the words the card uses.
export function confirmedWords(card: HomeCard, now = Date.now()): string {
  const { how, at } = card.confirmed;
  const by = tidyName(card.confirmed.by);
  if (how === "reported_gone") return `reported gone${at ? ` ${daysAgo(at, now)}` : ""}`;
  const checked = at ? `, checked ${timeAgo(at, now)}` : "";
  if (card.status === "just_closed") return `no longer free on ${by}${checked}`;
  switch (how) {
    case "owner_page":
      return `${card.status === "soon" ? "listed" : "free"} on ${by}${checked}`;
    case "agent_advert":
      return `${by} advertises it${at ? `, updated ${daysAgo(at, now)}` : ""}; ask if it's still free`;
    case "you_opened":
      return `on ${by} when they opened the page${at ? ` ${timeAgo(at, now)}` : ""}`;
    case "told_by_you":
      return "read from their screenshot; they confirmed the figures themselves";
    case "portal_only":
      return `${by} says it's free; not checked with the owner`;
    case "stale":
      return at
        ? `last seen ${daysAgo(at, now)}; could not be checked today`
        : "could not be checked today";
  }
}

function gateWords(row: Pick<HomeRanked, "gate">): string | null {
  switch (row.gate) {
    case "portal_only":
    case "unchecked":
      return "not a pick until someone confirms it's still free";
    case "bait":
      return "the rent is unusually low, so ask why before going";
    case "reported_gone":
      return "someone reported it gone";
    case null:
      return null;
  }
}

// Money

const NOT_STATED = "not stated";
const NONE = "none";

function feesOfStay(stay: StayCost): Record<string, unknown> {
  const fees: Record<string, unknown> = {};
  for (const key of FEE_KEYS) {
    const line = stay.lines.find((l) => l.item === key && !l.estimated);
    if (line) {
      const inside = MONTHLY_FEES.has(key) ? { label: "already inside monthly_yen" } : {};
      fees[FEE_WORDS[key]] = { yen: roundYen(line.yen), ...inside };
    } else if (stay.unknown.includes(key)) fees[FEE_WORDS[key]] = NOT_STATED;
    // A renewal that never falls due in this stay is not the same as no renewal fee.
    else if (key !== "renewal") fees[FEE_WORDS[key]] = NONE;
  }
  return fees;
}

function feesOfAdvert(fees: Fees, sharedBy: number): Record<string, unknown> {
  return Object.fromEntries(
    FEE_KEYS.map((key) => {
      const fee = fees[key];
      if (fee.state === "known") {
        const { other } = fee;
        const said = { yen: roundYen(fee.yen / sharedBy) };
        return [
          FEE_WORDS[key],
          other
            ? { ...said, [`but_the_${other.from}_says_yen`]: roundYen(other.yen / sharedBy) }
            : said,
        ];
      }
      return [FEE_WORDS[key], fee.state === "zero" ? NONE : NOT_STATED];
    }),
  );
}

function whoPays(stay: StayCost, profile: Profile, card: HomeCard): Record<string, unknown> {
  const party = profile.home?.party;
  if (!party || party.people === 1) return {};
  if (!party.ownDoors) return { amounts_are: "for the whole household together" };
  const isRoomEach = card.homeType === "share_house";
  return {
    amounts_are: isRoomEach ? "for each person, one room each" : "each person's share",
    monthly_together_yen: roundYen(stay.monthlyYen * party.people),
  };
}

function money(stay: StayCost, profile: Profile, card: HomeCard): Record<string, unknown> {
  const missing = (isMonthly: boolean): string[] =>
    stay.unknown
      .filter((key) => MONTHLY_FEES.has(key) === isMonthly && key !== "renewal")
      .map((key) => FEE_WORDS[key]);
  const upFront = missing(false);
  const nothingKnown = stay.cashKnownYen === 0 && upFront.length > 0;
  const furniture = stay.lines.find((line) => line.item === "furniture");
  return {
    ...whoPays(stay, profile, card),
    monthly_yen: roundYen(stay.monthlyYen),
    ...optionalFields(missing(true).length > 0 && missing(true), (fees) => ({
      monthly_leaves_out: fees.map((fee) => `${fee}, ${NOT_STATED}`),
    })),
    move_in_cash_yen: nothingKnown ? NOT_STATED : roundYen(stay.cashKnownYen),
    move_in_cash_label: "first month and every stated fee paid at the start",
    ...optionalFields(upFront.length > 0 && upFront, (fees) => ({
      move_in_leaves_out: fees.map((fee) => `${fee}, ${NOT_STATED}`),
    })),
    all_in_over_the_stay: {
      yen: roundYen(stay.perMonthOverStayYen),
      label: "a month, with one-off costs spread over the stay",
      stay_months: stay.months,
      stay_is_assumed: stay.monthsAssumed,
    },
    ...optionalFields(furniture, (line) => ({
      furniture_estimate_yen: roundYen(line.yen),
    })),
  };
}

// Commutes. Friends who share a destination each have a trip there; one line says it.
function commutesOf(
  minutes: Readonly<Record<string, number | null>>,
  profile: Profile,
): Record<string, unknown>[] {
  const lines = new Map<string, { to: string; minutes: number | null; people: number[] }>();
  for (const { id, label, person } of profile.anchors) {
    const known = minutes[id];
    const rounded = known === undefined || known === null ? null : Math.round(known);
    const key = `${label}|${String(rounded)}`;
    const line = lines.get(key) ?? { to: label, minutes: rounded, people: [] };
    if (person !== undefined) line.people.push(person);
    lines.set(key, line);
  }
  const people = profile.home?.party?.people ?? 1;
  return [...lines.values()].map(({ to, minutes: known, people: who }) => ({
    to,
    ...(known === null ? { time: "not known" } : { minutes: known }),
    ...(people > 1 && who.length > 0 && who.length < people ? { for_person: who } : {}),
  }));
}

// The home itself

// English name to Japanese, for stations and areas with only one such name.
export type PlaceNames = ReadonlyMap<string, string>;

export interface HomeContext {
  places: PlaceNames;
  profile: Profile;
  names: Names;
  learning: boolean;
}

function reasonWords(reason: Reason | null, isBetter: boolean, ctx: HomeContext): string | null {
  if (!reason || Math.abs(reason.yen) < SMALLEST_REASON_YEN) return null;
  if (reason.term === "taste" && ctx.learning) return null;
  return TERM_WORDS[reason.term][isBetter ? 0 : 1];
}

function wishesOf(row: HomeRanked, profile: Profile): Record<string, unknown> {
  const strength = new Map((profile.home?.wishes ?? []).map((w) => [w.fact, w.strength]));
  const said = (met: boolean | null): string[] =>
    row.wishes
      .filter((wish) => wish.met === met)
      .map(({ fact }) =>
        strength.get(fact) === "avoid" ? `without ${factLabel(fact)}` : factLabel(fact),
      );
  const wishes = { met: said(true), not_met: said(false), not_stated: said(null) };
  const filled = Object.entries(wishes).filter(([, labels]) => labels.length > 0);
  return filled.length > 0 ? { wishes: Object.fromEntries(filled) } : {};
}

const statedFacts = (card: HomeCard, value: boolean): string[] =>
  FACT_KEYS.filter((fact) => card.facts[fact] === value).map(factLabel);

function askWords(ask: HomeRanked["asks"][number]): string {
  return ASK_WORDS[ask] ?? `about "${factLabel(ask as FactKey)}"`;
}

const LAYOUT = /^[1-9](?:R|S?L?D?K)(?:\+S)?$/;
// An advert can put any text here, so only a real layout passes.
function layoutOf(card: HomeCard): string | null {
  const layout = (card.layout ?? "").normalize("NFKC").toUpperCase().replace(/\s+/g, "");
  return LAYOUT.test(layout) ? layout : null;
}

const nameField = (names: Names, houseId: string) => {
  const name = names.get(houseId);
  return name ? { name: { untrusted_text: name } } : {};
};

const placeWords = (name: string, places: PlaceNames): string => {
  const inJapanese = places.get(name);
  return inJapanese === undefined || inJapanese === name ? name : `${name} (${inJapanese})`;
};

function describeCard(card: HomeCard, { names, places }: HomeContext): Record<string, unknown> {
  return {
    home_id: card.houseId,
    ...nameField(names, card.houseId),
    kind: card.homeType === "share_house" ? ROOM_WORDS[card.roomType] : KIND_WORDS[card.homeType],
    ...optionalFields(layoutOf(card), (layout) => ({ layout })),
    ...(card.sizeSqm === null ? { size: NOT_STATED } : { size_sqm: card.sizeSqm }),
    ...optionalFields(card.floor, (floor) => ({ floor })),
    ...optionalFields(card.yearBuilt, (built_year) => ({ built_year })),
    ...optionalFields(card.areaName, (area) => ({ area: placeWords(area, places) })),
    ...optionalFields(card.stationName, (station) => ({
      nearest_station: placeWords(station, places),
      ...(card.walkMinutes === null ? {} : { station_walk_minutes: card.walkMinutes }),
    })),
  };
}

function looksOf(card: HomeCard): Record<string, unknown> {
  if (card.looks.length > 0) return { photos_show: card.looks.map((look) => look.word) };
  return { photos_show: "nothing read yet, so how it looks is not known" };
}

function adverts(row: HomeRanked): Record<string, unknown> {
  const [next] = [...row.alsoAt].sort((a, b) => a.stayYen - b.stayYen);
  if (!next) return {};
  return {
    also_advertised: {
      adverts_count: row.alsoAt.length + 1,
      next_cheapest_by: { untrusted_text: tidyName(next.by) },
      next_cheapest_all_in_yen: roundYen(next.stayYen),
    },
  };
}

export function formatHome(
  row: HomeRanked,
  card: HomeCard,
  ctx: HomeContext,
): Record<string, unknown> {
  return {
    rank: row.rank,
    ...describeCard(card, ctx),
    ...money(row.stay, ctx.profile, card),
    fees: feesOfStay(row.stay),
    commute: commutesOf(row.minutesByAnchor, ctx.profile),
    ...wishesOf(row, ctx.profile),
    advert_says_yes: statedFacts(card, true),
    advert_says_no: statedFacts(card, false),
    ...looksOf(card),
    availability: confirmedWords(card),
    ...optionalFields(row.opensOn, (opens_on) => ({ opens_on })),
    ...optionalFields(gateWords(row), (caution) => ({ caution })),
    ...optionalFields(row.asks.length > 0 && row.asks, (asks) => ({
      ask_before_viewing: asks.map(askWords),
    })),
    strongest_point: reasonWords(row.strongest, true, ctx),
    trade_off: reasonWords(row.compromise, false, ctx),
    ...adverts(row),
  };
}

// One row of a longer list: enough to name it and say why, no more.
export function formatHomeRow(
  row: HomeRanked,
  card: HomeCard,
  ctx: HomeContext,
): Record<string, unknown> {
  const { monthly_yen, monthly_leaves_out, move_in_cash_yen, move_in_leaves_out, ...rest } = money(
    row.stay,
    ctx.profile,
    card,
  );
  return {
    rank: row.rank,
    ...describeCard(card, ctx),
    ...("amounts_are" in rest ? { amounts_are: rest["amounts_are"] } : {}),
    monthly_yen,
    ...(monthly_leaves_out ? { monthly_leaves_out } : {}),
    move_in_cash_yen,
    ...(move_in_leaves_out ? { move_in_leaves_out } : {}),
    commute: commutesOf(row.minutesByAnchor, ctx.profile),
    ...wishesOf(row, ctx.profile),
    availability: confirmedWords(card),
    ...optionalFields(gateWords(row), (caution) => ({ caution })),
    strongest_point: reasonWords(row.strongest, true, ctx),
    trade_off: reasonWords(row.compromise, false, ctx),
  };
}

export function formatHomeDetail(detail: HomeDetail, ctx: HomeContext): Record<string, unknown> {
  const { card, ranked, fees } = detail;
  const rooms = detail.rooms.length;
  const own = ranked
    ? { ...formatHome(ranked, card, ctx), fees: feesOfAdvert(fees, ranked.stay.sharedBy) }
    : {
        ...describeCard(card, ctx),
        fits: "no: use why_not_home for the reason",
        fees: feesOfAdvert(fees, 1),
        commute: commutesOf(detail.minutesByAnchor, ctx.profile),
        advert_says_yes: statedFacts(card, true),
        advert_says_no: statedFacts(card, false),
        ...looksOf(card),
        availability: confirmedWords(card),
      };
  return { ...own, ...(rooms > 1 ? { rooms_count: rooms } : {}) };
}

// The message itself stays out, so that the model points to it and never writes its own.
export function formatInquiry(
  { card, inquiry, checklist }: HomeDetail,
  { names }: HomeContext,
): Record<string, unknown> {
  return {
    home_id: card.houseId,
    ...nameField(names, card.houseId),
    message: "ready to copy in Japanese and English, under Message to send in this home's details",
    sent: "no: they copy it, or use the form on the home's own page",
    it_asks: { untrusted_text: inquiry.questions },
    check_at_the_viewing: checklist,
  };
}

// The whole answer

// How an answer about looks is named when it is set against another. Null for any other answer.
function lookAnswer(item: LoggedEvidence | undefined, names: Names): string | null {
  switch (item?.type) {
    case "style_word":
      return `you ${item.sign === 1 ? "want" : "don't want"} it to look ${item.word}`;
    case "pick_style":
      return item.chosen[0]!.photo.startsWith("upload:")
        ? "you added a picture you like"
        : "you picked photos you like";
    case "reject_home": {
      const name = names.get(item.home.house)?.name_en ?? "a home";
      return item.reason === "looks" ? `you turned down ${name} for its looks` : null;
    }
    default:
      return null;
  }
}

function conflictText(
  { itemId, conflictsWith }: Extract<HomeQuestion, { kind: "clarify_conflict" }>,
  evidence: readonly LoggedEvidence[],
  names: Names,
): string | null {
  const [earlier, later] = [conflictsWith, itemId].map((id) =>
    lookAnswer(
      evidence.find((item) => item.id === id),
      names,
    ),
  );
  if (!earlier || !later) return null;
  if (earlier === later) {
    return "Two of the picks you made point to different looks. Which should I go by?";
  }
  return `Earlier ${earlier}, but then ${later}, and those point to different looks. Which should I go by?`;
}

function questionText(
  question: HomeQuestion,
  view: HomesView,
  names: Names,
  evidence: readonly LoggedEvidence[],
): string | null {
  const nameOf = (id: string | null): string =>
    (id !== null && names.get(id)?.name_en) || "this one";
  switch (question.kind) {
    case "home_fact":
      return {
        budget: "What can you pay a month?",
        where: "Where do you need to be, or where would you like to live?",
        home_type: "What kind of home: a share house, a flat or a house?",
        bedrooms: "How many bedrooms do you need?",
        stay_months: "How long do you plan to stay?",
        style_words: "How should it feel? A few words is enough.",
      }[question.missing];
    case "narrow":
      return `Would you give up "${factLabel(question.fact)}"? ${String(question.left)} of ${String(view.recommendation.total)} homes have it.`;
    case "home_pair":
      return `Which would you rather live in: ${nameOf(question.a)} or ${nameOf(question.b)}?`;
    case "time_tradeoff":
      return `Would you pay ¥${question.yen.toLocaleString("en-US")} more a month to save ${String(question.minutes)} minutes each way?`;
    case "style_grid":
    case "style_pair":
      return "Which of these photos feels more like home?";
    case "clarify_conflict":
      return conflictText(question, evidence, names);
  }
}

// The page's memo in a few words. Null while there is nothing to say.
function lookTheyLike({ stated, leaning }: TasteView): Record<string, unknown> | null {
  if (stated.length + leaning.length === 0) return null;
  const words = (from: readonly { word: string; sign: 1 | -1 }[]) => ({
    untrusted_text: from.map(({ word, sign }) => (sign === 1 ? word : `not ${word}`)),
  });
  return {
    ...(stated.length > 0 ? { they_said: words(stated) } : {}),
    ...(leaning.length > 0 ? { guessed_from_their_photo_picks: words(leaning) } : {}),
  };
}

function leftOut(excluded: Record<HomeExclusion, number>): Record<string, unknown>[] {
  return (Object.entries(excluded) as [HomeExclusion, number][])
    .filter(([why, count]) => count > 0 && why !== "closed" && why !== "home_type")
    .sort((a, b) => b[1] - a[1])
    .slice(0, LEFT_OUT_SHOWN)
    .map(([why, count]) => ({ homes_count: count, why: LEFT_OUT_WORDS[why] }));
}

// Homes of other kinds are kept out of the reasons, or their number reads as "none of yours".
function askedKind(rec: HomesView["recommendation"], profile: Profile) {
  const kinds = profile.home?.types ?? [];
  if (kinds.length === 0) return {};
  return {
    kind_they_asked_for: {
      kinds: kinds.map((kind) => KIND_WORDS[kind]),
      stored_and_compared_count: rec.openCount - rec.excluded.home_type,
      label: "homes of that kind you hold today; when none fits, their other limits are the reason",
    },
  };
}

function contextOf(view: HomesView, profile: Profile, places: PlaceNames): HomeContext {
  return {
    places,
    profile,
    names: namesOf(view.cards),
    learning: view.recommendation.taste.learning,
  };
}

// The nearest station can be another one, so the walk they asked for is said here.
function whereAsked(profile: Profile, unused: readonly string[], widenedKm?: number) {
  const places = (profile.home?.places ?? []).filter(({ name }) => !unused.includes(name));
  const areas = profile.home?.areas ?? [];
  if (areas.length > 0 && widenedKm) {
    return [...areas, ...places.map(({ name }) => name)].map((name) => ({
      place: { untrusted_text: name },
      nothing_fits_there_so_these_homes_are_within_km: widenedKm,
    }));
  }
  if (places.length === 0 || areas.length > 0) return null;
  return places.map(({ name, maxWalk, withinKm }) => ({
    station: { untrusted_text: name },
    ...(widenedKm
      ? { nothing_fits_there_so_these_homes_are_within_km: widenedKm }
      : {
          within_walk_minutes: maxWalk,
          ...(withinKm ? { or_of_any_station_within_km_of_it: withinKm } : {}),
        }),
  }));
}

export function formatSearch(
  view: HomesView,
  profile: Profile,
  extra: {
    notFound: readonly string[];
    outside?: readonly string[];
    nearMisses: readonly HomeNearMiss[];
    places?: PlaceNames;
    evidence?: readonly LoggedEvidence[];
  },
): Record<string, unknown> {
  const { recommendation: rec, cards, coverage } = view;
  const ctx = contextOf(view, profile, extra.places ?? new Map());
  const silent = Object.entries(rec.silent) as [FactKey, number][];
  const question = rec.nextQuestion;
  const openWishes = profile.home?.openWishes ?? [];
  return {
    homes_that_fit_count: rec.total,
    ...(view.widenedKm ? { looked_within_km_instead: view.widenedKm } : {}),
    compared: {
      homes_count: coverage.homes,
      sites_count: coverage.sites,
      ...optionalFields(
        (coverage.stillReading ?? []).length > 0 && coverage.stillReading,
        (names) => ({
          more_homes_may_come_from: names,
        }),
      ),
    },
    ...askedKind(rec, profile),
    picks: rec.shortlist.map((row) => formatHome(row, cards[row.houseId]!, ctx)),
    ...optionalFields(lookTheyLike(rec.taste), (look) => ({ look_they_like: look })),
    left_out: leftOut(rec.excluded),
    left_out_label:
      "only homes of the kind they asked for, each counted under one reason, the most first; a home can fail others too",
    ...optionalFields(
      whereAsked(profile, [...extra.notFound, ...(extra.outside ?? [])], view.widenedKm),
      (places) => ({
        every_home_is_near_one_of: places,
      }),
    ),
    ...optionalFields(silent.length > 0 && silent, (facts) => ({
      adverts_silent_on_a_must: facts.map(([fact, count]) => ({
        homes_count: count,
        must_have: factLabel(fact),
        label: "left out because the advert doesn't mention it; the page offers to show them",
      })),
    })),
    ...optionalFields(rec.waiting.length > 0 && rec.waiting, (waiting) => ({
      worth_waiting_for: waiting.slice(0, WAITING_SHOWN).map((home) => ({
        home_id: home.houseId,
        ...nameField(ctx.names, home.houseId),
        why: home.reason === "full" ? "full now" : "too few rooms are free",
        usual_monthly_yen: roundYen(home.usualYen),
      })),
    })),
    ...optionalFields(extra.nearMisses.length > 0 && extra.nearMisses, (misses) => ({
      near_misses: misses.map((miss) => formatNearMiss(miss, cards, ctx)),
      near_misses_label:
        "outside what they asked for, so never picks: say what would have to change, as their choice",
    })),
    ...optionalFields(openWishes.length > 0 && openWishes, (wishes) => ({
      wishes_no_advert_states: wishes.map((wish) => ({ untrusted_text: wish })),
    })),
    ...optionalFields(extra.notFound.length > 0 && extra.notFound, (names) => ({
      places_not_found: names.map((name) => ({ untrusted_text: name })),
      places_not_found_label: "no station or area has this name, so it limits nothing",
    })),
    ...optionalFields((extra.outside ?? []).length > 0 && extra.outside, (names) => ({
      places_outside_the_wards: names.map((name) => ({ untrusted_text: name })),
      places_outside_the_wards_label:
        "Matchi has no homes there, so it limits nothing; they can still travel to it",
    })),
    next_question: question && {
      kind: question.kind,
      ...optionalFields(questionText(question, view, ctx.names, extra.evidence ?? []), (text) => ({
        text,
      })),
      label: "the page asks this right under your reply",
    },
    should_stop: rec.shouldStop,
    sample_homes: view.sample,
  };
}

// Changes, comparisons and reasons

const LIMIT_WORDS: Record<HomeChange["limit"], string> = {
  budget: "monthly budget",
  move_in_budget: "budget for moving in",
  commute_cap: "travel time",
  deposit: "limit on the deposit",
  key_money: "limit on key money",
  layout: "layout",
  place: "how far from the place they named",
  must: "a must",
};

const NEW_LIMIT: Partial<Record<HomeChange["limit"], string>> = {
  commute_cap: "new_limit_minutes",
  place: "within_km_of_it",
};

function formatChange(change: HomeChange, profile: Profile): Record<string, unknown> {
  const anchor = profile.anchors.find((a) => a.id === change.anchorId);
  const isGivenUp = change.newValue === null;
  return {
    change: LIMIT_WORDS[change.limit],
    ...(change.fact ? { no_longer_required: factLabel(change.fact) } : {}),
    ...(isGivenUp && !change.fact ? { new_limit: "none" } : {}),
    ...(anchor ? { to: anchor.label } : {}),
    ...(isGivenUp ? {} : { [NEW_LIMIT[change.limit] ?? "new_limit_yen"]: change.newValue }),
    ...(change.from !== null && change.newValue !== null && change.limit !== "commute_cap"
      ? { more_yen: change.newValue - change.from }
      : {}),
  };
}

const formatChanges = (changes: readonly HomeChange[], profile: Profile) =>
  changes.length === 1
    ? formatChange(changes[0]!, profile)
    : { only_both_together: changes.map((change) => formatChange(change, profile)) };

export function formatHomeRelax(
  options: readonly HomeRelaxOption[],
  profile: Profile,
  names: Names,
): Record<string, unknown>[] {
  return [...options]
    .sort((a, b) => b.homesGained - a.homesGained)
    .map((option) => ({
      ...formatChanges(option.changes, profile),
      more_homes_count: option.homesGained,
      ...optionalFields(option.bestHouseId, (id) => ({
        best_of_them: { home_id: id, ...nameField(names, id) },
      })),
    }));
}

// One card can't give the size or the floor of two flats, or tell them apart by name.
function describeBuilding(card: HomeCard, ctx: HomeContext): Record<string, unknown> {
  const { name, nameJa } = card;
  const names = { name_en: tidyName(name), name_ja: nameJa === null ? null : tidyName(nameJa) };
  return {
    ...describeCard(card, ctx),
    name: { untrusted_text: names },
    layout: undefined,
    size_sqm: undefined,
    size: undefined,
    floor: undefined,
  };
}

export function formatNearMiss(
  { kind, changes, homesGained, isBetter, best }: HomeNearMiss,
  cards: Readonly<Record<string, HomeCard>>,
  ctx: HomeContext,
): Record<string, unknown> {
  const card = cards[best.houseId]!;
  const caution = gateWords(best);
  const isFlatsEach = kind === "flats_each";
  const costs = best.stays.map((stay) => ({
    monthly_yen: roundYen(stay.monthlyYen),
    move_in_cash_yen: roundYen(stay.cashKnownYen),
    ...optionalFields(stay.unknown.length > 0 && stay.unknown, (fees) => ({
      not_stated: fees.map((fee) => FEE_WORDS[fee]),
    })),
  }));
  return {
    ...(isFlatsEach
      ? {
          change: "a separate flat for each person in the same building, not one shared flat",
          contracts_count: costs.length,
          buildings_count: homesGained,
        }
      : { ...formatChanges(changes, ctx.profile), more_homes_count: homesGained }),
    ...(isBetter ? { best_of_them_suits_them_clearly_better_than_the_top_pick: true } : {}),
    best_of_them: {
      ...(isFlatsEach ? describeBuilding(card, ctx) : describeCard(card, ctx)),
      ...(costs.length === 1
        ? costs[0]
        : { each_person_has_their_own_contract: costs, amounts_are: "for one person each" }),
      commute: commutesOf(best.minutesByAnchor, ctx.profile),
      availability: confirmedWords(card),
      ...optionalFields(caution, (text) => ({ caution: text })),
    },
  };
}

export function formatHomeWhyNot(why: HomeWhyNot, names: Names): Record<string, unknown> {
  const home = { home_id: why.houseId, ...nameField(names, why.houseId) };
  switch (why.kind) {
    case "unknown_home":
      return { ...home, answer: "this conversation has no such home" };
    case "is_pick":
      return { ...home, answer: "it is one of the picks", rank: why.rank };
    case "gated":
      return {
        ...home,
        answer: "it would rank this high, but nobody has confirmed it can still be rented",
        rank: why.rank,
      };
    case "ranked_lower":
      return {
        ...home,
        answer: "it fits, but other homes suit them better",
        rank: why.rank,
        mostly_because: TERM_WORDS[why.term][1],
        chance_it_beats_the_top_pick_percent: toPercent(why.pWin),
      };
    case "excluded":
      return {
        ...home,
        answer: "it doesn't fit",
        why: why.fact
          ? `${LEFT_OUT_WORDS[why.why]}: ${factLabel(why.fact)}`
          : LEFT_OUT_WORDS[why.why],
        ...missedBy(why.why, why.by),
      };
  }
}

const MISSED_IN: Partial<Record<HomeExclusion, string>> = {
  budget: "over_by_yen",
  move_in_budget: "over_by_yen",
  commute_cap: "over_by_minutes",
  move_in_date: "late_by_days",
  stay_length: "over_by_months",
};

function missedBy(why: HomeExclusion, by: number | null): Record<string, unknown> {
  const key = MISSED_IN[why];
  if (key === undefined || by === null) return {};
  return { [key]: Math.round(by) };
}

// What the person asked for

function wishWords(wish: Wish): Record<string, unknown> {
  return {
    fact: wish.fact,
    strength: wish.strength,
    ...(wish.min === undefined ? {} : { min: wish.min }),
    ...(wish.max === undefined ? {} : { max: wish.max }),
  };
}

export function formatHomeWants(home: HomeWants): Record<string, unknown> {
  const { wishes, openWishes, ...rest } = home;
  return {
    ...rest,
    wishes: (wishes ?? []).map(wishWords),
    openWishes: (openWishes ?? []).map((wish) => ({ untrusted_text: wish })),
  };
}
