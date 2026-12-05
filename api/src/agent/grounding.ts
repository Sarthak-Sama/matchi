// Grounding check: every unit-bearing figure in the reply must match a number
// from this turn's tool results or the profile, after result-shape rounding
// (rent to 1,000 yen, whole minutes, whole percents). A line that names areas
// may only quote figures of those areas (or figures that belong to no area).
// H3: claims are checked too. A known area name must come from this turn's
// results or the shortlist, and "cheapest" and the like must hold among the
// areas of this turn's results. Spelled-out numbers ("five minutes") count as figures.

export type FigureUnit = "yen" | "minutes" | "hours" | "percent" | "count";

export type ClaimKind = "area_name" | "superlative" | "system_leak";

export interface Figure {
  raw: string;
  value: number;
  unit: FigureUnit;
  /** Set on a failed claim, which carries no figure (value NaN); absent on a figure. */
  kind?: ClaimKind;
}

/** A number from a tool result, with the closest enclosing area_id if there was one. */
export interface Fact {
  value: number;
  areaId?: string;
}

export interface AreaName {
  name: string;
  areaId: string;
}

export interface CollectedNumbers {
  facts: Fact[];
  /** Array lengths, usable only as area counts. */
  counts: number[];
  /** name_en / name_ja of the areas in the results. */
  areaNames: AreaName[];
  /** Every area_id in the results. */
  areaIds: string[];
  /** Per area in the results: the figures a superlative can be checked against. */
  fields: Map<string, AreaFields>;
}

export type SuperlativeField = "rent" | "commute" | "road_rail_exposure" | "safety";
type AreaFields = Partial<Record<SuperlativeField, number>>;

export type GroundingResult =
  | { pass: true; markup: boolean }
  | { pass: false; unmatched: Figure[]; markup: boolean };

const NUMBER_IN_STRING = /\d[\d,]*(?:\.\d+)?/g;
const ID_KEY = /(^|_)id$/;
const NAME_KEY = /^name_(en|ja)$/;

function parseNumber(token: string): number {
  return Number(token.replace(/,/g, ""));
}

export function collectNumbers(sources: readonly unknown[]): CollectedNumbers {
  const facts = new Map<string, Fact>();
  const counts = new Set<number>();
  const names = new Map<string, AreaName>();
  const areaIds = new Set<string>();
  const fields = new Map<string, AreaFields>();
  const seen = new Set<object>();
  const addFact = (value: number, areaId: string | undefined): void => {
    if (Number.isFinite(value)) facts.set(`${areaId ?? ""}|${String(value)}`, areaId === undefined ? { value } : { value, areaId });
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
      for (const token of node.normalize("NFKC").match(NUMBER_IN_STRING) ?? []) addFact(parseNumber(token), areaId);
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
  return { facts: [...facts.values()], counts: [...counts], areaNames: [...names.values()], areaIds: [...areaIds], fields };
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The shortlist item shape (tools.ts): rent_yen, commute_minutes and the yen value of a feature in breakdown.features. */
function fieldsOf(item: Record<string, unknown>): AreaFields {
  const features = ((item["breakdown"] as { features?: Record<string, unknown> } | undefined)?.features ?? {});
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

const FIGURE =
  /(¥\s*)?(\d[\d,]*(?:\.\d+)?)\s*(万|千|k\b)?\s*(円|yen\b|jpy\b|minutes?\b|mins?\b|分|hours?\b|hrs?\b|h\b|時間|%|percent\b|パーセント|(?:areas?|neighbou?rhoods?|options|candidates)\b|エリア)?/gi;

const MULTIPLIER: Record<string, number> = { 万: 10_000, 千: 1_000, k: 1_000 };

function unitOf(suffix: string | undefined): FigureUnit | undefined {
  if (!suffix) return undefined;
  const s = suffix.toLowerCase();
  if (s === "円" || s === "yen" || s === "jpy") return "yen";
  if (s === "分" || s.startsWith("min")) return "minutes";
  if (s === "時間" || s.startsWith("h")) return "hours";
  if (s === "%" || s === "percent" || s === "パーセント") return "percent";
  return "count";
}

const ONES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const WORD = `(?:${[...Object.keys(TENS), ...Object.keys(ONES)].join("|")})`;
// "five", "twenty-five", "a hundred", "one hundred": 1 to 100.
const NUMBER_WORDS = `(?:${WORD}(?:[\\s-]${WORD})?|(?:a|one)\\s+hundred|hundred)`;
const SPELLED = new RegExp(
  `(?<![a-z])(${NUMBER_WORDS})(\\s+thousand)?\\s+(yen|minutes?|mins?|hours?|hrs?|percent)\\b`,
  "gi",
);

function wordsToNumber(words: string): number {
  if (/hundred/i.test(words)) return 100;
  return words
    .toLowerCase()
    .split(/[\s-]+/)
    .reduce((sum, w) => sum + (TENS[w] ?? ONES[w] ?? 0), 0);
}

const KANJI: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const SPELLED_JA = /([一二三四五六七八九十百]+)(万円|分|時間|パーセント|円)/g;

/** 1 to 100: 五, 十五, 二十五, 百. NaN when the shape is not a number. */
function kanjiToNumber(text: string): number {
  if (text === "百") return 100;
  const [tens, ones, extra] = text.split("十");
  if (extra !== undefined || text.includes("百")) return NaN;
  const digit = (d: string | undefined): number => (d === "" || d === undefined ? 0 : (KANJI[d] ?? NaN));
  if (ones === undefined) return digit(tens);
  return (tens === "" ? 1 : digit(tens)) * 10 + digit(ones);
}

/** "five minutes", "twenty thousand yen", "五分": the figure the words stand for, with the words as raw so they can be quoted back. */
function spelledFigures(reply: string): Figure[] {
  const figures: Figure[] = [];
  for (const m of reply.matchAll(SPELLED)) {
    const [raw, words = "", thousand, suffix = ""] = m;
    const unit = unitOf(suffix);
    if (unit === undefined || (thousand && unit !== "yen")) continue;
    const value = wordsToNumber(words) * (thousand ? 1000 : 1);
    figures.push({ raw: raw.trim(), value, unit });
  }
  for (const m of reply.matchAll(SPELLED_JA)) {
    const [raw, numeral = "", suffix = ""] = m;
    const n = kanjiToNumber(numeral);
    if (!Number.isFinite(n)) continue;
    figures.push(suffix === "万円" ? { raw, value: n * 10_000, unit: "yen" } : { raw, value: n, unit: unitOf(suffix) ?? "count" });
  }
  return figures;
}

export function extractFigures(reply: string): Figure[] {
  const figures: Figure[] = spelledFigures(reply.normalize("NFKC"));
  for (const match of reply.normalize("NFKC").matchAll(FIGURE)) {
    const [whole, yenPrefix, digits = "", multiplier, suffix] = match;
    const scale = multiplier ? MULTIPLIER[multiplier.toLowerCase()] ?? 1 : 1;
    let unit = unitOf(suffix);
    // "¥82,000", "8.2万" and "8.2万円" are yen; a bare "82k" is not a figure.
    if (yenPrefix || multiplier === "万" || multiplier === "千") unit = unit === undefined || unit === "yen" ? "yen" : unit;
    if (unit === undefined) continue;
    if (unit !== "yen" && multiplier && !yenPrefix) continue;
    const base = parseNumber(digits);
    if (!Number.isFinite(base)) continue;
    const value = unit === "yen" ? Math.round(base * scale) : base;
    figures.push({ raw: whole.trim(), value, unit });
  }
  return figures;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

function matches(figure: Figure, values: readonly number[], counts: readonly number[]): boolean {
  const { value } = figure;
  const any = (test: (candidate: number) => boolean): boolean => values.some(test);
  switch (figure.unit) {
    case "yen":
      // A negative breakdown term is written without its sign ("-4,900 yen" reads as 4,900).
      return any((c) => near(Math.abs(c), value) || near(Math.round(Math.abs(c) / 1000) * 1000, value));
    case "minutes":
      return any((c) => near(c, value) || near(Math.round(c), value));
    case "hours":
      // An hours figure may restate a minutes value ("1.5 hours" for 90).
      return any((c) => near(c, value) || near(Math.round(c), value * 60));
    case "percent":
      return any(
        (c) => near(c, value) || near(Math.round(c), value) || (c >= 0 && c <= 1 && near(Math.round(c * 100), value)),
      );
    case "count":
      return any((c) => near(c, value)) || counts.includes(value);
  }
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
  const longer = hits.map((h) => fold(h.name)).filter((h) => h.length > name.length && h.includes(name));
  if (longer.length === 0) return false;
  const rest = longer.reduce((text, h) => text.split(h).join(" "), line.toLowerCase());
  return !mentions(rest, area.name);
}

function unmatchedFigures(line: string, previous: string, collected: CollectedNumbers): Figure[] {
  // "Rent is 46,000 yen" after a line naming the area refers back to it.
  const named = new Set([...areasNamedIn(line, collected.areaNames), ...areasNamedIn(previous, collected.areaNames)]);
  const pool = collected.facts.filter((f) => named.size === 0 || f.areaId === undefined || named.has(f.areaId));
  const values = pool.map((f) => f.value);
  return extractFigures(line).filter((figure) => !matches(figure, values, collected.counts));
}

// "cheapest" and the like: which field decides, and whether the lowest or the highest value wins.
const SUPERLATIVES: readonly { field: SuperlativeField; best: "min" | "max"; pattern: RegExp }[] = [
  { field: "rent", best: "min", pattern: /cheapest|least expensive|lowest[- ]rent|most affordable|最も安い|一番安い|最安/i },
  { field: "commute", best: "min", pattern: /closest to (?:work|the office|campus|school)|shortest (?:commute|trip)|quickest commute|最も通勤時間が短い|通勤が一番短い/i },
  { field: "road_rail_exposure", best: "max", pattern: /quietest|calmest|most peaceful|最も静か|一番静か/i },
  { field: "safety", best: "max", pattern: /safest|最も安全|一番安全/i },
];

/** A superlative next to a named area must hold for one of the areas named, among the areas the reply names that have that figure. */
function unmatchedSuperlatives(line: string, collected: CollectedNumbers, replyNamed: ReadonlySet<string>): Figure[] {
  const named = areasNamedIn(line, collected.areaNames);
  if (named.size === 0) return [];
  const failed: Figure[] = [];
  for (const { field, best, pattern } of SUPERLATIVES) {
    const word = pattern.exec(line)?.[0];
    if (word === undefined) continue;
    // "Cheapest of these": the comparison set is the areas the reply itself names,
    // or every area of the results when the reply names fewer than two of them.
    const valueOf = (f: AreaFields | undefined) => (f?.[field] === undefined ? [] : [f[field]]);
    const ofReply = [...replyNamed].flatMap((id) => valueOf(collected.fields.get(id)));
    const values = ofReply.length >= 2 ? ofReply : [...collected.fields.values()].flatMap(valueOf);
    const mine = [...named].flatMap((id) => {
      const v = collected.fields.get(id)?.[field];
      return v === undefined ? [] : [v];
    });
    if (values.length < 2 || mine.length === 0) continue;
    const top = best === "min" ? Math.min(...values) : Math.max(...values);
    if (!mine.some((v) => near(v, top))) failed.push({ raw: word, value: NaN, unit: "count", kind: "superlative" });
  }
  return failed;
}

/** A known area that is neither in this turn's results, nor on the shortlist, nor something the person or the profile already said. */
function unknownAreaNames(line: string, known: readonly AreaName[], allowed: ReadonlySet<string>, echoed: string): Figure[] {
  const seen = new Set<string>();
  return namedIn(line, known).flatMap((n) => {
    if (allowed.has(n.areaId) || seen.has(n.name) || mentions(echoed, n.name)) return [];
    seen.add(n.name);
    return [{ raw: n.name, value: NaN, unit: "count" as const, kind: "area_name" as const }];
  });
}

// Model tool-call markup written as plain text (DeepSeek DSML and similar):
// "<｜DSML｜ ...", fullwidth "＜", zero-width characters or spaces in between,
// "<tool_call>", "<function_calls>", "<｜tool▁calls▁begin｜>".
export const TOOL_MARKUP =
  /[<＜][\s\u200B-\u200D\uFEFF]*[｜|]|[｜|][\s\u200B-\u200D\uFEFF]*DSML|<[\s\u200B-\u200D\uFEFF]*\/?[\s\u200B-\u200D\uFEFF]*(?:tool_?calls?|function_?calls?|invoke)\b|tool[▁_ ]calls?[▁_ ]begin/i;

export const hasToolMarkup = (text: string): boolean => TOOL_MARKUP.test(text);

/** E16: this many contiguous characters of the static system prompt in a reply count as a leak. */
export const SYSTEM_LEAK_CHARS = 40;
// Sentences the prompt tells the model to say word for word; they are not a leak.
const SANCTIONED_PHRASES = [
  "Which of these feels like the better fit?",
  "Rent is modelled from the housing survey and adjusted to listings; travel times are estimates.",
  "the list rests on typical preferences so far",
];
const squash = (text: string): string => text.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();

/** The first run of SYSTEM_LEAK_CHARS characters the reply shares with the prompt, or null. */
export function systemPromptLeak(reply: string, systemPrompt: string): string | null {
  // A separator in place of each sanctioned sentence keeps a window from spanning the gap.
  const prompt = SANCTIONED_PHRASES.reduce((text, phrase) => text.replaceAll(squash(phrase), "\0"), squash(systemPrompt));
  const text = squash(reply);
  for (let i = 0; i + SYSTEM_LEAK_CHARS <= text.length; i++) {
    const window = text.slice(i, i + SYSTEM_LEAK_CHARS);
    if (prompt.includes(window)) return window;
  }
  return null;
}

/** The names of every area, for `knownAreas`. */
export function knownAreaNames(
  areas: readonly { locality_id: string; name_en: string | null; name_ja: string; ward_name_en?: string | null; ward_name_ja?: string | null }[],
): AreaName[] {
  // A locality that shares its ward's name (世田谷 in 世田谷区) is said as the ward far more often than as the locality.
  const wards = new Set(
    areas.flatMap((a) => [a.ward_name_en, a.ward_name_ja, a.ward_name_ja?.replace(/区$/, "")]).flatMap((w) => (w ? [fold(w)] : [])),
  );
  return areas.flatMap((a) =>
    [a.name_en, a.name_ja].flatMap((name) => (name && !wards.has(fold(name)) ? [{ name, areaId: a.locality_id }] : [])),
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
  const echoed = `${input.userMessage ?? ""} ${JSON.stringify(input.profile ?? "")}`.normalize("NFKC");
  // One-character names ("中") are too common in running text to count as a mention.
  const known = (input.knownAreas ?? []).filter((n) => n.name.length >= 2);
  const reply = input.reply.normalize("NFKC");
  const replyNamed = areasNamedIn(reply, collected.areaNames);
  const lines = splitLines(reply);
  const unmatched = lines.flatMap((line, i) => [
    ...unmatchedFigures(line, lines[i - 1] ?? "", collected),
    ...unmatchedSuperlatives(line, collected, replyNamed),
    ...unknownAreaNames(line, known, allowed, echoed),
  ]);
  const leak = input.systemPrompt === undefined ? null : systemPromptLeak(input.reply, input.systemPrompt);
  if (leak !== null) unmatched.push({ raw: leak, value: NaN, unit: "count", kind: "system_leak" });
  return unmatched.length === 0 ? { pass: true, markup } : { pass: false, unmatched, markup };
}
