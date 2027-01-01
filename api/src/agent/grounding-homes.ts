import { FACTS, FACT_KEYS, FEE_KEYS, factsIn } from "@tokyo/shared";
import type { FactKey, FeeKey, Profile } from "@tokyo/shared";

import { homeFigures, withDigits } from "./home-figures.js";
import type { HomeFigure, HomeUnit } from "./home-figures.js";
import { hasToolMarkup, systemPromptLeak } from "./reply-safety.js";
import { unknownAreaNames } from "./grounding.js";
import type { AreaName, GroundingIssue, GroundingResult } from "./grounding.js";
import { FEE_WORDS, factLabel } from "./tool-format-homes.js";

// What this turn's tools said, by home. A figure in the reply must belong to the home it is said
// about, so nothing is pooled between homes.

interface Fact {
  // Null when the tools gave no unit for it, as for areas.
  unit: HomeUnit | null;
  value: number | string;
  field: string;
}

interface Known {
  names: string[];
  facts: Fact[];
  fees: Map<string, number | "none" | "not stated">;
  looks: string[];
  yes: Set<string>;
  no: Set<string>;
}

interface Source {
  homes: Map<string, Known>;
  areas: Map<string, Known>;
  // Said about the whole search.
  overall: Fact[];
  // Why the most homes were left out, in the last search.
  topReason: string | null;
  wanted: Fact[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

const newKnown = (): Known => ({
  names: [],
  facts: [],
  fees: new Map(),
  looks: [],
  yes: new Set(),
  no: new Set(),
});

const UNIT_OF_KEY: readonly [RegExp, HomeUnit][] = [
  [/(?:^|_)yen$/, "yen"],
  [/(?:^|_)minutes$/, "minutes"],
  [/_sqm$/, "sqm"],
  [/_months$/, "months"],
  [/_percent$/, "percent"],
  [/_days$/, "days"],
  [/^built_year$/, "year"],
  [/^floor$/, "floor"],
  [/^rank$/, "rank"],
  [/_count$/, "count"],
];
const unitOfKey = (key: string): HomeUnit | null =>
  UNIT_OF_KEY.find(([pattern]) => pattern.test(key))?.[1] ?? null;

const NAME_KEYS = new Set(["name_en", "name_ja"]);

function readHomeFields(record: Record<string, unknown>, known: Known): void {
  const { wishes, fees, photos_show, advert_says_yes, advert_says_no } = record;
  known.looks.push(...textList(photos_show));
  const met = isRecord(wishes) ? wishes : {};
  for (const label of [...textList(advert_says_yes), ...textList(met["met"])]) known.yes.add(label);
  for (const label of [...textList(advert_says_no), ...textList(met["not_met"])]) {
    known.no.add(label);
  }
  if (!isRecord(fees)) return;
  for (const [fee, state] of Object.entries(fees)) {
    if (isRecord(state) && typeof state["yen"] === "number") known.fees.set(fee, state["yen"]);
    if (state === "none" || state === "not stated") known.fees.set(fee, state);
  }
}

function collect(results: readonly unknown[]): Source {
  const source: Source = {
    homes: new Map(),
    areas: new Map(),
    overall: [],
    topReason: null,
    wanted: [],
  };
  const seen = new Set<object>();
  const knownBy = (map: Map<string, Known>, id: string): Known => {
    const known = map.get(id) ?? newKnown();
    map.set(id, known);
    return known;
  };
  const walk = (node: unknown, key: string, scope: Known | null, isTheirs: boolean): void => {
    const facts = scope?.facts ?? source.overall;
    if (typeof node === "number") {
      facts.push({ unit: unitOfKey(key), value: node, field: key });
    } else if (typeof node === "string") {
      if (NAME_KEYS.has(key)) {
        if (node !== "") scope?.names.push(node);
        return;
      }
      // Someone else's words prove nothing, and an id is not a figure.
      if (isTheirs || /(^|_)id$/.test(key)) return;
      if (key === "layout") {
        facts.push({ unit: "layout", value: node, field: key });
        facts.push({ unit: "count", value: Number.parseInt(node, 10), field: "bedrooms" });
      }
      const read = homeFigures(readable(node.normalize("NFKC")));
      for (const { unit, value } of read) facts.push({ unit, value, field: key });
    } else if (Array.isArray(node)) {
      if (seen.has(node)) return;
      seen.add(node);
      source.overall.push({ unit: "count", value: node.length, field: `${key}_listed` });
      for (const item of node) walk(item, key, scope, isTheirs);
    } else if (isRecord(node)) {
      if (seen.has(node)) return;
      seen.add(node);
      let own = scope;
      if (typeof node["home_id"] === "string") {
        own = knownBy(source.homes, node["home_id"]);
        readHomeFields(node, own);
      } else if (typeof node["area_id"] === "string") {
        own = knownBy(source.areas, node["area_id"]);
      }
      for (const [childKey, child] of Object.entries(node)) {
        walk(
          child,
          childKey,
          own,
          isTheirs || (childKey === "untrusted_text" && key !== "name" && key !== "names"),
        );
      }
    }
  };
  for (const result of results) {
    walk(result, "", null, false);
    const leftOut: unknown = isRecord(result) ? result["left_out"] : undefined;
    const most: unknown = Array.isArray(leftOut) ? leftOut[0] : undefined;
    if (isRecord(most) && typeof most["why"] === "string") source.topReason = most["why"];
  }
  return source;
}

const WISH_UNITS: Partial<Record<FactKey, HomeUnit>> = {
  size_sqm: "sqm",
  bedrooms: "count",
  floor: "floor",
  built_year: "year",
  walk_minutes: "minutes",
};

const thisYear = (): number => new Date().getFullYear();

// The person's own numbers. They may be repeated as a limit, never as a fact about a home.
function wantedBy(profile: Profile, message: string): Fact[] {
  const facts: Fact[] = [];
  const add = (unit: HomeUnit, value: number | string | undefined, field: string): void => {
    if (value !== undefined) facts.push({ unit, value, field });
  };
  const { home } = profile;
  add("yen", profile.budget?.value, "budget");
  add("yen", profile.budget?.rather, "budget");
  add("minutes", profile.commuteCap?.value, "travel");
  for (const anchor of profile.anchors) add("minutes", anchor.cap?.value, "travel");
  add("layout", profile.layout, "layout");
  for (const layout of home?.layouts ?? []) add("layout", layout, "layout");
  add("yen", home?.moveInBudget?.value, "move_in");
  add("yen", home?.maxDeposit?.value, "deposit");
  add("yen", home?.maxKeyMoney?.value, "key money");
  add("months", home?.stayMonths, "stay");
  add("date", home?.moveInBy?.slice(5), "date");
  add("count", home?.party?.people, "people");
  add("count", home?.party?.bedrooms, "bedrooms");
  for (const place of home?.places ?? []) add("minutes", place.maxWalk, "walk");
  for (const { fact, min, max } of home?.wishes ?? []) {
    for (const value of [min, max]) {
      const unit = WISH_UNITS[fact];
      if (value === undefined || unit === undefined) continue;
      add(unit, value, fact);
      if (fact === "built_year") add("age", thisYear() - value, fact);
    }
  }
  for (const { unit, value } of homeFigures(withDigits(message.normalize("NFKC")))) {
    add(unit, value, "said");
  }
  return facts;
}

// Which home a piece of the reply is about

interface Mention {
  ids: string[];
  from: number;
  to: number;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface NamePattern {
  pattern: RegExp;
  ids: string[];
}

function namePatterns(homes: ReadonlyMap<string, Known>): NamePattern[] {
  const byName = new Map<string, Set<string>>();
  for (const [id, { names }] of homes) {
    for (const name of names) {
      const key = name.normalize("NFKC");
      if (key.length > 1) byName.set(key, (byName.get(key) ?? new Set()).add(id));
    }
  }
  // Longest first, so "Hinata House 185" is not read as "Hinata House 18".
  return [...byName]
    .sort(([a], [b]) => b.length - a.length)
    .map(([name, ids]) => ({
      pattern: new RegExp(`(?<![A-Za-z0-9])${escaped(name)}(?![A-Za-z0-9])`, "gi"),
      ids: [...ids],
    }));
}

function takeNames(
  text: string,
  patterns: readonly NamePattern[],
): { rest: string; mentions: Mention[] } {
  let rest = text;
  const mentions: Mention[] = [];
  for (const { pattern, ids } of patterns) {
    rest = rest.replace(pattern, (name, at: number) => {
      mentions.push({ ids, from: at, to: at + name.length });
      return "\u0001".repeat(name.length);
    });
  }
  return { rest, mentions: mentions.sort((a, b) => a.from - b.from) };
}

// Names are taken out before number words become digits: 三軒茶屋 in a name is not three houses.
// That can move what follows, so each name is found again.
function readPiece(raw: string, patterns: readonly NamePattern[]): ReturnType<typeof takeNames> {
  const { rest: unread, mentions } = takeNames(raw, patterns);
  const rest = readable(unread);
  let at = 0;
  const moved = mentions.map(({ ids, from, to }) => {
    const start = rest.indexOf("\u0001", at);
    at = start + to - from;
    return { ids, from: start, to: at };
  });
  return { rest, mentions: moved };
}

// Everyone: what is said must hold for each of them.
interface Scope {
  ids: string[];
  isEach: boolean;
}

const ORDINAL: readonly [RegExp, number][] = [
  [
    /\b(?:top|best|first|strongest) (?:pick|match|fit|choice|option|one)\b|\bthe first (?=is|has|costs)|#1\b|1位|一番のおすすめ/i,
    1,
  ],
  [/\b(?:second|runner-up)\b|#2\b|2位|2番目/i, 2],
  [/\bthird\b|#3\b|3位|3番目/i, 3],
];
const EVERYONE =
  /\b(?:all|every|both|they|these|none|neither|each (?:of|one|home|place|flat|house|room|advert|was|is|has))\b|すべて|全て|全部|どれも|いずれも|どちらも|両方|とも/i;
// The people, not the homes.
const PEOPLE =
  /\b(?:each|both|all|every one) of (?:you|us)\b|\byou (?:both|all)\b|\beach person\b|\bboth (?:people|rooms)\b|[二三四2-4]人とも/gi;
const saysEveryone = (text: string): boolean => EVERYONE.test(text.replace(PEOPLE, " "));
const LEADS_IN = /^\W*(?:at|for|with|by|in|under|just|only|on)\b/i;
const JOINS_NAMES = /^[\s,、&・/]*(?:and|or|と|や|both)?[\s,、*]*$/i;

const byRank = (homes: ReadonlyMap<string, Known>, rank: number): string[] =>
  [...homes].flatMap(([id, { facts }]) =>
    facts.some((f) => f.field === "rank" && f.value === rank) ? [id] : [],
  );

const isJoined = (text: string, mentions: readonly Mention[]): boolean =>
  mentions.slice(1).every((next, i) => JOINS_NAMES.test(text.slice(mentions[i]!.to, next.from)));

// Checking one piece

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

function agrees({ unit, value, isRounded }: HomeFigure, fact: Fact): boolean {
  const known = fact.value;
  if (typeof value === "string" || typeof known === "string") {
    return unit === fact.unit && value === known;
  }
  if (unit === "age") {
    if (fact.unit === "months") return near(known, value * 12);
    const age = thisYear() - known;
    return fact.unit === "year"
      ? near(age, value) || near(age - 1, value)
      : fact.unit === "age" && near(known, value);
  }
  const isSameUnit = fact.unit === unit || fact.unit === null || unit === "bare";
  if (!isSameUnit) return false;
  const size = Math.abs(known);
  if (near(size, value)) return true;
  if (unit === "yen") return isRounded && near(Math.round(size / 1000) * 1000, value);
  if (unit === "minutes" && value >= 60) return near(Math.round(size / 6) * 6, value);
  return near(Math.round(size), value) && unit !== "count";
}

const FEE_PATTERNS: Record<FeeKey, RegExp> = {
  common: /common (?:service )?fee|management fee|maintenance fee|管理費|共益費/gi,
  utilities: /utilit(?:y|ies)|光熱費/gi,
  deposit: /deposit|敷金/gi,
  key_money: /key money|礼金/gi,
  agency: /(?:agency|agent|broker(?:age)?)(?:'s|s)? fee|仲介手数料/gi,
  guarantor: /guarantor (?:company )?fee|guarant(?:or|ee) company|保証(?:会社|料)/gi,
  cleaning: /cleaning(?: fee)?|清掃費|クリーニング/gi,
  contract: /contract fee|事務手数料/gi,
  renewal: /renewal(?: fee)?|更新料/gi,
};
// A total that has the fee inside it is not the fee.
const HAS_INSIDE = /includ|incl\.|\bwith\b|\bplus\b|込|含/i;
const HAS_INSIDE_ALREADY = /includ|incl\.|込|含/i;
const NEAR_FEE_CHARS = 30;
// The monthly cost a home is given with already has its monthly fees inside.
const IN_THE_MONTHLY: ReadonlySet<string> = new Set([FEE_WORDS.common, FEE_WORDS.utilities]);
const ON_TOP =
  /\b(?:plus|on top|extra|adds?|added|additional|another)\b|別途|に加え|プラス|さらに|另[收加付]|外加/i;
const NOTHING_BEFORE = /(?:\bno|\bzero|\bwithout(?: any)?|\bfree of|\bfree|¥0|0円の?)[\s-]*$/i;
const NOTHING_AFTER =
  /^[\s,:：はがも]*(?:(?:is|are|fee is|=)\s*)?(?:free\b|zero\b|none\b|nothing\b|waived|¥0(?![\d,])|0円|0\s*yen\b|なし|無し|無料|ゼロ|不要|かかりません)/i;
const UNKNOWN_AFTER =
  /^[\s:：はがも代]*(?:不明|未定|記載|含ま|別|(?:is|are)?(?:n['’]t| not)\s+(?:stated|known|given|listed|included)|(?:is |are )?(?:extra|separate))/i;
const saysNone = ({ from, to }: FeeSaid, text: string): boolean =>
  NOTHING_BEFORE.test(text.slice(0, from)) || NOTHING_AFTER.test(text.slice(to));
const UNSURE =
  /\bask|\bcheck\b|\bnever (?:says?|states?|mentions?)|\bno adverts? (?:says?|states?|mentions?)|confirm|whether|\bif\b|not (?:stated|shown|known|clear|listed|mentioned|confirmed)|(?:does|do|did|has|have|is|are|was|ca|could)(?:n['’]?t| not) (?:say|state|mention|tell|show|list|been|confirm|judge|know|yet)|\bunknown|unclear|no (?:mention|photos?|word)|silent|確認|不明|記載|わから|分から|かどうか|聞い|問い合わせ|未定/i;
const WISHED =
  /\byou(?:r|['’]d)?\b|\b(?:asked|wanted|needs?|must|prefer|looking for|require)|希望|条件|必須|ご要望/i;
const HAS =
  /\b(?:has|have|with|comes|includes?|allows?|accepts?|offers?)\b|あり|付き|可能?|です|ます/i;

const LEFT_UNSAID =
  /\b(?:neither|nor|none|no|not|never)\b.*\b(?:mention|state|say|said|list|confirm|specif)|n['’]t (?:mention|state|say|list|confirm|specif)/i;
const PERHAPS = /\b(?:may|might)\b|かもしれ/i;
const isOpen = (text: string): boolean =>
  UNSURE.test(text) || LEFT_UNSAID.test(text) || PERHAPS.test(text);

// "Travel time rules out most": only the limit that left out the most homes may be named.
const RULES_OUT_MOST =
  /\b(?:rul|knock|cut|filter|screen|exclud|leav|left)\w*\b.*\bmost\b|\bmost\b.*\b(?:ruled|left|cut|knocked|filtered|screened|excluded)\b|\bbiggest (?:limit|filter|obstacle|reason)|(?:最も|一番)(?:多|絞)/i;
const REASONS: readonly [said: RegExp, why: RegExp][] = [
  [/travel|commut|trip|minutes|distance|\bfar\b|通勤|移動|時間/i, /travel/],
  [/distance|\bplaces?\b|\bareas?\b|neighbou?rhood|\bnear|\bwalk|場所|エリア|地域|駅/i, /places/],
  [/budget|\brent|monthly|予算|家賃/i, /budget/],
  [/\bsmall|\bsize|m2|広さ|面積/i, /small/],
  [/bedroom|free rooms|寝室|部屋数/i, /bedroom/],
];

interface Piece {
  // Part of a list of what adverts leave out: "Not stated: lift, balcony".
  isInUnsureList?: boolean;
  // As written, for the correction and for cutting it out.
  raw: string;
  // Digits for number words, and names blanked out.
  text: string;
  mentions: Mention[];
  scope: Scope | null;
}

interface FeeSaid {
  fee: string;
  from: number;
  to: number;
}

function feesIn(text: string): FeeSaid[] {
  return FEE_KEYS.flatMap((key) =>
    [...text.matchAll(FEE_PATTERNS[key])].map((m) => ({
      fee: FEE_WORDS[key],
      from: m.index,
      to: m.index + m[0].length,
    })),
  );
}

// The fee an amount is given for, when the words tie the two together.
function feeOf(figure: HomeFigure, fees: readonly FeeSaid[], text: string): string | null {
  let best: { fee: string; gap: number } | null = null;
  for (const said of fees) {
    if (saysNone(said, text) || UNKNOWN_AFTER.test(text.slice(said.to))) continue;
    const { fee, from, to } = said;
    const isBefore = from > figure.at;
    const between = isBefore ? text.slice(figure.at, from) : text.slice(to, figure.at);
    if (between.length > NEAR_FEE_CHARS || HAS_INSIDE.test(between)) continue;
    if (!best || between.length < best.gap) best = { fee, gap: between.length };
  }
  return best?.fee ?? null;
}

// "Allowing 45 minutes opens 12 more": what a change would do, not what a home has.
const CHANGES =
  /\b(?:open|more|add|rais|allow|stretch|extend|increas|chang|relax|loosen|accept|drop|giv)\w*\b|増|広げ|延ば|伸ば|上げ|変え|緩め|にすると|にすれば/i;
const CHANGE_FIELDS =
  /^(?:new_limit_yen|new_limit_minutes|more_yen|more_homes_count|buildings_count|contracts_count)$/;

// "Under ¥80,000" or "within 30 minutes": the person's own limit, and true of the home.
const AT_MOST =
  /\b(?:under|within|below|up to|at most|max(?:imum)?|or less|less than|no more than|inside|budget|limit|cap)\b|以内|以下|まで|予算|上限|未満/i;
const AT_LEAST =
  /\b(?:at least|or more|or larger|or higher|minimum|over|above|more than)\b|以上|超/i;
const ASKED =
  /\byou (?:asked|wanted|said|gave|set|need|had)|\byour (?:¥|\d)|希望|条件|ご指定|おっしゃ/i;
// "Nothing fits ¥60,000": the limit, said of no home at all.
const NOTHING =
  /\b(?:nothing|none)\b|\bno (?:[a-z-]+ ){0,3}(?:homes?|flats?|apartments?|houses?|rooms?|places?|studios?|one)\b|ありません|見つかりません|(?:は|が)な(?:い|く|かった)/i;
const CONTRAST =
  /\b(?:small|tight|short|far|big|large)\w*\b[^,]*\b(?:than|from|for|of) an?\b|\bnot (?:an?|the|your)\b|\brather than\b|\binstead of\b|ではな|ではあり/i;
const LIMIT_FIELDS: Partial<Record<HomeUnit, RegExp>> = {
  yen: /^monthly_yen$|^monthly_together_yen$|^move_in_cash_yen$/,
  minutes: /^minutes$|^station_walk_minutes$/,
  sqm: /^size_sqm$/,
};

function holdsFor(figure: HomeFigure, known: Known, isUpper: boolean): boolean {
  const field = LIMIT_FIELDS[figure.unit];
  if (!field || typeof figure.value !== "number") return true;
  const values = known.facts.flatMap((f) =>
    field.test(f.field) && typeof f.value === "number" ? [f.value] : [],
  );
  if (values.length === 0) return false;
  const limit = figure.value;
  return values.some((value) => (isUpper ? value <= limit : value >= limit));
}

function isTheirLimit(
  figure: HomeFigure,
  piece: Piece,
  about: readonly Known[],
  wanted: readonly Fact[],
): boolean {
  if (!wanted.some((fact) => agrees(figure, fact))) return false;
  if (piece.mentions.length === 0 && NOTHING.test(piece.text)) return true;
  const isUpper = AT_MOST.test(piece.text);
  if (isUpper || AT_LEAST.test(piece.text)) {
    return about.every((known) => holdsFor(figure, known, isUpper));
  }
  if (figure.unit === "layout") return about.length === 0 || CONTRAST.test(piece.text);
  if (figure.unit === "count") return about.length === 0;
  return ASKED.test(piece.text);
}

const LOOK_WORDS =
  /\b(?:modern|contemporary|bright|sunny|airy|sun-?lit|stylish|cosy|cozy|minimal(?:ist)?|dated|retro|traditional|elegant|sleek|charming|beautiful|gorgeous|pretty|clean|tidy|spotless|warm wood|well[- ]kept|freshly|quiet|peaceful|noisy|sound-?proof(?:ed)?)\b|モダン|明るい|日当たり|おしゃれ|お洒落|綺麗|きれい|清潔|レトロ|落ち着いた|静か|かわいい|美しい/gi;
const OVERCLAIM =
  /\bperfect(?:ly)?\b|\bguaranteed\b|\b(?:cheapest|best|lowest)\b[^.]{0,30}\bin (?:all of )?tokyo\b|完璧|東京(?:で|都内で)?(?:一番|最も|最)安|絶対に/i;
const MODELLED =
  /\bmodel+ed\b|housing survey|adjusted to listings|住宅統計|(?:家賃|賃料).*(?:推定|概算|推計)/i;
const LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|jp|net|org)\b/i;

interface Best {
  pattern: RegExp;
  field: string;
  pick: "min" | "max";
}
const AMONG_PICKS =
  /\bof (?:the|these|those)\b(?! whole)|\bpicks?\b|\b(?:the|these) (?:two|three|four)\b|[二三四2-4](?:件|つ)の(?:中|うち)/i;
const BEST: readonly Best[] = [
  {
    pattern: /\bcheapest|lowest (?:rent|monthly|cost)|least expensive|最安|(?:一番|最も)安/i,
    field: "monthly_yen",
    pick: "min",
  },
  {
    pattern:
      /shortest (?:commute|trip|journey)|quickest (?:commute|trip)|closest to (?:work|the office)|通勤が(?:一番|最も)短/i,
    field: "minutes",
    pick: "min",
  },
  {
    pattern: /\b(?:largest|biggest|roomiest|most space)\b|(?:一番|最も)広|最も大き/i,
    field: "size_sqm",
    pick: "max",
  },
  { pattern: /\bnewest\b|(?:一番|最も)新し/i, field: "built_year", pick: "max" },
];

const FACT_WORDS = FACT_KEYS.filter((key) => FACTS[key].kind === "boolean")
  // "Available now" says when, not what the advert lists.
  .filter((key) => key !== "move_in_now")
  .map((key) => ({
    key,
    label: factLabel(key),
    pattern: new RegExp(`\\b${escaped(factLabel(key))}\\b`, "i"),
  }));
// "Ground floor or a lift" is one claim: it says neither that the room is on floor 1 nor that
// there is a lift. It is swapped for a mark with no floor or lift in its words.
const GROUND_OR_LIFT = new RegExp(
  [
    String.raw`\b(?:ground|first|1st)[ -]floor,? or (?:(?:a|an|has|with) )*(?:lift|elevator)\b`,
    String.raw`\b(?:lift|elevator),? or (?:(?:on|the) )*(?:ground|first|1st)[ -]floor\b`,
    String.raw`(?:1|一)階(?:のお?部屋)?(?:か|、?または|、?もしくは|、?あるいは)[、,]?エレベーター?ー?(?:付き?|あり|有り?)?`,
  ].join("|"),
  "gi",
);
const GROUND_MARK = "⟨stairfree⟩";
const readable = (text: string): string => withDigits(text.replace(GROUND_OR_LIFT, GROUND_MARK));

const NEGATED = /\b(?:no|not|without|lacks?|isn['’]?t|aren['’]?t|n['’]t)\s+(?:\w+\s+){0,2}$/i;

// Yes or no for each fact the words claim.
function factsClaimed(said: string): Map<string, boolean> {
  const claimed = new Map<string, boolean>();
  const [before, ...after] = said.split(GROUND_MARK);
  if (after.length > 0) {
    const isDenied = NEGATED.test(before!) || /^(?:では|じゃ)(?:ない|ありません)/.test(after[0]!);
    claimed.set(factLabel("ground_or_lift"), !isDenied);
  }
  const text = [before, ...after].join(" ");
  for (const [key, value] of Object.entries(factsIn(text)) as [FactKey, boolean][]) {
    if (key !== "move_in_now") claimed.set(factLabel(key), value);
  }
  for (const { label, pattern } of FACT_WORDS) {
    const found = pattern.exec(text);
    if (found) claimed.set(label, !NEGATED.test(text.slice(0, found.index)));
  }
  // An advert's "elevator" is our "lift"; one said to be missing is not one it has.
  for (const [label] of claimed) {
    const negated = new RegExp(
      `\\b(?:no|without|lacks?)\\s+(?:\\w+\\s+)?(?:${label === "lift" ? "lift|elevator" : escaped(label)})`,
      "i",
    );
    if (negated.test(text)) claimed.set(label, false);
  }
  return claimed;
}

const STATED_WISH = (known: Known, label: string, value: boolean): boolean => {
  // A wish to avoid something is stored as "without …".
  if (value) return known.yes.has(label) || known.no.has(`without ${label}`);
  return known.no.has(label) || known.yes.has(`without ${label}`);
};

class HomeChecker {
  private readonly patterns: NamePattern[];
  private readonly areaPatterns: NamePattern[];
  // The homes this reply names, which "both" and "all three" are about.
  private named: string[] = [];

  constructor(private readonly source: Source) {
    this.patterns = namePatterns(source.homes);
    this.areaPatterns = namePatterns(source.areas);
  }

  check(reply: string): GroundingIssue[] {
    const issues: GroundingIssue[] = [];
    this.named = [...new Set(this.homesIn(reply))];
    let current: Scope | null = null;
    let columns: (string[] | null)[] = [];
    for (const line of reply.split("\n")) {
      if (/^\s*\|/.test(line)) {
        const cells = line.split("|").slice(1);
        const named = cells.map((cell) => this.homesIn(cell));
        if (named.filter((ids) => ids.length > 0).length > 1) {
          columns = named.map((ids) => (ids.length > 0 ? ids : null));
          continue;
        }
        const rowHome = named.find((ids) => ids.length > 0);
        cells.forEach((cell, i) => {
          const ids = rowHome ?? columns[i];
          issues.push(...this.checkPiece(this.piece(cell, ids ? { ids, isEach: true } : null)));
        });
        continue;
      }
      columns = [];
      for (const sentence of line.split(/(?<=[.!?][*"'”’)]*)\s+|(?<=[。！？])/)) {
        const raws = sentence.split(
          /(?<=[,;:]\s)(?!or (?:an? )?(?:lift|elevator))|(?<=[、；：])(?<!(?:階か|または|もしくは|あるいは)、)|\s(?=(?:while|whereas|but|and|though|versus|vs\.?)\s)|\s[–—]\s/,
        );
        let isUnsure = false;
        raws.forEach((raw, i) => {
          if (raw.trim() === "") return;
          const later = raws
            .slice(i + 1)
            .map((next) => this.homesIn(next))
            .find((ids) => ids.length > 0);
          const { piece, next } = this.scoped(raw, current, later);
          current = next;
          isUnsure = UNSURE.test(piece.text) || (isUnsure && !HAS.test(piece.text));
          piece.isInUnsureList = isUnsure;
          issues.push(...this.checkPiece(piece));
        });
      }
    }
    return issues;
  }

  private homesIn(text: string): string[] {
    return takeNames(text, this.patterns).mentions.flatMap((m) => m.ids);
  }

  private piece(raw: string, scope: Scope | null): Piece {
    const { rest, mentions } = readPiece(raw, this.patterns);
    return { raw: raw.trim(), text: rest, mentions, scope };
  }

  private scoped(
    raw: string,
    current: Scope | null,
    later: string[] | undefined,
  ): { piece: Piece; next: Scope | null } {
    const piece = this.piece(raw, null);
    const { mentions, text } = piece;
    if (mentions.length > 0) {
      const isEach = isJoined(text, mentions);
      const ids = isEach ? mentions.flatMap((m) => m.ids) : mentions.at(-1)!.ids;
      const isOneName = mentions.length === 1;
      piece.scope = { ids: [...new Set(ids)], isEach: isEach && !isOneName };
      return { piece, next: piece.scope };
    }
    const ranked = ORDINAL.find(([pattern]) => pattern.test(text));
    const ofRank = ranked ? byRank(this.source.homes, ranked[1]) : [];
    const everyone = [...this.source.homes].flatMap(([id, { facts }]) =>
      facts.some((f) => f.field === "monthly_yen") ? [id] : [],
    );
    if (later && (LEADS_IN.test(text) || current === null)) {
      piece.scope = { ids: later, isEach: false };
      return { piece, next: current };
    }
    if (ofRank.length > 0) piece.scope = { ids: ofRank, isEach: false };
    else if (saysEveryone(text) && everyone.length > 0)
      piece.scope = { ids: this.named.length > 1 ? this.named : everyone, isEach: true };
    else if (current === null && everyone.length === 1)
      piece.scope = { ids: everyone, isEach: true };
    else piece.scope = current;
    // "All three" speaks for one piece; the next one is still about the home before it.
    const isPassing = piece.scope !== null && saysEveryone(text) && ofRank.length === 0;
    return { piece, next: isPassing ? current : piece.scope };
  }

  // The homes one figure is said about: with several names in a piece, the one before it.
  private homesAt(piece: Piece, at: number): { known: Known[]; isEach: boolean } {
    const { mentions, scope } = piece;
    if (!scope) return { known: [], isEach: false };
    let ids = scope.ids;
    if (mentions.length > 1 && !scope.isEach) {
      ids = (mentions.filter((m) => m.from < at).at(-1) ?? mentions[0]!).ids;
    }
    return { known: ids.map((id) => this.source.homes.get(id)!), isEach: scope.isEach };
  }

  private checkPiece(piece: Piece): GroundingIssue[] {
    const issue = (why: string): GroundingIssue => ({ raw: piece.raw, kind: "home_claim", why });
    const { text } = piece;
    if (OVERCLAIM.test(text)) return [issue("nobody can promise that")];
    if (MODELLED.test(text)) return [issue("a home's rent is what its advert states")];
    if (LINK.test(text)) return [issue("no links or web addresses")];
    const why =
      this.wrongFigure(piece) ??
      this.wrongZero(piece) ??
      this.wrongFact(piece) ??
      this.wrongLook(piece) ??
      this.wrongBest(piece) ??
      this.wrongReason(piece);
    return why === null ? [] : [issue(why)];
  }

  private wrongFigure(piece: Piece): string | null {
    const { text } = piece;
    const fees = feesIn(text);
    for (const figure of homeFigures(text)) {
      const { known, isEach } = this.homesAt(piece, figure.at);
      const holds = (test: (home: Known) => boolean): boolean =>
        known.length > 0 && (isEach ? known.every(test) : known.some(test));
      const fee = figure.unit === "yen" ? feeOf(figure, fees, text) : null;
      const isOfHome = holds((home) =>
        fee === null
          ? home.facts.some((fact) => agrees(figure, fact))
          : agreesWithFee(figure, home.fees.get(fee)),
      );
      const isCountedTwice =
        fee !== null &&
        IN_THE_MONTHLY.has(fee) &&
        ON_TOP.test(text) &&
        !HAS_INSIDE_ALREADY.test(text);
      if (isCountedTwice) return `the monthly cost already includes the ${fee}`;
      if (isOfHome) continue;
      if (isTheirLimit(figure, piece, known, this.source.wanted)) continue;
      const isAboutLeftOut = RULES_OUT_MOST.test(text) && piece.mentions.length === 0;
      if (isAboutLeftOut && this.source.wanted.some((fact) => agrees(figure, fact))) continue;
      if (fee !== null) return `the ${fee} given for that home is not this amount`;
      const isOverall = this.source.overall.some((fact) => agrees(figure, fact));
      const isAboutAll = figure.unit === "count" || known.length === 0 || figure.unit === "rank";
      if (isOverall && isAboutAll) continue;
      const isChange = this.source.overall.some(
        (fact) => CHANGE_FIELDS.test(fact.field) && agrees(figure, fact),
      );
      if (isChange && CHANGES.test(text) && piece.mentions.length === 0) continue;
      if (figure.unit === "count" && figure.value === 1) continue;
      if (this.isOfNamedArea(piece, figure)) continue;
      return known.length === 0
        ? "a figure needs the home's exact name beside it"
        : "no tool gave that home this figure";
    }
    return null;
  }

  private isOfNamedArea(piece: Piece, figure: HomeFigure): boolean {
    const { mentions } = takeNames(piece.text, this.areaPatterns);
    if (piece.mentions.length > 0) return false;
    const named = mentions.flatMap((m) => m.ids);
    const ids = named.length > 0 ? named : [...this.source.areas.keys()].slice(0, 1);
    return ids.some((id) => this.source.areas.get(id)!.facts.some((fact) => agrees(figure, fact)));
  }

  // "No key money" is a fact about a home, and only true when somebody stated it.
  private wrongZero(piece: Piece): string | null {
    const { text } = piece;
    for (const said of feesIn(text)) {
      if (!saysNone(said, text) || UNSURE.test(text)) continue;
      const { fee } = said;
      const { known, isEach } = this.homesAt(piece, said.from);
      const isNone = (home: Known): boolean => home.fees.get(fee) === "none";
      if (known.length === 0 && WISHED.test(text)) continue;
      const holds = known.length > 0 && (isEach ? known.every(isNone) : known.some(isNone));
      if (!holds) return `nobody stated that there is no ${fee}`;
    }
    return null;
  }

  private wrongFact(piece: Piece): string | null {
    const { text } = piece;
    if (!piece.scope || piece.isInUnsureList || isOpen(text)) return null;
    if (WISHED.test(text) && !HAS.test(text)) return null;
    for (const [label, value] of factsClaimed(text)) {
      const at = Math.max(0, text.toLowerCase().indexOf(label));
      const { known, isEach } = this.homesAt(piece, at);
      const holds = (home: Known): boolean => STATED_WISH(home, label, value);
      if (!(isEach ? known.every(holds) : known.some(holds))) {
        return `that home's advert doesn't state this about "${label}"`;
      }
    }
    return null;
  }

  private wrongLook(piece: Piece): string | null {
    const { text } = piece;
    if (!piece.scope || piece.isInUnsureList || isOpen(text)) return null;
    if (WISHED.test(text) && !HAS.test(text)) return null;
    for (const found of text.matchAll(LOOK_WORDS)) {
      const word = found[0].toLowerCase();
      const { known, isEach } = this.homesAt(piece, found.index);
      const isSeen = (home: Known): boolean =>
        home.looks.some((look) => look.toLowerCase().includes(word));
      if (!(isEach ? known.every(isSeen) : known.some(isSeen))) {
        return `no photo or advert shows that it is "${word}"`;
      }
    }
    return null;
  }

  private wrongReason({ text }: Piece): string | null {
    const top = this.source.topReason;
    if (top === null || !RULES_OUT_MOST.test(text)) return null;
    const named = REASONS.filter(([said]) => said.test(text));
    if (named.length === 0 || named.some(([, why]) => why.test(top))) return null;
    return `what left out the most homes is "${top}"`;
  }

  private picks(): Known[] {
    return [...this.source.homes.values()].filter(({ facts }) =>
      facts.some((fact) => fact.field === "rank"),
    );
  }

  private wrongBest(piece: Piece): string | null {
    for (const { pattern, field, pick } of BEST) {
      const found = pattern.exec(piece.text);
      if (!found || !piece.scope || piece.scope.isEach) continue;
      const valuesOf = (homes: Iterable<Known>): number[] =>
        [...homes].flatMap(({ facts }) =>
          facts.flatMap((f) => (f.field === field && typeof f.value === "number" ? [f.value] : [])),
        );
      const among = AMONG_PICKS.test(piece.text) ? this.picks() : [];
      const all = valuesOf(among.length > 1 ? among : this.source.homes.values());
      const mine = valuesOf(this.homesAt(piece, found.index).known);
      if (all.length < 2 || mine.length === 0) continue;
      const best = pick === "min" ? Math.min(...all) : Math.max(...all);
      if (!mine.includes(best)) return `another home is ahead on that`;
    }
    return null;
  }
}

function agreesWithFee(
  figure: HomeFigure,
  fee: number | "none" | "not stated" | undefined,
): boolean {
  if (fee === "none") return figure.value === 0;
  if (typeof fee !== "number") return false;
  return agrees(figure, { unit: "yen", value: fee, field: "fee" });
}

const MIN_AREA_NAME_LENGTH = 2;
// Areas called "water supply", "centre", "June" and "coast".
const ORDINARY_WORDS = new Set(["水道", "中央", "六月", "海岸"]);

export function checkHomeGrounding(input: {
  reply: string;
  toolResults: readonly unknown[];
  profile: Profile;
  // Homes on the page whose figures were not asked for in this turn.
  shownNames?: ReadonlyMap<string, readonly string[]>;
  knownAreas?: readonly AreaName[];
  userMessage?: string;
  systemPrompt?: string;
}): GroundingResult {
  const source = collect(input.toolResults);
  source.wanted = wantedBy(input.profile, input.userMessage ?? "");
  for (const [id, names] of input.shownNames ?? []) {
    if (!source.homes.has(id)) source.homes.set(id, { ...newKnown(), names: [...names] });
  }
  const reply = input.reply.normalize("NFKC");
  const unmatched = new HomeChecker(source).check(reply);
  const echoed = [
    input.userMessage,
    input.profile,
    input.toolResults,
    [...source.homes.values()].map((h) => h.names),
  ]
    .map((part) => JSON.stringify(part ?? ""))
    .join(" ")
    .normalize("NFKC");
  const known = (input.knownAreas ?? []).filter(
    ({ name }) => name.length >= MIN_AREA_NAME_LENGTH && !ORDINARY_WORDS.has(name),
  );
  // One name of an area allows the other.
  const spoken = known.filter(({ name }) => echoed.includes(name)).map(({ areaId }) => areaId);
  const allowed = new Set([...source.areas.keys(), ...spoken]);
  for (const line of reply.split("\n")) {
    unmatched.push(...unknownAreaNames(line, known, allowed, echoed));
  }
  if (input.systemPrompt !== undefined) {
    const leak = systemPromptLeak(input.reply, input.systemPrompt);
    if (leak !== null) unmatched.push({ raw: leak, kind: "system_leak" });
  }
  const markup = hasToolMarkup(input.reply);
  return unmatched.length === 0 ? { pass: true, markup } : { pass: false, unmatched, markup };
}

// Whether this turn's tools spoke about homes at all.
export const saysHomes = (toolResults: readonly unknown[]): boolean =>
  /"(?:home_id|homes_that_fit_count|matching_count)"/.test(JSON.stringify(toolResults));
