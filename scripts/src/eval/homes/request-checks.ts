// pnpm eval:requests [--fresh <seed>] [--sample]
// pnpm eval:requests --phrasings [--only <id,id>] [--max-yen <n>] [--sample] calls the paid model.
// What can be checked about an answer without a person. The filters here are
// written again, simply, from the plan: the ranking's own code must not check
// itself. Where the plan leaves room, a room is "either" and no check depends on it.
import {
  FACTS,
  silenceIsNo,
  withDerivedFacts,
  FEE_KEYS,
  assumedStayMonths,
  buildCatalog,
  buildGraphs,
  createEngine,
} from "@tokyo/shared";
import { FEE_PRIORS_SQL } from "@tokyo/shared/server";
import type {
  AnchorTimes,
  AreaFeatures,
  FeeKey,
  FeePrior,
  HomeInventory,
  HomeRanked,
  HomeSession,
  HouseRecord,
  Profile,
  RailEdgeRow,
  RoomRecord,
  SourceRecord,
  Wish,
} from "@tokyo/shared";
import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { importApiModule, loadLocalFeatureStore } from "../api-modules.js";
import { makeRequests } from "./make-requests.js";
import { checkPhrasings } from "./phrasings.js";
import { bedroomCount, knownMonthlyYen, loadRequests, nameKey, withStations } from "./requests.js";
import type { RequestCase, StationName } from "./requests.js";

export interface Stored {
  houses: HouseRecord[];
  rooms: RoomRecord[];
  sources: SourceRecord[];
  feePriors: FeePrior[];
}

export type Verdict = "pass" | "fail" | "either";

export interface World {
  stored: Stored;
  stations: readonly StationName[];
  // Anchor id to minutes for one house, station walk included. NaN is not known.
  minutes: (house: HouseRecord, anchorId: string) => number;
  // Spread of a commute time from this locality, in minutes.
  commuteSd: (localityId: string | null) => number;
  today: string;
}

const DAY = 86_400_000;
const daysBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY;

const worst = (verdicts: readonly Verdict[]): Verdict => {
  if (verdicts.includes("fail")) return "fail";
  return verdicts.includes("either") ? "either" : "pass";
};
const best = (verdicts: readonly Verdict[]): Verdict => {
  if (verdicts.includes("pass")) return "pass";
  return verdicts.includes("either") ? "either" : "fail";
};
const must = (ok: boolean): Verdict => (ok ? "pass" : "fail");

interface Search {
  profile: Profile;
  months: number;
  people: number;
  // Friends: one door each, and every limit is per person.
  friends: boolean;
}

function searchOf(profile: Profile): Search {
  const party = profile.home?.party;
  const people = party?.people ?? 1;
  return {
    profile,
    months: profile.home?.stayMonths ?? assumedStayMonths(profile.home?.types ?? []),
    people,
    friends: people > 1 && party?.ownDoors === true,
  };
}

// How many people one room's cost is divided between.
const sharedBy = (search: Search, house: HouseRecord): number =>
  search.friends && house.homeType !== "share_house" ? search.people : 1;

// The most one room or flat may cost, from an amount said per person or all together.
function limitFor(search: Search, house: HouseRecord, amount: number): number {
  const each = search.profile.home?.party?.moneyIs === "each";
  const total = each ? amount * search.people : amount;
  if (search.friends && house.homeType === "share_house") return total / search.people;
  return total;
}

// A quantile of what the unstated fees may come to, from the priors.
function unstatedYen(
  world: World,
  house: HouseRecord,
  room: RoomRecord,
  keys: readonly FeeKey[],
  z: number,
): number {
  let mean = 0;
  let variance = 0;
  for (const key of keys) {
    if (room.fees[key].state !== "unknown") continue;
    const priors = world.stored.feePriors.filter(
      (p) => p.homeType === house.homeType && p.fee === key,
    );
    const prior =
      priors.find((p) => p.sourceId === house.sourceId) ?? priors.find((p) => !p.sourceId);
    if (!prior) continue;
    const median = prior.medianYen ?? (prior.medianRentMonths ?? 0) * (room.rentYen ?? 0);
    const size = (1 - prior.pZero) * median * Math.exp(prior.sigma ** 2 / 2);
    mean += size;
    variance += (1 - prior.pZero) * median ** 2 * Math.exp(2 * prior.sigma ** 2) - size ** 2;
  }
  if (mean <= 0) return 0;
  const s2 = Math.log(1 + variance / mean ** 2);
  return mean * Math.exp(Math.sqrt(s2) * z - s2 / 2);
}

// The engine keeps a home when it is 80% sure of a firm limit; around that, either.
function withinLimit(
  known: number,
  unstated: (z: number) => number,
  limit: number,
  firm: boolean,
): Verdict {
  if (known + unstated(1.3) <= limit) return "pass";
  if (firm && known + unstated(0.25) > limit) return "fail";
  return "either";
}

function budgetVerdict(
  world: World,
  search: Search,
  house: HouseRecord,
  room: RoomRecord,
): Verdict {
  const budget = search.profile.budget;
  if (!budget) return "pass";
  // A flat's own electricity and gas are paid to someone else, so they are no part of its price.
  const mayAdd: FeeKey[] = house.homeType === "share_house" ? ["common", "utilities"] : ["common"];
  return withinLimit(
    knownMonthlyYen(room, search.months),
    (z) => unstatedYen(world, house, room, mayAdd, z),
    limitFor(search, house, budget.value),
    budget.firm,
  );
}

const CASH_FEES: readonly FeeKey[] = ["deposit", "key_money", "agency", "guarantor", "contract"];

const knownYen = (room: RoomRecord, key: FeeKey): number => {
  const fee = room.fees[key];
  return fee.state === "known" ? fee.yen : 0;
};

function cashVerdict(world: World, search: Search, house: HouseRecord, room: RoomRecord): Verdict {
  const limit = search.profile.home?.moveInBudget;
  if (!limit) return "pass";
  const most = limitFor(search, house, limit.value);
  const cash = CASH_FEES.reduce((sum, key) => sum + knownYen(room, key), 0);
  if (limit.firm && cash > most) return "fail";
  // Whether the first month and the cleaning are paid on moving in varies.
  const all = cash + knownYen(room, "cleaning") + knownMonthlyYen(room, search.months);
  const unstated = unstatedYen(world, house, room, [...CASH_FEES, "cleaning"], 1.3);
  return all + unstated <= most ? "pass" : "either";
}

function upFrontVerdict(search: Search, house: HouseRecord, room: RoomRecord): Verdict {
  const home = search.profile.home;
  const limits = [
    ["deposit", home?.maxDeposit],
    ["key_money", home?.maxKeyMoney],
  ] as const;
  return worst(
    limits.map(([key, limit]): Verdict => {
      if (!limit) return "pass";
      const fee = room.fees[key];
      // Nothing at all is a firm limit, and an unstated fee does not pass as nothing.
      if (fee.state === "unknown") return limit.value === 0 && limit.firm ? "fail" : "either";
      const yen = knownYen(room, key) / sharedBy(search, house);
      if (yen <= limit.value) return "pass";
      return limit.firm ? "fail" : "either";
    }),
  );
}

function commuteVerdict(world: World, search: Search, house: HouseRecord): Verdict {
  const { anchors, commuteCap } = search.profile;
  return worst(
    anchors.map((anchor, i): Verdict => {
      const cap = anchor.cap ?? (i === 0 ? commuteCap : undefined);
      if (!cap) return "pass";
      const minutes = world.minutes(house, anchor.id);
      if (!Number.isFinite(minutes)) return "either";
      const sd = Math.max(3, 0.15 * minutes, world.commuteSd(house.localityId));
      if (minutes + sd <= cap.value) return "pass";
      return cap.firm && minutes > cap.value ? "fail" : "either";
    }),
  );
}

function factOf(house: HouseRecord, room: RoomRecord, wish: Wish): boolean | number | undefined {
  const stated = withDerivedFacts({ ...house.facts, ...room.facts }, room.floor)[wish.fact];
  if (stated !== undefined) return stated;
  const columns: Partial<Record<Wish["fact"], boolean | number | null>> = {
    size_sqm: room.sizeSqm,
    floor: room.floor,
    built_year: house.yearBuilt,
    walk_minutes: Math.min(...house.access.map((a) => a.walkMinutes)),
    bedrooms: bedroomCount(room),
    furnished: room.furnished,
  };
  return columns[wish.fact] ?? undefined;
}

function wishVerdict(house: HouseRecord, room: RoomRecord, wish: Wish): Verdict {
  if (wish.strength !== "must") return "pass";
  const value = factOf(house, room, wish);
  if (FACTS[wish.fact].kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return "either";
    return must(value >= (wish.min ?? -Infinity) && value <= (wish.max ?? Infinity));
  }
  if (value === undefined) return must(!silenceIsNo(wish.fact, house.homeType === "share_house"));
  return must(value === true);
}

const stationsCalled = ({ stations }: World, name: string): StationName[] =>
  stations.filter((s) => [s.nameEn, s.nameJa].some((n) => nameKey(n) === nameKey(name)));

function placeVerdict(world: World, search: Search, house: HouseRecord): Verdict {
  const { areas, places } = search.profile.home ?? {};
  if (areas?.length && !areas.includes(house.localityId ?? "")) return "fail";
  if (!places?.length) return "pass";
  return must(
    places.some((place) =>
      stationsCalled(world, place.name).some((station) =>
        house.access.some(
          (access) =>
            access.stationGroupId === station.stationGroupId && access.walkMinutes <= place.maxWalk,
        ),
      ),
    ),
  );
}

function dateVerdict(world: World, search: Search, room: RoomRecord): Verdict {
  if (!room.availableFrom) return "pass";
  const latest = search.profile.home?.moveInBy;
  if (latest) return must(room.availableFrom <= latest);
  // With no date given, up to 60 days is assumed.
  const wait = daysBetween(world.today, room.availableFrom);
  if (Math.abs(wait - 60) <= 2) return "either";
  return must(wait < 60);
}

function stayVerdict(search: Search, room: RoomRecord): Verdict {
  if (room.maxMonths !== null && room.maxMonths < search.months) return "fail";
  return (room.minMonths ?? 0) > search.months ? "either" : "pass";
}

function flatFits(search: Search, room: RoomRecord): Verdict {
  const { people, friends } = search;
  if (people === 1) return "pass";
  if (!friends) return must(bedroomCount(room) >= (search.profile.home?.party?.bedrooms ?? 1));
  if (bedroomCount(room) < people) return "fail";
  const doors = room.bedrooms.map((b) => b.ownDoor);
  if (doors.filter((d) => d !== false).length < Math.min(people, doors.length)) return "fail";
  return doors.length >= people && doors.every((d) => d === true) ? "pass" : "either";
}

function shareRoomFits(search: Search, house: HouseRecord, room: RoomRecord): Verdict {
  const { people, friends } = search;
  if (people === 1) return room.roomType === "private" ? "pass" : "either";
  if (room.roomType === "dorm" || room.roomType === "shared") return "fail";
  if (friends) return "pass";
  if (people > 2) return "fail";
  const couples = room.facts.couples_ok ?? house.facts.couples_ok;
  if (couples === undefined) return "either";
  return must(couples === true);
}

// Rules about who may move in that the request itself answers.
function ruleVerdict(search: Search, house: HouseRecord, room: RoomRecord): Verdict {
  const stated = { ...house.facts, ...room.facts };
  const isUnasked = (rule: "women_only" | "men_only"): boolean =>
    stated[rule] === true && !search.profile.home?.wishes?.some((w) => w.fact === rule);
  if (search.friends && stated.friends_may_share === false) return "fail";
  const isAllowed = search.friends && stated.friends_may_share === true;
  if (search.people > 1 && house.homeType !== "share_house" && !isAllowed) {
    if (stated.two_people_ok === false) return "fail";
    // Whether a parent and child count as a couple is for the owner to say.
    if (!search.friends && stated.couples_ok === false) return "either";
  }
  return isUnasked("women_only") || isUnasked("men_only") ? "either" : "pass";
}

export function roomVerdict(
  world: World,
  search: Search,
  house: HouseRecord,
  room: RoomRecord,
): Verdict {
  const types = search.profile.home?.types ?? [];
  const wishes = search.profile.home?.wishes ?? [];
  if (room.status === "closed" || room.rentYen === null) return "fail";
  return worst([
    room.status === "unknown" ? "either" : "pass",
    must(types.length === 0 || types.includes(house.homeType)),
    placeVerdict(world, search, house),
    ...wishes.map((wish) => wishVerdict(house, room, wish)),
    ruleVerdict(search, house, room),
    dateVerdict(world, search, room),
    stayVerdict(search, room),
    house.homeType === "share_house" ? shareRoomFits(search, house, room) : flatFits(search, room),
    budgetVerdict(world, search, house, room),
    cashVerdict(world, search, house, room),
    upFrontVerdict(search, house, room),
    commuteVerdict(world, search, house),
  ]);
}

const advertKey = (room: RoomRecord): string => room.twinOf ?? room.roomId;

// Whether this many different rooms open within the party's gap of each other.
function opensTogether(world: World, search: Search, rooms: readonly RoomRecord[]): boolean {
  const gap = search.profile.home?.party?.maxGapDays ?? 45;
  const opening = new Map<string, number>();
  for (const room of rooms) {
    const day = Math.max(0, daysBetween(world.today, room.availableFrom ?? world.today));
    opening.set(advertKey(room), Math.min(day, opening.get(advertKey(room)) ?? Infinity));
  }
  const days = [...opening.values()].sort((a, b) => a - b);
  return days.some((day, i) => i >= search.people - 1 && day - days[i - search.people + 1]! <= gap);
}

export function houseVerdict(
  world: World,
  search: Search,
  house: HouseRecord,
  rooms: readonly RoomRecord[],
): Verdict {
  const verdicts = rooms.map((room) => roomVerdict(world, search, house, room));
  if (!search.friends || house.homeType !== "share_house") return best(verdicts);
  const sure = rooms.filter((_, i) => verdicts[i] === "pass");
  const possible = rooms.filter((_, i) => verdicts[i] !== "fail");
  if (opensTogether(world, search, sure)) return "pass";
  return opensTogether(world, search, possible) ? "either" : "fail";
}

export const CHECKS = [
  "no home breaks a must, the budget or a firm limit",
  "no home that passes is missing",
  "each home once, and one advert per room",
  "every figure equals the stored record",
  "the stay used is the one said or assumed",
  "something useful comes back",
] as const;
export type Check = (typeof CHECKS)[number];
export type Failures = Record<Check, string[]>;

const noFailures = (): Failures =>
  Object.fromEntries(CHECKS.map((check) => [check, []])) as unknown as Failures;

interface Index {
  houses: Map<string, HouseRecord>;
  rooms: Map<string, RoomRecord>;
  roomsOf: Map<string, RoomRecord[]>;
}

function indexOf(stored: Stored): Index {
  const roomsOf = new Map<string, RoomRecord[]>();
  for (const room of stored.rooms) {
    const list = roomsOf.get(room.houseId);
    if (list) list.push(room);
    else roomsOf.set(room.houseId, [room]);
  }
  return {
    houses: new Map(stored.houses.map((h) => [h.houseId, h])),
    rooms: new Map(stored.rooms.map((r) => [r.roomId, r])),
    roomsOf,
  };
}

// One building on two sites is one home.
const buildingOf = (house: HouseRecord): string => house.duplicateOf ?? house.houseId;

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 2;

// How often a stay runs past the end of a contract.
const renewalsOf =
  (search: Search) =>
  (room: RoomRecord): number =>
    Math.ceil(search.months / (room.termMonths ?? 24)) - 1;

function moneyFailures(search: Search, row: HomeRanked, house: HouseRecord, rooms: RoomRecord[]) {
  const wrong: string[] = [];
  const by = sharedBy(search, house);
  // A group in one share house may be shown each room's figure or the average.
  const shown = (values: number[]): number[] => [
    ...values.map((v) => v / by),
    values.reduce((sum, v) => sum + v, 0) / values.length / by,
  ];
  const monthly = shown(rooms.map((r) => knownMonthlyYen(r, search.months)));
  if (!monthly.some((yen) => near(yen, row.stay.monthlyYen)))
    wrong.push(`monthly ${String(row.stay.monthlyYen)}, stored ${String(Math.round(monthly[0]!))}`);
  for (const line of row.stay.lines) {
    if (line.estimated || !(FEE_KEYS as readonly string[]).includes(line.item)) continue;
    const times = line.item === "renewal" ? renewalsOf(search) : () => 1;
    const stored = shown(rooms.map((r) => knownYen(r, line.item as FeeKey) * times(r)));
    // A rent term may fold the monthly fees into its own figure.
    const term = rooms.some((r) => r.rentTerms.some((t) => t.monthlyFeesYen !== null));
    if (term && line.when === "monthly") continue;
    if (!stored.some((yen) => near(yen, line.yen)))
      wrong.push(`${line.item} ${String(line.yen)}, not stored`);
  }
  const unknown = new Set(
    rooms.flatMap((r) => FEE_KEYS.filter((key) => r.fees[key].state === "unknown")),
  );
  const said = [...row.unknown].sort().join();
  if (said !== [...unknown].sort().join()) wrong.push(`unknown fees ${said || "none"}`);
  return wrong;
}

function figureFailures(world: World, search: Search, row: HomeRanked, index: Index): string[] {
  const house = index.houses.get(row.houseId)!;
  const rooms = roomIdsOf(row).map((id) => index.rooms.get(id)!);
  const wrong = moneyFailures(search, row, house, rooms);
  for (const anchor of search.profile.anchors) {
    const mine = world.minutes(house, anchor.id);
    const theirs = row.minutesByAnchor[anchor.id] ?? null;
    const same = theirs === null ? !Number.isFinite(mine) : Math.abs(theirs - mine) <= 0.5;
    if (!same) wrong.push(`minutes to ${anchor.label} ${String(theirs)}, not ${String(mine)}`);
  }
  const opens = rooms.map((r) => r.availableFrom).filter((d) => d !== null && d > world.today);
  const opensRight =
    row.opensOn === null
      ? opens.length < rooms.length || rooms.length === 0
      : row.opensOn <= world.today || opens.includes(row.opensOn);
  if (!opensRight) wrong.push(`opens ${String(row.opensOn)}`);
  return wrong.map((text) => `${row.houseId}: ${text}`);
}

const roomIdsOf = (row: HomeRanked): string[] =>
  row.roomIds.length > 0 ? row.roomIds : [row.roomId];

function brokenBy(world: World, search: Search, row: HomeRanked, index: Index): string | null {
  const house = index.houses.get(row.houseId);
  const ids = roomIdsOf(row);
  const rooms = ids.map((id) => index.rooms.get(id));
  if (!house || rooms.some((r) => !r || r.houseId !== row.houseId))
    return `${row.houseId}: not a stored house and its rooms`;
  const broken = (rooms as RoomRecord[]).find(
    (room) => roomVerdict(world, search, house, room) === "fail",
  );
  if (broken) return `${row.houseId}: room ${broken.roomId} breaks a limit`;
  if (search.friends && house.homeType === "share_house")
    if (ids.length !== search.people || !opensTogether(world, search, rooms as RoomRecord[]))
      return `${row.houseId}: not ${String(search.people)} rooms open together`;
  return null;
}

export function checkAnswer(world: World, profile: Profile, session: HomeSession): Failures {
  const search = searchOf(profile);
  const index = indexOf(world.stored);
  const failures = noFailures();
  const recommendation = session.recommend();
  const { total } = recommendation;
  const listed = session.list({ sort: "best", only: [], from: 0, count: total });
  const rows = [...listed.rows, ...recommendation.shortlist];

  for (const row of new Map(rows.map((r) => [r.houseId, r])).values()) {
    const broken = brokenBy(world, search, row, index);
    if (broken) failures["no home breaks a must, the budget or a firm limit"].push(broken);
    if (!index.houses.has(row.houseId)) continue;
    if (roomIdsOf(row).every((id) => index.rooms.has(id)))
      failures["every figure equals the stored record"].push(
        ...figureFailures(world, search, row, index),
      );
    if (row.stay.months !== search.months)
      failures["the stay used is the one said or assumed"].push(
        `${row.houseId}: ${String(row.stay.months)} months`,
      );
    if (row.stay.monthsAssumed !== (profile.home?.stayMonths === undefined))
      failures["the stay used is the one said or assumed"].push(
        `${row.houseId}: assumed is ${String(row.stay.monthsAssumed)}`,
      );
  }

  const shown = new Set<string>();
  for (const row of listed.rows) {
    const house = index.houses.get(row.houseId);
    if (!house) continue;
    const once = failures["each home once, and one advert per room"];
    if (shown.has(buildingOf(house))) once.push(`${row.houseId}: listed twice`);
    shown.add(buildingOf(house));
    const adverts = roomIdsOf(row).map((id) => index.rooms.get(id));
    const keys = new Set(adverts.map((room) => room && advertKey(room)));
    if (keys.size < adverts.length) once.push(`${row.houseId}: one room counted twice`);
  }
  if (listed.rows.length !== total || listed.total !== total)
    failures["each home once, and one advert per room"].push(
      `total ${String(total)}, listed ${String(listed.rows.length)}`,
    );

  for (const house of world.stored.houses) {
    if (shown.has(buildingOf(house))) continue;
    const rooms = index.roomsOf.get(house.houseId) ?? [];
    if (houseVerdict(world, search, house, rooms) === "pass")
      failures["no home that passes is missing"].push(`house ${house.houseId}`);
  }

  const reasons = Object.values(recommendation.excluded).reduce((sum, n) => sum + n, 0);
  const useful =
    total > 0 || recommendation.waiting.length > 0 || reasons > 0 || session.relax().length > 0;
  if (!useful) failures["something useful comes back"].push("nothing, and no reason");
  return failures;
}

const iso = (column: string): string => `to_json(${column}) #>> '{}'`;

async function loadStored(pool: Pool, sample: boolean): Promise<Stored> {
  const kind = sample ? "s.kind = 'sample'" : "s.kind <> 'sample'";
  const live = `${kind} AND s.enabled`;
  const houseLive = `${live} AND (h.expires_at IS NULL OR h.expires_at > now())`;
  const sources = await pool.query<SourceRecord>(`
    SELECT source_id AS "sourceId", name, url, kind, still_free AS "stillFree",
      gone_tau_days AS "goneTauDays", check_max_age_minutes AS "checkMaxAgeMinutes",
      photo_display AS "photoDisplay"
    FROM public.listing_sources s WHERE ${live} ORDER BY source_id`);
  const houses = await pool.query<HouseRecord>(`
    SELECT h.house_id::text AS "houseId", h.source_id AS "sourceId",
      h.duplicate_of::text AS "duplicateOf", h.operator, h.name_ja AS "nameJa",
      h.name_en AS "nameEn", h.url, h.home_type AS "homeType", h.locality_id AS "localityId",
      ST_Y(h.point) AS lat, ST_X(h.point) AS lon, h.access, h.year_built AS "yearBuilt",
      h.year_renovated AS "yearRenovated", h.residents, h.showers, h.facilities, h.facts,
      h.source_updated_on::text AS "sourceUpdatedOn", ${iso("h.expires_at")} AS "expiresAt",
      h.style, h.word_scores AS "wordScores", h.style_photos AS "stylePhotos", h.condition,
      h.condition_sd AS "conditionSd", h.looks
    FROM public.houses h JOIN public.listing_sources s USING (source_id)
    WHERE ${houseLive} ORDER BY h.house_id`);
  const rooms = await pool.query<RoomRecord>(`
    SELECT r.room_id::text AS "roomId", r.house_id::text AS "houseId", r.label,
      r.room_type AS "roomType", r.layout, r.size_sqm AS "sizeSqm", r.floor,
      r.own_bath AS "ownBath", r.own_toilet AS "ownToilet", r.own_kitchen AS "ownKitchen",
      r.furnished, r.rent_yen AS "rentYen", r.fees, r.rent_terms AS "rentTerms",
      r.min_months AS "minMonths", r.max_months AS "maxMonths", r.term_months AS "termMonths",
      r.available_from::text AS "availableFrom", r.status, r.bedrooms, r.facts,
      r.preview_url AS "previewUrl", r.advertiser,
      r.advert_updated_on::text AS "advertUpdatedOn", r.twin_of::text AS "twinOf",
      r.bait_risk AS "baitRisk", ${iso("r.first_seen_at")} AS "firstSeenAt",
      ${iso("r.last_seen_at")} AS "lastSeenAt", ${iso("r.checked_at")} AS "checkedAt",
      r.check_result AS "checkResult", ${iso("r.reported_gone_at")} AS "reportedGoneAt",
      r.style, r.word_scores AS "wordScores",
      CASE WHEN r.style IS NULL THEN 0 ELSE 3 END AS "stylePhotos", r.condition,
      r.condition_sd AS "conditionSd", r.looks
    FROM public.rooms r
    JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE ${houseLive} ORDER BY r.room_id`);
  const feePriors = await pool.query<FeePrior>(FEE_PRIORS_SQL);
  return {
    sources: sources.rows,
    houses: houses.rows,
    rooms: rooms.rows,
    feePriors: feePriors.rows,
  };
}

async function loadStationNames(pool: Pool): Promise<StationName[]> {
  const { rows } = await pool.query<StationName>(`
    SELECT g.station_group_id AS "stationGroupId", g.name_en AS "nameEn", g.name_ja AS "nameJa",
      count(m.rail_line_id)::int AS lines
    FROM public.station_groups g
    LEFT JOIN public.station_line_members m USING (station_group_id)
    GROUP BY g.station_group_id ORDER BY g.station_group_id`);
  return rows;
}

type TravelTimes = Map<string, Map<string, number>>;

async function loadTravelTimes(pool: Pool, destinations: readonly string[]): Promise<TravelTimes> {
  const { rows } = await pool.query<{ origin: string; destination: string; minutes: number }>(
    `SELECT from_station_group_id AS origin, to_station_group_id AS destination,
       minutes
     FROM public.station_travel_times
     WHERE period = 'peak' AND to_station_group_id = ANY($1)`,
    [destinations],
  );
  const times: TravelTimes = new Map(destinations.map((d) => [d, new Map([[d, 0]])]));
  for (const row of rows)
    if (row.origin !== row.destination) times.get(row.destination)!.set(row.origin, row.minutes);
  return times;
}

const houseMinutes = (house: HouseRecord, from: ReadonlyMap<string, number>): number => {
  const all = house.access.map((a) => a.walkMinutes + (from.get(a.stationGroupId) ?? Infinity));
  const least = Math.min(...all);
  return Number.isFinite(least) ? least : NaN;
};

type ComputeAnchorTimes = (
  anchors: Profile["anchors"],
  areas: readonly AreaFeatures[],
) => Promise<{ times: AnchorTimes; refused: { anchorId: string; message: string }[] }>;

export async function openWorld(pool: Pool, sample: boolean) {
  const [{ createComputeAnchorTimes }, { loadRailEdges }] = await Promise.all([
    importApiModule<{
      createComputeAnchorTimes: (deps: { pool: unknown; graphs: unknown }) => ComputeAnchorTimes;
    }>("agent/anchor-times.ts"),
    importApiModule<{ loadRailEdges: (pool: unknown) => Promise<RailEdgeRow[]> }>(
      "domain/transit/loader.ts",
    ),
  ]);
  const features = await loadLocalFeatureStore(pool);
  const computeAnchorTimes = createComputeAnchorTimes({
    pool,
    graphs: buildGraphs(await loadRailEdges(pool)),
  });
  return {
    features,
    computeAnchorTimes,
    stored: await loadStored(pool, sample),
    stations: await loadStationNames(pool),
  };
}

export type Opened = Awaited<ReturnType<typeof openWorld>>;

// The stored homes as one request sees them, with each home's own commute.
export async function worldFor(pool: Pool, opened: Opened, request: RequestCase, now: number) {
  const { features, stored, stations } = opened;
  const profile = withStations(request.profile, stations);
  const travel = await loadTravelTimes(
    pool,
    profile.anchors.map((a) => a.stationId!),
  );
  const destination = new Map(profile.anchors.map((a) => [a.id, travel.get(a.stationId!)!]));
  const sigma = new Map(
    features.areas.map((area) => {
      const error =
        area.access_confidence && features.params.commuteError?.[area.access_confidence];
      return [area.locality_id, error ? error.p90AbsErrorMinutes / 1.645 : 0];
    }),
  );
  const world: World = {
    stored,
    stations,
    minutes: (house, anchorId) => houseMinutes(house, destination.get(anchorId)!),
    commuteSd: (localityId) => sigma.get(localityId ?? "") ?? 0,
    today: new Date(now).toISOString().slice(0, 10),
  };
  return { world, profile };
}

// What the ranking gets when one request meets the stored homes.
export async function searchHomes(pool: Pool, opened: Opened, request: RequestCase) {
  const { features, stored } = opened;
  const now = Date.now();
  const { world, profile } = await worldFor(pool, opened, request, now);

  const engine = createEngine(features.areas, features.params, 1);
  const { times } = await opened.computeAnchorTimes(profile.anchors, features.areas);
  engine.setProfile(profile, times);
  const catalog = buildCatalog({
    ...stored,
    localityIds: features.areas.map((a) => a.locality_id),
  });
  const houses = new Map(stored.houses.map((h) => [h.houseId, h]));
  const minutes = Object.fromEntries(
    profile.anchors.map((anchor) => [
      anchor.id,
      Float32Array.from(catalog.houseIds, (id) => world.minutes(houses.get(id)!, anchor.id)),
    ]),
  );
  const placeStations = Object.fromEntries(
    (profile.home?.places ?? []).map(({ name }) => [
      name,
      stationsCalled(world, name).map((s) => s.stationGroupId),
    ]),
  );
  const inventory: HomeInventory = { parts: [{ catalog, minutes }], now, placeStations };
  return { world, profile, engine, inventory };
}

async function runCase(pool: Pool, opened: Opened, request: RequestCase): Promise<Failures> {
  const { world, profile, engine, inventory } = await searchHomes(pool, opened, request);
  return checkAnswer(world, profile, engine.homes(inventory));
}

interface Result {
  request: RequestCase;
  failures: Failures;
  error?: string;
}

const passed = (result: Result): number =>
  result.error ? 0 : CHECKS.filter((check) => result.failures[check].length === 0).length;

// Listed by kind of request, worst first.
function printResults(results: readonly Result[]): void {
  const kinds = new Map<string, Result[]>();
  for (const result of results) {
    const list = kinds.get(result.request.who);
    if (list) list.push(result);
    else kinds.set(result.request.who, [result]);
  }
  const share = (list: Result[]): number =>
    list.reduce((sum, r) => sum + passed(r), 0) / (list.length * CHECKS.length);
  for (const [kind, list] of [...kinds].sort((a, b) => share(a[1]) - share(b[1]))) {
    console.log(`${(100 * share(list)).toFixed(0).padStart(3)}%  ${kind} (${String(list.length)})`);
    for (const { request, failures, error } of list) {
      if (error) console.log(`        ${request.id}: ${error}`);
      for (const check of error ? [] : CHECKS) {
        const found = failures[check];
        if (found.length === 0) continue;
        console.log(`        ${request.id}: ${check} (${String(found.length)})`);
        for (const example of found.slice(0, 3)) console.log(`          ${example}`);
      }
    }
  }
}

const DEFAULT_MAX_YEN = 15;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const seed = parseFlagValue(argv, "--fresh");
  const sample = argv.includes("--sample");
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  await withPool(async (pool) => {
    const opened = await openWorld(pool, sample);
    const { stored, stations } = opened;
    if (stored.houses.length === 0)
      throw new Error(
        sample
          ? "No sample homes: run pnpm homes:seed-sample first."
          : "No stored homes; pass --sample to check against invented ones.",
      );
    if (argv.includes("--phrasings")) {
      const only = parseFlagValue(argv, "--only")?.split(",");
      const maxYen = Number(parseFlagValue(argv, "--max-yen") ?? DEFAULT_MAX_YEN);
      const requests = loadRequests().filter(({ id }) => !only || only.includes(id));
      await checkPhrasings({ pool, requests, stations, sample, maxYen });
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const requests = seed
      ? makeRequests({ seed, houses: stored.houses, rooms: stored.rooms, stations, today })
      : loadRequests();
    console.log(
      `${String(requests.length)} requests over ${String(stored.houses.length)} homes, ` +
        `${String(stored.rooms.length)} rooms${sample ? " (sample)" : ""}`,
    );
    const results: Result[] = [];
    for (const request of requests) {
      try {
        results.push({ request, failures: await runCase(pool, opened, request) });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        results.push({ request, failures: noFailures(), error });
      }
    }
    printResults(results);
    const clean = results.filter((r) => passed(r) === CHECKS.length).length;
    console.log(`${String(clean)} of ${String(results.length)} requests pass every check.`);
    if (clean < results.length) process.exitCode = 1;
  });
}

runIfMain(import.meta.url, main, "message-only");
