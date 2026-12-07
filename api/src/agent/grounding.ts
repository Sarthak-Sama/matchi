// Grounding check: every unit-bearing figure in the reply must match a number
// from this turn's tool results or the profile, after result-shape rounding
// (rent to 1,000 yen, whole minutes, whole percents). A line that names areas
// may only quote figures of those areas (or figures that belong to no area).
// Claims are checked too: a known area name must come from this turn's results
// or the shortlist, and "cheapest" and the like must hold among the areas of
// this turn's results. Spelled-out numbers ("five minutes") count as figures.
import { extractFigures, matches, near, parseNumber } from "./figures.js";
import type { Figure } from "./figures.js";
import { hasToolMarkup, systemPromptLeak } from "./reply-safety.js";

type ClaimKind = "area_name" | "superlative" | "system_leak";

/** A claim the results do not back; it names a thing in the reply, not a number. */
interface FailedClaim {
  raw: string;
  kind: ClaimKind;
}

export type GroundingIssue = Figure | FailedClaim;

/** A number from a tool result, with the closest enclosing area_id if there was one. */
interface Fact {
  value: number;
  areaId?: string;
}

interface AreaName {
  name: string;
  areaId: string;
}

interface CollectedNumbers {
  facts: Fact[];
  /** Array lengths, usable only as area counts. */
  counts: number[];
  /** name_en / name_ja of the areas in the results. */
  areaNames: AreaName[];
  areaIds: string[];
  /** Per area in the results: the figures a superlative can be checked against. */
  fields: Map<string, AreaFields>;
}

type SuperlativeField = "rent" | "commute" | "road_rail_exposure" | "safety";
type AreaFields = Partial<Record<SuperlativeField, number>>;

export type GroundingResult =
  { pass: true; markup: boolean } | { pass: false; unmatched: GroundingIssue[]; markup: boolean };

const NUMBER_IN_STRING = /\d[\d,]*(?:\.\d+)?/g;
const ID_KEY = /(^|_)id$/;
const NAME_KEY = /^name_(en|ja)$/;

export function collectNumbers(sources: readonly unknown[]): CollectedNumbers {
  const facts = new Map<string, Fact>();
  const counts = new Set<number>();
  const names = new Map<string, AreaName>();
  const areaIds = new Set<string>();
  const fields = new Map<string, AreaFields>();
  const seen = new Set<object>();
  const addFact = (value: number, areaId: string | undefined): void => {
    if (Number.isFinite(value))
      facts.set(
        `${areaId ?? ""}|${String(value)}`,
        areaId === undefined ? { value } : { value, areaId },
      );
  };
  const walk = (node: unknown, key: string, areaId: string | undefined): void => {
    if (typeof node === "number") {
      addFact(node, areaId);
    } else if (typeof node === "string") {
      if (areaId !== undefined && NAME_KEY.test(key) && node !== "") {
        names.set(`${areaId}|${node}`, { name: node, areaId });
      }
      // Digits inside an id ("anchor_2", "poi:123") are not figures.
      if (ID_KEY.test(key)) return;
      for (const token of node.normalize("NFKC").match(NUMBER_IN_STRING) ?? [])
        addFact(parseNumber(token), areaId);
    } else if (node !== null && typeof node === "object") {
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        counts.add(node.length);
        for (const item of node) walk(item, key, areaId);
      } else {
        const own = (node as Record<string, unknown>)["area_id"];
        const scope = typeof own === "string" ? own : areaId;
        if (typeof own === "string") {
          areaIds.add(own);
          fields.set(own, { ...fields.get(own), ...fieldsOf(node as Record<string, unknown>) });
        }
        for (const [k, v] of Object.entries(node)) walk(v, k, scope);
      }
    }
  };
  for (const source of sources) walk(source, "", undefined);
  return {
    facts: [...facts.values()],
    counts: [...counts],
    areaNames: [...names.values()],
    areaIds: [...areaIds],
    fields,
  };
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

// Reads the shortlist item shape: rent_yen, commute_minutes and features in breakdown.features.
function fieldsOf(item: Record<string, unknown>): AreaFields {
  const features =
    (item["breakdown"] as { features?: Record<string, unknown> } | undefined)?.features ?? {};
  const out: AreaFields = {};
  const set = (field: SuperlativeField, v: unknown): void => {
    const n = num(v);
    if (n !== undefined) out[field] = n;
  };
  set("rent", item["rent_yen"]);
  set("commute", item["commute_minutes"]);
  set("road_rail_exposure", features["road_rail_exposure"]);
  set("safety", features["safety"]);
  return out;
}

// Sentences end at . ! ? followed by a space, or at 。！？; table rows are lines.
const SENTENCE_END = /(?<=[.!?])\s+|(?<=[。！？])/;

function splitLines(reply: string): string[] {
  return reply
    .split("\n")
    .flatMap((row) => row.split(SENTENCE_END))
    .filter((line) => line.trim() !== "");
}

function mentions(line: string, name: string): boolean {
  const text = line.toLowerCase();
  const needle = name.normalize("NFKC").toLowerCase();
  if (!text.includes(needle)) return false;
  if (!/^[\x20-\x7e]+$/.test(needle)) return text.includes(needle);
  // A short English name must not match inside another word ("ota" in "total").
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(text);
}

function namedIn(line: string, areaNames: readonly AreaName[]): AreaName[] {
  const hits = areaNames.filter((n) => mentions(line, n.name));
  return hits.filter((n) => !onlyInsideLongerName(line, n, hits));
}

const areasNamedIn = (line: string, areaNames: readonly AreaName[]): Set<string> =>
  new Set(namedIn(line, areaNames).map((n) => n.areaId));

const fold = (name: string) => name.normalize("NFKC").toLowerCase();

/** 中野 inside 東中野 is not a mention of 中野: true when every occurrence sits inside a longer matched name. */
function onlyInsideLongerName(line: string, area: AreaName, hits: readonly AreaName[]): boolean {
  const name = fold(area.name);
  const longer = hits
    .map((h) => fold(h.name))
    .filter((h) => h.length > name.length && h.includes(name));
  if (longer.length === 0) return false;
  const rest = longer.reduce((text, h) => text.split(h).join(" "), line.toLowerCase());
  return !mentions(rest, area.name);
}

function unmatchedFigures(line: string, previous: string, collected: CollectedNumbers): Figure[] {
  // "Rent is 46,000 yen" after a line naming the area refers back to it.
  const named = new Set([
    ...areasNamedIn(line, collected.areaNames),
    ...areasNamedIn(previous, collected.areaNames),
  ]);
  const pool = collected.facts.filter(
    (f) => named.size === 0 || f.areaId === undefined || named.has(f.areaId),
  );
  const values = pool.map((f) => f.value);
  return extractFigures(line).filter((figure) => !matches(figure, values, collected.counts));
}

// "cheapest" and the like: which field decides, and whether the lowest or the highest value wins.
const SUPERLATIVES: readonly { field: SuperlativeField; best: "min" | "max"; pattern: RegExp }[] = [
  {
    field: "rent",
    best: "min",
    pattern: /cheapest|least expensive|lowest[- ]rent|most affordable|最も安い|一番安い|最安/i,
  },
  {
    field: "commute",
    best: "min",
    pattern:
      /closest to (?:work|the office|campus|school)|shortest (?:commute|trip)|quickest commute|最も通勤時間が短い|通勤が一番短い/i,
  },
  {
    field: "road_rail_exposure",
    best: "max",
    pattern: /quietest|calmest|most peaceful|最も静か|一番静か/i,
  },
  { field: "safety", best: "max", pattern: /safest|最も安全|一番安全/i },
];

/** A superlative next to a named area must hold for one of the areas named, among the areas the reply names that have that figure. */
function unmatchedSuperlatives(
  line: string,
  collected: CollectedNumbers,
  replyNamed: ReadonlySet<string>,
): FailedClaim[] {
  const named = areasNamedIn(line, collected.areaNames);
  if (named.size === 0) return [];
  const failed: FailedClaim[] = [];
  for (const { field, best, pattern } of SUPERLATIVES) {
    const word = pattern.exec(line)?.[0];
    if (word === undefined) continue;
    // "Cheapest of these": the comparison set is the areas the reply itself names,
    // or every area of the results when the reply names fewer than two of them.
    const valueOf = (f: AreaFields | undefined) => (f?.[field] === undefined ? [] : [f[field]]);
    const ofReply = [...replyNamed].flatMap((id) => valueOf(collected.fields.get(id)));
    const values = ofReply.length >= 2 ? ofReply : [...collected.fields.values()].flatMap(valueOf);
    const mine = [...named].flatMap((id) => valueOf(collected.fields.get(id)));
    if (values.length < 2 || mine.length === 0) continue;
    const top = best === "min" ? Math.min(...values) : Math.max(...values);
    if (!mine.some((v) => near(v, top))) failed.push({ raw: word, kind: "superlative" });
  }
  return failed;
}

/** A known area that is neither in this turn's results, nor on the shortlist, nor something the person or the profile already said. */
function unknownAreaNames(
  line: string,
  known: readonly AreaName[],
  allowed: ReadonlySet<string>,
  echoed: string,
): FailedClaim[] {
  const seen = new Set<string>();
  return namedIn(line, known).flatMap((n) => {
    if (allowed.has(n.areaId) || seen.has(n.name) || mentions(echoed, n.name)) return [];
    seen.add(n.name);
    return [{ raw: n.name, kind: "area_name" as const }];
  });
}

export function knownAreaNames(
  areas: readonly {
    locality_id: string;
    name_en: string | null;
    name_ja: string;
    ward_name_en?: string | null;
    ward_name_ja?: string | null;
  }[],
): AreaName[] {
  // A locality that shares its ward's name (世田谷 in 世田谷区) is said as the ward far more often than as the locality.
  const wards = new Set(
    areas
      .flatMap((a) => [a.ward_name_en, a.ward_name_ja, a.ward_name_ja?.replace(/区$/, "")])
      .flatMap((w) => (w ? [fold(w)] : [])),
  );
  return areas.flatMap((a) =>
    [a.name_en, a.name_ja].flatMap((name) =>
      name && !wards.has(fold(name)) ? [{ name, areaId: a.locality_id }] : [],
    ),
  );
}

export function checkGrounding(input: {
  reply: string;
  toolResults: readonly unknown[];
  profile?: unknown;
  /** Every area name in the data (id and name_en / name_ja); without it area names are not checked. */
  knownAreas?: readonly AreaName[];
  /** Area ids of the shortlist in state: they may be named without a tool result this turn. */
  shortlist?: readonly string[];
  /** The person's message: a name they used may be said back. */
  userMessage?: string;
  /** The static system prompt; a reply that repeats part of it fails. */
  systemPrompt?: string;
}): GroundingResult {
  const collected = collectNumbers([...input.toolResults, input.profile]);
  const markup = hasToolMarkup(input.reply);
  const allowed = new Set([...collected.areaIds, ...(input.shortlist ?? [])]);
  const echoed = `${input.userMessage ?? ""} ${JSON.stringify(input.profile ?? "")}`.normalize(
    "NFKC",
  );
  // One-character names ("中") are too common in running text to count as a mention.
  const known = (input.knownAreas ?? []).filter((n) => n.name.length >= 2);
  const reply = input.reply.normalize("NFKC");
  const replyNamed = areasNamedIn(reply, collected.areaNames);
  const lines = splitLines(reply);
  const unmatched: GroundingIssue[] = lines.flatMap((line, i) => [
    ...unmatchedFigures(line, lines[i - 1] ?? "", collected),
    ...unmatchedSuperlatives(line, collected, replyNamed),
    ...unknownAreaNames(line, known, allowed, echoed),
  ]);
  const leak =
    input.systemPrompt === undefined ? null : systemPromptLeak(input.reply, input.systemPrompt);
  if (leak !== null) unmatched.push({ raw: leak, kind: "system_leak" });
  return unmatched.length === 0 ? { pass: true, markup } : { pass: false, unmatched, markup };
}
