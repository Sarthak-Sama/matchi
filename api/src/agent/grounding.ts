import { extractFigures, matches, near, parseNumber } from "./figures.js";
import type { Figure } from "./figures.js";
import { hasToolMarkup, systemPromptLeak } from "./reply-safety.js";

type ClaimKind = "area_name" | "superlative" | "system_leak" | "home_claim";

interface FailedClaim {
  raw: string;
  kind: ClaimKind;
  why?: string;
}

export type GroundingIssue = Figure | FailedClaim;

interface Fact {
  value: number;
  areaId?: string;
}

export interface AreaName {
  name: string;
  areaId: string;
}

interface CollectedNumbers {
  facts: Fact[];
  counts: number[];
  areaNames: AreaName[];
  areaIds: string[];
  fields: Map<string, AreaFields>;
}

type SuperlativeField = "rent" | "commute" | "road_rail_exposure" | "safety";
type AreaFields = Partial<Record<SuperlativeField, number>>;

export type GroundingResult =
  { pass: true; markup: boolean } | { pass: false; unmatched: GroundingIssue[]; markup: boolean };

const NUMBER_IN_STRING = /\d[\d,]*(?:\.\d+)?/g;
const ID_KEY = /(^|_)id$/;
const NAME_KEY = /^name_(en|ja)$/;
const MIN_AREA_NAME_LENGTH = 2;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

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
  const walkString = (text: string, key: string, areaId: string | undefined): void => {
    if (areaId !== undefined && NAME_KEY.test(key) && text !== "") {
      names.set(`${areaId}|${text}`, { name: text, areaId });
    }
    if (ID_KEY.test(key)) return;
    for (const token of text.normalize("NFKC").match(NUMBER_IN_STRING) ?? [])
      addFact(parseNumber(token), areaId);
  };
  const walkArray = (items: unknown[], key: string, areaId: string | undefined): void => {
    if (seen.has(items)) return;
    seen.add(items);
    counts.add(items.length);
    for (const item of items) walk(item, key, areaId);
  };
  const walkRecord = (record: Record<string, unknown>, areaId: string | undefined): void => {
    if (seen.has(record)) return;
    seen.add(record);
    const own = record["area_id"];
    if (typeof own === "string") {
      areaIds.add(own);
      fields.set(own, { ...fields.get(own), ...fieldsOf(record) });
    }
    const scope = typeof own === "string" ? own : areaId;
    for (const [childKey, child] of Object.entries(record)) walk(child, childKey, scope);
  };
  const walk = (node: unknown, key: string, areaId: string | undefined): void => {
    if (typeof node === "number") addFact(node, areaId);
    else if (typeof node === "string") walkString(node, key, areaId);
    else if (Array.isArray(node)) walkArray(node, key, areaId);
    else if (isRecord(node)) walkRecord(node, areaId);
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

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function shortlistFeatures(item: Record<string, unknown>): Record<string, unknown> {
  const { breakdown } = item;
  const features = isRecord(breakdown) ? breakdown["features"] : undefined;
  return isRecord(features) ? features : {};
}

function fieldsOf(item: Record<string, unknown>): AreaFields {
  const features = shortlistFeatures(item);
  const out: AreaFields = {};
  const set = (field: SuperlativeField, value: unknown): void => {
    const number = finiteNumber(value);
    if (number !== undefined) out[field] = number;
  };
  set("rent", item["rent_yen"]);
  set("commute", item["commute_minutes"]);
  set("road_rail_exposure", features["road_rail_exposure"]);
  set("safety", features["safety"]);
  return out;
}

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

function fieldValues(fields: Iterable<AreaFields | undefined>, field: SuperlativeField): number[] {
  const values: number[] = [];
  for (const areaFields of fields) {
    const value = areaFields?.[field];
    if (value !== undefined) values.push(value);
  }
  return values;
}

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
    const fieldsOfAreas = (ids: Iterable<string>) => [...ids].map((id) => collected.fields.get(id));
    const ofReply = fieldValues(fieldsOfAreas(replyNamed), field);
    const values = ofReply.length >= 2 ? ofReply : fieldValues(collected.fields.values(), field);
    const mine = fieldValues(fieldsOfAreas(named), field);
    if (values.length < 2 || mine.length === 0) continue;
    const top = best === "min" ? Math.min(...values) : Math.max(...values);
    if (!mine.some((v) => near(v, top))) failed.push({ raw: word, kind: "superlative" });
  }
  return failed;
}

export function unknownAreaNames(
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
  const wardNames = new Set(
    areas
      .flatMap((a) => [a.ward_name_en, a.ward_name_ja, a.ward_name_ja?.replace(/区$/, "")])
      .flatMap((ward) => (ward ? [fold(ward)] : [])),
  );
  return areas.flatMap((a) =>
    [a.name_en, a.name_ja].flatMap((name) =>
      name && !wardNames.has(fold(name)) ? [{ name, areaId: a.locality_id }] : [],
    ),
  );
}

export function checkGrounding(input: {
  reply: string;
  toolResults: readonly unknown[];
  profile?: unknown;
  knownAreas?: readonly AreaName[];
  shortlist?: readonly string[];
  userMessage?: string;
  systemPrompt?: string;
}): GroundingResult {
  const collected = collectNumbers([...input.toolResults, input.profile]);
  const markup = hasToolMarkup(input.reply);
  const allowed = new Set([...collected.areaIds, ...(input.shortlist ?? [])]);
  const echoed = `${input.userMessage ?? ""} ${JSON.stringify(input.profile ?? "")}`.normalize(
    "NFKC",
  );
  const known = (input.knownAreas ?? []).filter((n) => n.name.length >= MIN_AREA_NAME_LENGTH);
  const reply = input.reply.normalize("NFKC");
  const replyNamed = areasNamedIn(reply, collected.areaNames);
  const lines = splitLines(reply);
  const unmatched: GroundingIssue[] = lines.flatMap((line, i) => [
    ...unmatchedFigures(line, lines[i - 1] ?? "", collected),
    ...unmatchedSuperlatives(line, collected, replyNamed),
    ...unknownAreaNames(line, known, allowed, echoed),
  ]);
  if (input.systemPrompt !== undefined) {
    const leak = systemPromptLeak(input.reply, input.systemPrompt);
    if (leak !== null) unmatched.push({ raw: leak, kind: "system_leak" });
  }
  return unmatched.length === 0 ? { pass: true, markup } : { pass: false, unmatched, markup };
}
