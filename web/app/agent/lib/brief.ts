import type { StayCost, Wish } from "@tokyo/shared";
import { yen } from "./format";
import { HOME_TYPES, lowerFirst, shortDate, wishLabel } from "./homes";
import type { Profile } from "./types";

// The brief in words. Everything that decides which homes are shown is said here, so a limit taken
// the wrong way can be seen and corrected.

type HomeWants = NonNullable<Profile["home"]>;
type Limit = NonNullable<Profile["commuteCap"]>;

const STRENGTH_NOTE = { must: "", want: " (nice to have)", want_a_lot: " (wanted a lot)" } as const;

function wishFact(wish: Wish): string {
  return wish.strength === "avoid"
    ? `Not: ${lowerFirst(wishLabel(wish))}`
    : wishLabel(wish) + STRENGTH_NOTE[wish.strength];
}

// Whose money the amounts are, once there is more than one person.
function payers(profile: Profile): string {
  const party = profile.home?.party;
  if (!party || party.people === 1) return "";
  return party.moneyIs === "each" ? " each" : " together";
}

const amount = ({ value, firm }: Limit, who = ""): string =>
  `${firm ? "up to" : "about"} ${yen(value)}${who}`;

export function budgetWords(profile: Profile): string | null {
  const { budget } = profile;
  if (!budget) return null;
  const who = ` a month${payers(profile)}`;
  return budget.rather
    ? `${yen(budget.rather)} to ${yen(budget.value)}${who}`
    : amount(budget, who);
}

function feeLimit(name: string, limit: Limit | undefined): string | null {
  if (!limit) return null;
  return limit.value === 0 ? `No ${name}` : `${name}: ${amount(limit)}`;
}

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function homeFacts(home: HomeWants, who: string): (string | null)[] {
  const people = home.party?.people ?? 1;
  // A layout says how many bedrooms by itself.
  const wishes = (home.wishes ?? []).filter((w) => !(home.layouts && w.fact === "bedrooms"));
  const types = home.types ?? [];
  const isAnyType = types.length === Object.keys(HOME_TYPES).length;
  return [
    isAnyType ? null : upperFirst(types.map((type) => lowerFirst(HOME_TYPES[type])).join(" or ")),
    ...(home.places ?? []).map((place) =>
      place.withinKm ? `Within ${place.withinKm} km of ${place.name}` : `Near ${place.name}`,
    ),
    ...(home.areas ?? []),
    home.layouts?.join(" or ") ?? null,
    people > 1 ? `${people} people` : null,
    home.moveInBudget ? upperFirst(`${amount(home.moveInBudget, who)} to move in`) : null,
    home.moveInBy ? `Move in by ${shortDate(home.moveInBy)}` : null,
    home.stayMonths ? `${home.stayMonths} months` : null,
    home.asCheapAsPossible ? "As cheap as possible" : null,
    feeLimit("deposit", home.maxDeposit),
    feeLimit("key money", home.maxKeyMoney),
    ...wishes.map(wishFact),
    ...(home.openWishes ?? []).map((wish) => `To ask about: ${wish}`),
  ];
}

export function briefFacts(profile: Profile | undefined): string[] {
  if (!profile) return [];
  const { anchors, commuteCap, home, layout } = profile;
  const budget = budgetWords(profile);
  const facts = [
    ...anchors.map(({ label, cap }) => (cap ? `${label}, ${amountOfMinutes(cap)}` : label)),
    commuteCap ? upperFirst(amountOfMinutes(commuteCap)) : null,
    budget && upperFirst(budget),
    ...(home ? homeFacts(home, payers(profile)) : []),
    home?.layouts ? null : layout,
  ];
  // Two people can travel to the same place.
  return [...new Set(facts.filter((fact): fact is string => Boolean(fact)))];
}

const amountOfMinutes = ({ value, firm }: Limit): string =>
  `${firm ? "up to" : "about"} ${value} min`;

// How far a home's monthly cost is over the budget they gave, for each payer. Zero when it isn't.
export function overBudget(stay: StayCost, profile: Profile): number {
  const { budget, home } = profile;
  if (!budget) return 0;
  const people = home?.party?.moneyIs === "each" ? home.party.people : 1;
  const over = stay.monthlyYen - (budget.value * people) / stay.sharedBy;
  return over >= 1 ? Math.round(over) : 0;
}

// Where the person wants to be, in a few words.
export function whereWords({ anchors, home }: Profile): { title: string; text: string | null } {
  const labels = [...new Set(anchors.map(({ label }) => label))];
  const places = [...(home?.places ?? []).map(({ name }) => name), ...(home?.areas ?? [])];
  const [first, ...others] = labels.length > 0 ? labels : places;
  return {
    title: labels.length === 0 && places.length > 0 ? "Near" : "Destination",
    text: first ? first + (others.length > 0 ? ` +${others.length}` : "") : null,
  };
}
