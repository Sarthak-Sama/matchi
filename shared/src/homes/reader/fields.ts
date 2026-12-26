import type { FeeKey } from "../../contracts/fees.js";
import type { StationStop } from "../../contracts/hunt.js";

// Marks the start of a named cell, so a name never reaches past its own cell.
export const CELL = "\u2063";
// Joins two inline elements. It counts as white space, but digits on both sides of it stay apart.
export const INLINE = "\v";

const ENCLOSED_NUMBERS = /[\u2460-\u24ff\u2776-\u2793\u3251-\u325f\u32b1-\u32bf]/g;
const RAISED_NUMBERS = /[\u00b9\u00b3\u00bc-\u00be\u2070-\u2089]|(?<!m)\u00b2/gi;

export const normalize = (text: string): string =>
  text
    .replace(/[\u200b-\u200d\u2060-\u2064\ufeff\u00ad]/g, "")
    .replace(ENCLOSED_NUMBERS, " ")
    .replace(RAISED_NUMBERS, " ")
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212\u2500]/g, "-")
    .replace(/\u301c/g, "~")
    // A long-vowel mark with no kana before it is a dash.
    .replace(/(?<![\u3041-\u30ff])ー+/g, "-")
    .replace(/\s+/g, " ");

export const plain = (text: string): string =>
  text
    .replaceAll(CELL, " ")
    .replace(/\s*\v\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ---- Money ----

export type MoneyName = FeeKey | "rent" | "monthly" | "total" | "guarantee_money" | "other";

type Amount =
  | { kind: "yen"; from: number; to: number | null; open: boolean }
  | { kind: "months"; months: number }
  | { kind: "none" }
  | { kind: "unclear" };

type YenAmount = Extract<Amount, { kind: "yen" }>;

const spaced = (word: string): string => [...word].join("[ \\v]*");
const ja = (...words: string[]): string => words.map(spaced).join("|");
const JA_RENT = ja("賃貸料", "賃料", "家賃");

// Order matters: where two names start at the same place, the first wins.
const NAMES: readonly (readonly [MoneyName, string])[] = [
  [
    "other",
    `(?:${ja("キャンペーン", "割引", "値引き", "値引", "特別", "初月", "初回", "当月", "翌月", "日割り", "日割", "改定前", "値下げ前", "値下前", "従来", "以前の", "旧", "前", "相場", "平均", "周辺", "参考", "想定", "減額", "駐車場", "駐輪場", "バイク置き場", "倉庫")})(?:後|時|中|適用|の|分|価格|[ \\v])*(?:${JA_RENT})`,
  ],
  ["other", `(?:${ja("最初", "当初", "入居後", "入居から")})[^\\n${CELL}¥円]{0,12}?(?:${JA_RENT})`],
  ["other", `\\d+[ \\v]*(?:ヶ|ケ|か|カ|ヵ)月間[^\\n${CELL}¥円]{0,6}?(?:${JA_RENT})`],
  [
    "guarantor",
    `(?:${JA_RENT})?(?:${ja("初回")})?(?:${ja("保証会社利用料", "保証会社費用", "保証委託料", "保証利用料", "保証料")})|\\bguarant(?:or|ee)(?: company)? (?:fee|charge)s?`,
  ],
  ["other", `(?:${JA_RENT})(?:補助|相場|目安|保証|保険|交渉|割引|値引|発生)`],
  [
    "other",
    `(?:${ja("初期費用", "契約時", "入居時", "初期", "一時金")})[^\\n${CELL}¥円\\d]{0,8}?(?:${ja("合計", "総額")})|\\b(?:initial|move-?in|up-?front|one-?time|first month'?s?)\\b(?: (?:total|costs?|fees?|payment|rent|charges?))*`,
  ],
  [
    "total",
    `${ja("月額費用合計", "月額費用", "月額合計", "月額総費用", "月額総額", "総賃料", "支払総額", "月々のお支払い", "月々の支払い", "毎月のお支払い", "合計金額", "合計額", "合計", "総額")}|\\b(?:grand |monthly )?total\\b(?: monthly)?(?: (?:rent|costs?|payment|fees?|amount))*`,
  ],
  [
    "rent",
    `(?:${ja("月額")})?[ \\v]*(?:${JA_RENT})|\\b(?:monthly )?rent(?:al (?:fee|price))?\\b(?: fee| price)?`,
  ],
  [
    "common",
    `(?:${ja("管理共益費", "共益費", "管理費", "共益")})(?:等|など)?|\\b(?:common|management|maintenance)\\b(?: (?:area|service|maintenance))*(?: (?:fee|charge|expense|cost)s?)?`,
  ],
  [
    "utilities",
    `${ja("水道光熱費", "水道光熱", "水光熱費", "光熱費", "水道代", "水道料", "電気代", "ガス代")}|\\butilit(?:y|ies)\\b(?: (?:fee|charge|cost|bill)s?)?`,
  ],
  [
    "deposit",
    `${ja("敷金", "デポジット")}|\\b(?:security |refundable )?deposits?\\b|敷(?=[ \\v]*(?:[/・:\\d]|礼|なし|無|-))`,
  ],
  [
    "key_money",
    `${ja("礼金")}|\\bkey[ -]?money\\b|(?<=敷[ \\v]*[/・][ \\v]*)礼|礼(?=[ \\v]*(?:[/・:\\d]|なし|無|-))`,
  ],
  ["guarantee_money", ja("保証金")],
  [
    "agency",
    `${ja("仲介手数料", "仲介料")}|\\b(?:agency|agents?'?s?|brokerage|broker'?s?)[ \\v]+(?:fee|commission|charge)s?`,
  ],
  [
    "cleaning",
    `(?:${ja("ハウス", "退去時", "ルーム", "室内", "退室")})?(?:${ja("クリーニング", "清掃")})(?:代|費用?|料)?|\\bcleaning\\b(?: (?:fee|charge|cost)s?)?`,
  ],
  ["renewal", `更新(?:事務)?(?:手数)?料|\\brenewal\\b(?: (?:fee|charge)s?)?`],
  [
    "contract",
    `契約(?:事務)?(?:手数料|金|料|費用)|事務手数料|\\b(?:contract|admin(?:istration|istrative)?|sign(?:ing|-?up)) (?:fee|charge)s?`,
  ],
  [
    "other",
    `${ja("フリーレント", "契約", "手数料", "保険料", "保険", "割引", "値引", "キャンペーン", "特典", "キャッシュバック", "鍵交換", "鍵", "消毒", "サポート", "駐車", "駐輪", "バイク置", "町会費", "町内会費", "敷引", "償却", "年収", "月収", "予算", "相場", "平均", "坪単価", "単価", "価格", "売買", "年額", "日額", "週額", "ネット代", "インターネット", "雑費", "解約", "違約金", "初期", "前払")}|\\b(?:free rent|discount|campaign|offer|coupon|cash ?back|insurance|parking|average|budget|income|salary|daily|weekly|nightly|yearly|registration|application|reservation|key (?:exchange|replacement|change)|lock)\\b|\\b(?!the |a |per )[a-z]+[ \\v]+(?:fee|charge)s?\\b`,
  ],
  ["common", `\\bfees?\\b`],
  ["monthly", `${ja("月額")}|\\bmonthly\\b(?: (?:costs?|price|payment))?|\\bprice\\b`],
];
const NAME_PATTERN = new RegExp(NAMES.map(([, source]) => `(${source})`).join("|"), "giu");

const nameAt = (match: RegExpMatchArray): MoneyName =>
  NAMES[match.slice(1).findIndex((part) => part !== undefined)]![0];

const NUMBER = "(?:\\d{1,3}(?:\\v?,\\v?\\d{3})+(?:\\.0+)?|\\d+(?:\\v?\\.\\d+)?)";
const NOT_INSIDE = "(?<!\\d\\v?[.,]?\\v?)(?<!\\.\\v?)";
const NOT_CUT = "(?![.,]?\\v?\\d)";
const MAN = `(${NUMBER})\\s*万(?:\\s*(\\d(?:\\.\\d)?)\\s*千|\\s*(\\d,\\d{3}|\\d{4})(?=\\s*円))?(?:\\s*円|(?=\\s*(?:$|[\\n\\v~/()+|${CELL}])))`;
const YEN_PATTERN = new RegExp(
  `${NOT_INSIDE}${MAN}|(?:[¥\\\\]|\\bJPY)\\s*(?:${NOT_INSIDE}${MAN}|(${NUMBER})${NOT_CUT}(?:\\s*(?:円|yen\\b|JPY\\b))?)|${NOT_INSIDE}(${NUMBER})(?:\\s*円|[ \\v]*(?:yen|JPY)\\b(?![ \\v]*\\d))`,
  "giu",
);
const MONTHS_PATTERN =
  /(?:新?総?(?:賃料|家賃)の?\s*)?(?<![\d.,]\v?)(\d+(?:\.\d+)?)\s*(?:(?:ヶ|ケ|か|カ|ヵ|ヵ|箇|個)\s*月(?!間|前|以)分?|-?\s*months?(?:'s?)?(?!\s*(?:notice|minimum|or))(?:\s+(?:of\s+)?rent)?)/giu;
const NONE_PATTERN =
  /なし|無し|無料|無(?![一-龠])|ゼロ|不要|込み?|\b0(?![\d.,]|\s*[円万ヶケかカヵ%])|\bnone\b|\bfree\b(?!\s*(?:rent|internet|wi))|\bzero\b|\bno\b(?!\s+[a-z])|-+(?![ \v]*[\d¥])/giu;
const UNCLEAR_PATTERN =
  /応?相談|要?確認|要問い?合わ?せ|お?問い?合わ?せ|実費|別途|\bask\b|\bnegotiable\b|\bvaries\b|n\/a|\d+(?:\.\d+)?\s*%/giu;

const toNumber = (text: string): number => Number(text.replace(/[,\s]/g, ""));
const tenThousands = (man: string, thousands?: string, rest?: string): number =>
  toNumber(man) * 10_000 + toNumber(thousands ?? "0") * 1_000 + toNumber(rest ?? "0");

function wholeYen(value: number): number | null {
  const yen = Math.round(value);
  return Math.abs(value - yen) < 1e-6 && yen < 1e10 ? yen : null;
}

function yenOf(match: RegExpMatchArray): number | null {
  const [, a, b, c, d, e, f, g, h] = match;
  const man = a ?? d;
  return wholeYen(man ? tenThousands(man, b ?? e, c ?? f) : toNumber(g ?? h ?? "NaN"));
}

// Not a monthly price of this room: a discount, a daily price, a search filter.
const NOT_A_PRICE =
  /^\s*(?:引|オフ|off\b|割引|値引|お?値下|キャッシュ|プレゼント|お得|安|分|相当|以上|以下|以内|未満|程度|前後|台|まで|\(?\s*(?:\/|per|an?\b)\s*1?\s*(?:日|泊|週|年|坪|day|night|week|year|person|人|m\s?2|sqm|平米)|discount|cash)/iu;
const MONTHLY_AFTER = /^\s*\(?\s*(?:\/|per|a\b|1)\s*(?:month|mo\b|ヶ月|か月|月)/iu;
const INCLUDED_AFTER = /^\s*(?:も|は|等|など|を)?\s*\(?(?:込|含|コミ|included|incl)/iu;
const INCLUDED_BEFORE = /(?:including|includes|incl\.?|inclusive of)\s*$/iu;
const OFFER_WORDS =
  /キャンペーン|割引|値引|特典|フリーレント|お得|今なら|初月|限定価格|campaign|discount|special offer|\boffer\b|coupon|first month/iu;

type Token = { start: number; end: number } & (
  | { is: "name"; name: MoneyName }
  | { is: "included"; name: MoneyName }
  | { is: "amount"; amount: Amount; monthly: boolean; ignored: boolean }
);
type AmountToken = Extract<Token, { is: "amount" }>;
type NameToken = Extract<Token, { is: "name" }>;

const lineBefore = (text: string, at: number): string => {
  const from = Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf(CELL, at - 1)) + 1;
  return text.slice(Math.max(from, at - 60), at);
};

function rangeOf(text: string, start: number, end: number, yen: number): YenAmount {
  const before = text.slice(Math.max(0, start - 24), start);
  const lower = new RegExp(`(${NUMBER})\\s*([~-])\\s*$`, "u").exec(before);
  const scale = text.slice(start, end).includes("万") ? 10_000 : 1;
  const from = lower ? wholeYen(toNumber(lower[1]!) * scale) : null;
  const joined = from !== null && from >= 10_000 && from < yen;
  if (joined) return { kind: "yen", from, to: yen, open: false };
  const open =
    /^\s*(?:~|から|より|起|or more|and up|\+\s*(?:\n|$))/iu.test(text.slice(end, end + 12)) ||
    /(?:~|\bfrom|starting at|最安|最低)\s*$/iu.test(before);
  return { kind: "yen", from: yen, to: open ? null : yen, open };
}

function amountTokens(text: string): AmountToken[] {
  const tokens: AmountToken[] = [];
  const add = (start: number, end: number, amount: Amount, extra?: Partial<AmountToken>): void => {
    tokens.push({ is: "amount", start, end, amount, monthly: false, ignored: false, ...extra });
  };
  for (const match of text.matchAll(YEN_PATTERN)) {
    const yen = yenOf(match);
    const start = match.index;
    const end = start + match[0].length;
    if (yen === null) continue;
    const after = text.slice(end, end + 24);
    const previous = tokens.at(-1);
    const between = previous ? text.slice(previous.end, start) : "";
    if (previous?.amount.kind === "yen" && /^\s*(?:~|-|to)\s*$/iu.test(between)) {
      if (previous.amount.from < yen) {
        previous.amount = { kind: "yen", from: previous.amount.from, to: yen, open: false };
        previous.end = end;
        previous.ignored ||= NOT_A_PRICE.test(after);
        previous.monthly ||= MONTHLY_AFTER.test(after);
        continue;
      }
    }
    // "98,000円 → 93,000円" is a changed price. Neither side is taken.
    const changed = previous !== undefined && /^\s*(?:→|⇒|⇨|➡|▶|►|-*>+)\s*$/u.test(between);
    if (changed) previous.ignored = true;
    if (yen === 0) {
      add(start, end, { kind: "none" });
      continue;
    }
    add(start, end, rangeOf(text, start, end, yen), {
      monthly: MONTHLY_AFTER.test(after),
      ignored:
        changed ||
        NOT_A_PRICE.test(after) ||
        OFFER_WORDS.test(lineBefore(text, start)) ||
        /(?:1日|一日|日額|一泊|1泊|1人|一人|お一人様?)(?:あたり|当たり)?\s*[:/]?\s*$/u.test(
          lineBefore(text, start),
        ),
    });
  }
  for (const match of text.matchAll(MONTHS_PATTERN)) {
    const months = Number(match[1]);
    const amount: Amount = months === 0 ? { kind: "none" } : { kind: "months", months };
    add(match.index, match.index + match[0].length, amount);
  }
  return tokens;
}

function nameTokens(text: string, taken: readonly AmountToken[]): Token[] {
  const inside = (at: number): boolean => taken.some((t) => at >= t.start && at < t.end);
  const tokens: Token[] = [];
  for (const match of text.matchAll(NAME_PATTERN)) {
    if (inside(match.index)) continue;
    const start = match.index;
    const end = start + match[0].length;
    const included =
      INCLUDED_AFTER.test(text.slice(end, end + 16)) ||
      INCLUDED_BEFORE.test(text.slice(Math.max(0, start - 16), start));
    tokens.push({ is: included ? "included" : "name", start, end, name: nameAt(match) });
  }
  return tokens;
}

const JOINERS = new RegExp(`^[\\s${CELL}:;/・,、|()\\[\\]+&*※]*$`, "u");
const withoutNotes = (gap: string): string => gap.replace(/\([^()]*\)/g, "");
const touches = (gap: string): boolean => gap.length < 60 && JOINERS.test(withoutNotes(gap));

// "None" and "ask us" count only straight after a name or another amount.
function wordTokens(text: string, known: readonly Token[]): AmountToken[] {
  const all = [...known];
  const words: AmountToken[] = [];
  const candidates = [
    ...[...text.matchAll(NONE_PATTERN)].map((m) => ({ m, amount: { kind: "none" } as Amount })),
    ...[...text.matchAll(UNCLEAR_PATTERN)].map((m) => ({
      m,
      amount: { kind: "unclear" } as Amount,
    })),
  ].sort((a, b) => a.m.index - b.m.index);
  let cursor = 0;
  let last: Token | null = null;
  for (const { m, amount } of candidates) {
    while (cursor < all.length && all[cursor]!.start < m.index) {
      const next: Token = all[cursor]!;
      if (!last || next.end > last.end) last = next;
      cursor += 1;
    }
    if (!last || last.end > m.index || !touches(text.slice(last.end, m.index))) continue;
    const token: AmountToken = {
      is: "amount",
      start: m.index,
      end: m.index + m[0].length,
      amount,
      monthly: false,
      ignored: false,
    };
    words.push(token);
    last = token;
  }
  return words;
}

const byStart = (a: Token, b: Token): number => a.start - b.start;

function tokensOf(text: string): Token[] {
  const amounts = amountTokens(text);
  const known = [...amounts, ...nameTokens(text, amounts)].sort(byStart);
  return [...known, ...wordTokens(text, known)].sort(byStart);
}

export interface Money {
  // Every rent named in the text, once per place it is written.
  rents: { from: number; to: number | null }[];
  fees: Partial<Record<FeeKey, Amount>>;
  totalYen: number | null;
  // Why the money can't be trusted, if it can't.
  doubt: string | null;
  yenCount: number;
}

interface Bound {
  name: MoneyName;
  amount: Amount;
}

const NAME_REACH = 30;
const PAIR_SHARE = 0.6;
const EXPLICIT = /[/・,、+&()|]/u;

const single = (amount: Amount): number | null =>
  amount.kind === "yen" && !amount.open && amount.to === amount.from ? amount.from : null;

const isPair = (text: string, first: AmountToken, second: AmountToken | undefined): boolean => {
  if (!second || second.ignored) return false;
  const rent = single(first.amount);
  const fee = single(second.amount);
  const gap = text.slice(first.end, second.start);
  return (
    rent !== null && fee !== null && fee < rent * PAIR_SHARE && /^[\s)]*[/(+][\s(]*$/u.test(gap)
  );
};

interface Run {
  names: NameToken[];
  amounts: AmountToken[];
  // The run just before it, when nothing but white space or a sign stands between them.
  after: Run | null;
}

function runsOf(text: string, tokens: readonly Token[]): Run[] {
  const runs: Run[] = [];
  let run: Run = { names: [], amounts: [], after: null };
  let last: Token | null = null;
  // A new line after as many amounts as there are names starts something else.
  const isFull = (gap: string): boolean => {
    const tied = tiedNames(text, run.names).length;
    const room = tied > 1 ? tied : run.names.length;
    return room > 0 && run.amounts.length >= room && gap.includes("\n") && !EXPLICIT.test(gap);
  };
  const flush = (): void => {
    if (run.names.length || run.amounts.length) runs.push(run);
    run = { names: [], amounts: [], after: null };
  };
  for (const token of tokens) {
    if (token.is === "included") continue;
    const gap: string = last ? text.slice(last.end, token.start) : "";
    if (token.is === "name") {
      if (run.amounts.length || !touches(gap)) flush();
      const previous = run.names.at(-1);
      if (previous?.name === token.name) previous.end = token.end;
      else run.names.push({ ...token });
    } else {
      const reach = plain(withoutNotes(gap)).length <= NAME_REACH && !gap.includes(CELL);
      if (run.amounts.length && touches(gap) && isFull(gap)) {
        const full = run;
        flush();
        run.after = full;
      } else if (
        run.amounts.length ? !touches(gap) : !reach && !(run.names.length > 1 && touches(gap))
      )
        flush();
      const before = run.amounts.at(-1);
      const alsoInBrackets =
        before && before.amount.kind !== token.amount.kind && /^\s*\(\s*(?:約|=)?\s*$/u.test(gap);
      if (alsoInBrackets && token.amount.kind === "yen" && before.amount.kind === "months")
        before.amount = token.amount;
      if (alsoInBrackets) before.end = token.end;
      else run.amounts.push({ ...token });
    }
    last = token;
  }
  flush();
  return runs;
}

// The names tied together by a slash or brackets just before the amounts: "敷金/礼金".
function tiedNames(text: string, names: readonly NameToken[]): NameToken[] {
  let from = names.length - 1;
  while (from > 0 && EXPLICIT.test(text.slice(names[from - 1]!.end, names[from]!.start))) from -= 1;
  return names.slice(from);
}

const isMonthlyFee = (name: MoneyName): boolean => name === "common" || name === "utilities";

function combined(names: readonly NameToken[]): MoneyName | null {
  if (names.every((n) => isMonthlyFee(n.name))) return "common";
  const rentAndFees = names.every((n) => n.name === "rent" || isMonthlyFee(n.name));
  return rentAndFees ? "total" : null;
}

const isRentName = ({ name }: NameToken): boolean => name === "rent" || name === "monthly";

function addsAmount(known: readonly AmountToken[], next: readonly AmountToken[]): boolean {
  const said = new Set(known.map((token) => single(token.amount)));
  if (known.some((token) => token.ignored)) return false;
  return next.some(
    (token) => !token.ignored && token.amount.kind === "yen" && !said.has(single(token.amount)),
  );
}

// "賃料 98,000円 今だけ 93,000円". The same rent with its tax is not a second price.
function sameLineAsRent(text: string, before: Run | undefined, token: AmountToken): boolean {
  const last = before?.amounts.at(-1);
  if (!last || !before!.names.some(isRentName) || last.ignored || token.ignored) return false;
  const gap = text.slice(last.end, token.start);
  return token.amount.kind === "yen" && !gap.includes("\n") && !/税|\btax\b/iu.test(gap);
}

export function moneyIn(text: string): Money {
  const tokens = tokensOf(text);
  const bound: Bound[] = [];
  const loose: { token: AmountToken; paired: boolean }[] = [];
  let doubt: string | null = null;
  const bind = (name: MoneyName, token: AmountToken): void => {
    bound.push({ name: token.ignored ? "other" : name, amount: token.amount });
  };

  const runs = runsOf(text, tokens);
  for (const [i, { names, amounts, after: before }] of runs.entries()) {
    const [first, second] = amounts;
    if (!first) continue;
    if (!names.length) {
      if (
        before?.names.some((n) => isRentName(n) || isMonthlyFee(n.name)) &&
        addsAmount(before.amounts, amounts)
      )
        doubt ??= "a second amount follows a monthly price";
      const next = runs[i + 1];
      const named = next && next.names.length > 1 && !next.amounts.length;
      if (named && touches(text.slice(amounts.at(-1)!.end, next.names[0]!.start)))
        doubt ??= "names seem to follow their amounts";
      if (sameLineAsRent(text, runs[i - 1], first))
        doubt ??= "a second amount follows a monthly price";
      const paired = isPair(text, first, second);
      amounts.forEach((token, i) => {
        if (paired && i === 1) bind("common", token);
        else loose.push({ token, paired: paired && i === 0 });
      });
      continue;
    }
    const tied = tiedNames(text, names);
    const matching = [tied, names].find(
      (some) => some.length > 1 && some.length === amounts.length,
    );
    if (matching) {
      matching.forEach((name, i) => bind(name.name, amounts[i]!));
      continue;
    }
    if (tied.length > 1) {
      const both = amounts.length === 1 ? combined(tied) : null;
      if (amounts.length === 1 && first.amount.kind === "none")
        tied.forEach((name) => bind(name.name, first));
      else if (both) bind(both, first);
      else if (tied.some((n) => n.name === "rent")) doubt ??= "names and amounts don't line up";
      continue;
    }
    const name = names.at(-1)!;
    if (text.slice(name.end, first.start).includes(CELL)) {
      amounts.forEach((token) => loose.push({ token, paired: false }));
      continue;
    }
    bind(name.name, first);
    if (!second) continue;
    const isRent = isRentName(name);
    if (isRent && isPair(text, first, second)) {
      bind("common", second);
      amounts.slice(2).forEach((token) => loose.push({ token, paired: false }));
      continue;
    }
    const extra = amounts.slice(1);
    if ((isRent || isMonthlyFee(name.name)) && addsAmount([first], extra))
      doubt ??= "a second amount follows a monthly price";
    extra.forEach((token) => loose.push({ token, paired: false }));
  }

  return settle(text, tokens, bound, loose, doubt);
}

function settle(
  text: string,
  tokens: readonly Token[],
  bound: readonly Bound[],
  loose: readonly { token: AmountToken; paired: boolean }[],
  firstDoubt: string | null,
): Money {
  let doubt = firstDoubt;
  const named = (name: MoneyName): Amount[] =>
    bound.filter((b) => b.name === name).map((b) => b.amount);
  const fees: Partial<Record<FeeKey, Amount>> = {};
  const FEES = [
    "common",
    "utilities",
    "deposit",
    "key_money",
    "agency",
    "guarantor",
    "cleaning",
    "contract",
    "renewal",
  ] as const;
  for (const key of FEES) {
    const stated = named(key);
    const values = stated.length || key !== "deposit" ? stated : named("guarantee_money");
    if (!values.length) continue;
    const agree = new Set(values.map((v) => JSON.stringify(v))).size === 1;
    const clear = agree && values[0]!.kind !== "unclear";
    const range = values[0]!.kind === "yen" && single(values[0]!) === null;
    fees[key] = clear && !range ? values[0]! : { kind: "unclear" };
    if (!agree && isMonthlyFee(key)) doubt ??= "two different monthly fees";
  }
  for (const token of tokens)
    if (token.is === "included" && isMonthlyFee(token.name))
      fees[token.name as "common" | "utilities"] ??= { kind: "none" };

  const yen = (amounts: readonly Amount[]): YenAmount[] =>
    amounts.filter((a): a is YenAmount => a.kind === "yen");
  const open = loose.filter((l) => !l.token.ignored && l.token.amount.kind === "yen");
  let rents = yen(named("rent"));
  let total = yen(named("total")).map(single);
  const monthly = [
    ...yen(named("monthly")),
    ...yen(open.filter((l) => l.token.monthly).map((l) => l.token.amount)),
  ];
  if (!rents.length) rents = monthly;
  else {
    const values = new Set(rents.map(single));
    total = total.concat(monthly.map(single).filter((value) => !values.has(value)));
  }
  if (!rents.length) {
    const ranges = open.filter((l) => single(l.token.amount) === null);
    const likely = ranges.length
      ? ranges
      : open.filter((l) => l.paired || leadsToFee(text, tokens, l.token));
    rents = yen(likely.map((l) => l.token.amount));
    const picked = new Set(rents.map((r) => r.from));
    const others = open.some((l) => {
      const value = single(l.token.amount);
      return value !== null && value >= 10_000 && !picked.has(value);
    });
    if (rents.length && others) doubt ??= "amounts without a name";
  }
  if (namesFollowAmounts(tokens)) doubt ??= "names seem to follow their amounts";
  const totals = [...new Set(total.filter((t): t is number => t !== null))];
  if (totals.length > 1) doubt ??= "two different totals";
  return {
    rents: rents.map(({ from, to }) => ({ from, to })),
    fees,
    totalYen: totals[0] ?? null,
    doubt,
    yenCount: tokens.filter((t) => t.is === "amount" && t.amount.kind === "yen").length,
  };
}

// "9.3万円 管理費 5,000円": the unnamed amount just before the monthly fee is the rent.
function leadsToFee(text: string, tokens: readonly Token[], token: AmountToken): boolean {
  const next = tokens.find((t) => t.start >= token.end && t.is !== "included");
  return (
    next?.is === "name" && next.name === "common" && touches(text.slice(token.end, next.start))
  );
}

// "¥93,000 Rent ¥5,000 Fee" would shift every name by one, so it is not read at all.
function namesFollowAmounts(tokens: readonly Token[]): boolean {
  const own = tokens.filter((t) => t.is === "amount" || (t.is === "name" && t.name !== "other"));
  const names = own.filter((t) => t.is === "name").length;
  return (
    own[0]?.is === "amount" &&
    own.at(-1)?.is === "name" &&
    names * 2 === own.length &&
    own.every((t, i) => (t.is === "amount") === (i % 2 === 0))
  );
}

// Everything a row's text states, for checking a figure against it.
export function figuresIn(text: string): { yen: Set<number>; months: Set<number> } {
  const yen = new Set<number>();
  const months = new Set<number>();
  for (const { amount } of amountTokens(text)) {
    if (amount.kind === "yen") {
      yen.add(amount.from);
      if (amount.to !== null) yen.add(amount.to);
    }
    if (amount.kind === "months") months.add(amount.months);
  }
  return { yen, months };
}

export const hasYen = (text: string): boolean => text.search(YEN_PATTERN) >= 0;

// The money names a column heading holds, in order.
export function moneyNames(text: string): MoneyName[] {
  const names = nameTokens(text, [])
    .filter((t) => t.is === "name")
    .map((t) => (t as NameToken).name);
  return names.filter((name, i) => name !== names[i - 1]);
}

export const isColumnName = (text: string): boolean =>
  text.length <= 30 &&
  (moneyNames(text).length > 0 ||
    /間取|面積|広さ|専有|階|部屋|号室|入居|状況|状態|空室|備考|詳細|設備|方位|\b(?:size|area|room|layout|floor|plan|status|available|availability|type|no|move|details?|notes?)\b/iu.test(
      text,
    ));

// ---- Dates ----

const DAY_MS = 86_400_000;
const TOKYO_OFFSET_MS = 9 * 3_600_000;
export const tokyoDay = (at: Date): string =>
  new Date(at.getTime() + TOKYO_OFFSET_MS).toISOString().slice(0, 10);

function isoDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && year >= 1900 && year < 2100 ? date.toISOString().slice(0, 10) : null;
}

function withYear(month: number, day: number, now: Date, past: boolean): string | null {
  const today = Date.parse(tokyoDay(now));
  const year = new Date(today).getUTCFullYear();
  const slackMs = (past ? 1 : -60) * DAY_MS;
  const options = [year + 1, year, year - 1]
    .map((y) => isoDay(y, month, day))
    .filter((d): d is string => d !== null);
  if (past) return options.find((d) => Date.parse(d) <= today + slackMs) ?? null;
  return options.reverse().find((d) => Date.parse(d) >= today + slackMs) ?? null;
}

const ERA_START: Record<string, number> = { 令和: 2018, 平成: 1988, 昭和: 1925 };
const PART_DAY: Record<string, number> = {
  上旬: 1,
  初旬: 1,
  中旬: 11,
  下旬: 21,
  末: 28,
  early: 1,
  mid: 11,
  late: 21,
};
const ENGLISH_MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const EN_MONTH = `(${ENGLISH_MONTHS.join("|")})[a-z]*\\.?`;
const YEAR = "(?:(令和|平成|昭和)\\s*(元|\\d{1,2})|'?(\\d{4}|\\d{2}(?=年)))";
const DATE_PATTERNS = {
  japanese: new RegExp(
    `(?:${YEAR}\\s*年\\s*(?:度\\s*)?)?(?<!\\d)(\\d{1,2})\\s*月(?!間|額|々)\\s*(?:(\\d{1,2})\\s*日|(上旬|初旬|中旬|下旬|末))?`,
    "u",
  ),
  numeric:
    /(?<![\d/.-])(\d{4})\s?[/.-]\s?(\d{1,2})(?:\s?[/.-]\s?(\d{1,2}))?(?![\d/]|\s*(?:m|万|円))/u,
  short: /(?<![\d/.,-])(\d{1,2})\/(\d{1,2})(?![\d/,.])/u,
  monthFirst: new RegExp(
    `(?:\\b(early|mid|late)[ -]+)?\\b${EN_MONTH}(?:\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?)?(?:,?\\s*(\\d{4}))?`,
    "iu",
  ),
  dayFirst: new RegExp(
    `(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN_MONTH}(?:,?\\s*(\\d{4}))?`,
    "iu",
  ),
};
const NOW_WORDS =
  /即(?:入居|日|時|可)|いつでも|今すぐ|\b(?:immediate(?:ly)?|now|anytime|any time)\b/iu;

const monthOf = (word: string): number =>
  ENGLISH_MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

function yearOf(era?: string, eraYear?: string, year?: string): number | null {
  if (era && eraYear) return ERA_START[era]! + (eraYear === "元" ? 1 : Number(eraYear));
  if (!year) return null;
  return year.length === 2 ? 2000 + Number(year) : Number(year);
}

export function dateIn(
  text: string,
  now: Date,
  { past = false }: { past?: boolean } = {},
): string | null {
  const on = (year: number | null, month: number, day: number): string | null =>
    year === null ? withYear(month, day, now, past) : isoDay(year, month, day);
  const numeric = DATE_PATTERNS.numeric.exec(text);
  if (numeric) return on(Number(numeric[1]), Number(numeric[2]), Number(numeric[3] ?? 1));
  const japanese = DATE_PATTERNS.japanese.exec(text);
  if (japanese) {
    const [, era, eraYear, year, month, day, part] = japanese;
    const start = part ? PART_DAY[part]! : 1;
    return on(yearOf(era, eraYear, year), Number(month), day ? Number(day) : start);
  }
  const dayFirst = DATE_PATTERNS.dayFirst.exec(text);
  if (dayFirst)
    return on(dayFirst[3] ? Number(dayFirst[3]) : null, monthOf(dayFirst[2]!), Number(dayFirst[1]));
  const monthFirst = DATE_PATTERNS.monthFirst.exec(text);
  if (monthFirst) {
    const [, part, month, day, year] = monthFirst;
    const start = part ? PART_DAY[part.toLowerCase()]! : 1;
    return on(year ? Number(year) : null, monthOf(month!), day ? Number(day) : start);
  }
  const short = DATE_PATTERNS.short.exec(text);
  return short ? on(null, Number(short[1]), Number(short[2])) : null;
}

const after = (text: string, label: RegExp, reach: number): string | null => {
  const match = label.exec(text);
  if (!match) return null;
  const from = match.index + match[0].length;
  const rest = text.slice(from, from + reach);
  const nextCell = rest.search(new RegExp(`(?<=[^\\s${CELL}:][^${CELL}]*)${CELL}`, "u"));
  return nextCell > 0 ? rest.slice(0, nextCell) : rest;
};

// A named value: the first piece of text after its label.
const valueAfter = (text: string, label: RegExp, reach = 80): string | null => {
  const rest = after(text, label, reach);
  const value = rest && plain(rest.replace(/^[\s:/|\-\u2063]+/u, "").split(/[\n\u2063]/u)[0]!);
  return value || null;
};

export function availableFromIn(text: string, now: Date): string | null {
  const label =
    /入居可能(?:予定)?(?:日|時期)?|入居(?:予定日?|時期|日|可|(?=\s*[:\u2063 即]))|空室予定日?|空き予定日?|退去予定日?|available(?: from| on)?|availability|move-?in(?: date)?|vacant from/iu;
  const rest = after(text, label, 28);
  const dated = rest ? dateIn(rest, now) : null;
  if (dated) return dated;
  const before =
    /([^\n]{0,18})(?:から入居|より入居|入居可|に空室予定|空室予定|空き予定|退去予定)/u.exec(
      text,
    )?.[1];
  const stated = before ? dateIn(before, now) : null;
  if (stated) return stated;
  return NOW_WORDS.test(rest ?? "") || /即(?:入居|日入居)/u.test(text) ? tokyoDay(now) : null;
}

export const updatedOnIn = (text: string, now: Date): string | null => {
  const rest = after(
    text,
    /(?<!次回)(?:情報)?(?:更新日|公開日|登録日|掲載日|最終更新|(?<!次回)更新:)|(?<!next )\bupdated(?: on)?\b/iu,
    24,
  );
  return rest ? dateIn(rest, now, { past: true }) : null;
};

export const nextUpdateIn = (text: string, now: Date): string | null => {
  const rest = after(text, /次回(?:の)?更新(?:予定)?日?|next update/iu, 24);
  return rest ? dateIn(rest, now) : null;
};

// ---- Size and layout ----

const COMMON_SPACE =
  /ラウンジ|リビング|共用|共有|キッチン|バルコニー|ベランダ|テラス|専用庭|庭|敷地|土地|延床|延べ床|建物面積|建築面積|ロフト|ダイニング|lounge|living|common|shared|kitchen|balcony|terrace|garden|land|building|total floor|loft|dining/iu;

const distinct = <T>(values: readonly T[]): T[] => [...new Set(values)];
const only = <T>(values: readonly T[]): T | null => {
  const [first, ...rest] = distinct(values);
  return first !== undefined && !rest.length ? first : null;
};

function measuresIn(text: string, pattern: RegExp, label: RegExp): number | null {
  const found: { value: number; labelled: boolean }[] = [];
  for (const match of text.matchAll(pattern)) {
    const before = lineBefore(text, match.index).slice(-24);
    const next = text.slice(match.index + match[0].length, match.index + match[0].length + 4);
    if (/[~]\s*$/u.test(before) || /^\s*~/u.test(next)) return null;
    const owner = plain(text.slice(Math.max(0, match.index - 14), match.index));
    if (COMMON_SPACE.test(before) || COMMON_SPACE.test(owner.split(/\d/u).at(-1)!)) continue;
    const labelled = label.test(text.slice(Math.max(0, match.index - 20), match.index));
    found.push({ value: Number(match[1]), labelled });
  }
  const labelled = found.filter((f) => f.labelled);
  return only((labelled.length ? labelled : found).map((f) => f.value));
}

const SQM =
  /(?<![\d.,])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:m\v*\^?2(?![\d.,]|\s*(?:階|分|F\b))|平米|平方メートル|sq\.?\s?m(?:et(?:er|re)s?)?\b)/giu;
export function sizeIn(text: string): number | null {
  const clean = text.replace(/(\d),(?=\d{3}(?:\.\d+)?\s*(?:m\v*2|平米))/giu, "$1");
  return measuresIn(clean, SQM, /面積|広さ|専有|\b(?:size|area)\b/iu);
}

const TATAMI = /(?<![\d.,])(\d{1,2}(?:\.\d+)?)\s*(?:畳|帖|jo\b|J\b|tatami|mats?\b)/giu;
const notKitchen = (text: string): string =>
  text.replace(
    /(?:L?D?K|キッチン|ロフト|リビング)\s*:?\s*約?\d{1,2}(?:\.\d+)?\s*(?:畳|帖|J\b)?/gu,
    " ",
  );
export const tatamiIn = (text: string): number | null =>
  measuresIn(notKitchen(text), TATAMI, /広さ|洋室|和室|居室|\b(?:size|area)\b/iu);

const BEDROOM =
  /(?:洋室?|和室?|居室)\s*(?:\(?\s*約?\s*)(\d{1,2}(?:\.\d+)?)(?![\d.])(?!\s*(?:m|:|部屋|室|間|つ|階|分|万|円|年|月))/giu;
export function bedroomSizesIn(text: string): number[] | null {
  const sizes = [...text.matchAll(BEDROOM)].map((m) => Number(m[1]));
  return sizes.length && sizes.every((s) => s >= 2 && s <= 40) ? sizes : null;
}

const LAYOUT =
  /(?<![A-Za-z\d.,-])([1-9])[ \v]?(S?)(LDK|DK|LK|K|R)(?:\s?(?:\+\s?\d?|\()(S)\)?)?(?![A-Za-z])/gu;
export function layoutIn(text: string): string | null {
  const found: string[] = [];
  for (const match of text.matchAll(LAYOUT)) {
    const next = text.slice(match.index + match[0].length, match.index + match[0].length + 3);
    if (/^\s*~/u.test(next)) return null;
    found.push(`${match[1]}${match[2] || match[4] ? "S" : ""}${match[3]}`);
  }
  if (!found.length && /ワンルーム|\bstudio\b/iu.test(text)) found.push("1R");
  return only(found);
}

export const bedroomsOf = (layout: string | null): number | null =>
  layout && layout !== "1R" ? Number(layout[0]) : null;

// ---- Place ----

const LINE = /^.*(?:線|ライン|メトロ|モノレール|新交通|都営|JR|鉄道|電鉄)\s*[/「『・:]?\s*/u;
const cleanStation = (name: string): string => {
  const own = name
    .replace(/駅$/u, "")
    .replace(LINE, "")
    .replace(/^(?:最寄り?駅?|駅|交通|アクセス)[: ]*/u, "");
  return own.trim();
};
const JA_WALK =
  /([^\s\u2063「」『』/、,()|:~]{1,24}?)[」』]?\s*(?:駅)?\s*(?:から|より|まで|[/:(])?\s*(?:徒歩|歩)\s*約?\s*(\d{1,2})(?:\s*(~)\s*\d+)?\s*分/gu;
const EN_NAME = "([A-Z][\\w'\\-]*(?:[ -][A-Z][\\w'\\-]*){0,3})";
const EN_WALKS = [
  new RegExp(
    `(\\d{1,2})[ -]?min(?:ute)?s?\\.?(?: walk| on foot)?(?: from| to) (?:the )?(?:[nN]earest [sS]tation )?${EN_NAME}(?: [sS]ta(?:tion|\\.)?)`,
    "gu",
  ),
  new RegExp(`${EN_NAME} [sS]ta(?:tion\\b|\\.)[\\s,:(\\-]*(\\d{1,2})[ -]?min(?:ute)?s?`, "gu"),
];

export function stopsIn(text: string): StationStop[] {
  const stops = new Map<string, StationStop>();
  const add = (station: string, walkMinutes: number | null): void => {
    const name = station.replace(/ ?Sta(?:tion|\.)?$/u, "");
    if (name && name.length <= 20 && !/^\d+$|停$|バス/u.test(name) && !stops.has(name))
      stops.set(name, { station: name, walkMinutes });
  };
  for (const match of text.matchAll(JA_WALK)) {
    const byBus = /バス/u.test(lineBefore(text, match.index + match[0].length));
    if (!byBus) add(cleanStation(match[1]!), match[3] ? null : Number(match[2]));
  }
  const [walkFirst, stationFirst] = EN_WALKS;
  for (const match of text.matchAll(walkFirst!)) add(match[2]!, Number(match[1]));
  for (const match of text.matchAll(stationFirst!)) add(match[1]!, Number(match[2]));
  if (!stops.size)
    for (const match of text.matchAll(
      /([一-龠ぁ-んァ-ヶー々]{1,12})駅(?!前|近|から|まで|チカ|徒歩)/gu,
    ))
      if (!/最寄/u.test(match[1]!)) add(cleanStation(match[1]!), null);
  return [...stops.values()];
}

const PREFECTURE = "(?:東京都|北海道|(?:大阪|京都)府|[一-龠]{2,3}県)";
const JA_ADDRESS = new RegExp(
  `(?:${PREFECTURE}[^\\s\\u2063,|()]{2,40}|[一-龠ヶケ]{1,5}区[一-龠ぁ-んァ-ヶー]{1,12}\\d[^\\s\\u2063,|()]{0,20})`,
  "gu",
);
const EN_ADDRESS = /(?:\d[\d-]*,? )?[A-Z][\w\- ]{2,40}, ?[A-Z]\w+-(?:ku|shi)(?:, ?Tokyo)?/gu;
export function addressIn(text: string): string | null {
  const labelled = valueAfter(text, /(?<!会社)(?:所在地|住所)|\baddress\b/iu);
  if (labelled && /[都道府県市区町村]|-ku\b|-shi\b|Tokyo/u.test(labelled)) return labelled;
  const found: string[] = [];
  for (const pattern of [JA_ADDRESS, EN_ADDRESS])
    for (const match of text.matchAll(pattern)) {
      const office = /会社|本社|店舗|営業所|支店|office|〒/iu.test(lineBefore(text, match.index));
      if (!office && /\d|丁目|-ku|-shi/u.test(match[0]))
        found.push(match[0].replace(/(?:の賃貸|徒歩|最寄).*$/u, "").trim());
    }
  return only(found);
}

export function roomNumberIn(text: string): string | null {
  const pattern =
    /(?<![\d\w-])([A-Z]?-?\d{1,4}[A-Z]?)\s*号(?:室)?(?!棟|線)|\broom\s*(?:no\.?|number|#)?\s*:?\s*([A-Z]?-?\d{1,4}[A-Z]?)\b(?!\s*(?:m|分|円|畳|帖|,|\.))/giu;
  const found = [...text.matchAll(pattern)].map((m) => (m[1] ?? m[2])!);
  if (found.length) return only(found);
  const labelled =
    /(?:部屋番号|部屋|号室|\bNo\.?)\s*[:\n\u2063 ]\s*([A-Z]?-?\d{1,4}[A-Z]?)(?=\s*(?:\n|\u2063|$))/iu.exec(
      text,
    );
  return labelled?.[1] ?? null;
}

export function floorIn(text: string): number | null {
  const found: number[] = [];
  const pattern =
    /(?<![\d~.,-])(B|地下)?\s?(\d{1,2})\s*(?:階(?!建|数|以)|F(?![\w])(?!\s*建))|\b(\d{1,2})(?:st|nd|rd|th) floor\b|(?:所在階|\bfloor)\s*[:\n]\s*(\d{1,2})(?!\d|\s*(?:階建|\/))/gu;
  for (const m of text.matchAll(pattern)) {
    const floor = Number(m[2] ?? m[3] ?? m[4]);
    found.push(m[1] ? -floor : floor);
  }
  return only(found.filter((f) => f !== 0));
}

export function builtYearIn(text: string, now: Date): number | null {
  const thisYear = Number(tokyoDay(now).slice(0, 4));
  const age = /築(?:年数)?\s*[:\n\u2063]?\s*(\d{1,2})\s*年(?!\s*\d{1,2}\s*月)/u.exec(text);
  if (age) return thisYear - Number(age[1]);
  const dated =
    /(?:(?:築年月日?|建築年月?|竣工|完成|築年)[^\d令平昭\n]{0,4}\n?\s*)(?:(令和|平成|昭和)\s*(元|\d{1,2})|(\d{4}))\s*[年/.-]/u.exec(
      text,
    ) ??
    /(?:(令和|平成|昭和)\s*(元|\d{1,2})|(\d{4}))\s*年(?:\s*\d{1,2}\s*月)?\s*(?:築|竣工|完成|建築)/u.exec(
      text,
    );
  const english =
    /\b(?:built(?: in)?|year built|constructed(?: in)?)\s*:?\s*(?:[A-Z][a-z]+\.? )?(\d{4})\b/iu.exec(
      text,
    );
  const year = dated ? yearOf(dated[1], dated[2], dated[3]) : Number(english?.[1] ?? 0);
  if (year && year >= 1900 && year <= thisYear + 3) return year;
  return /新築(?!同様)/u.test(text) ? thisYear : null;
}

// ---- Conditions ----

const FULL =
  /満室|満員|入居中(?!の)|成約済?|募集終了|契約済|申込(?:み)?(?:あり|有|済)|空室\s*(?:なし|無|0)|\bfull\b(?! (?:kitchen|bath|size|bed|access|service))|\boccupied\b|\brented\b|\bno vacanc|\bnot available\b|\bunavailable\b|\breserved\b/iu;
const SOON =
  /空室?予定|空き予定|退去予定|入居予定|募集予定|もうすぐ|\b(?:available|vacant|opening) (?:soon|from)\b|\bsoon\b/iu;
const OPEN =
  /空室(?!状況|情報|確認|待)|空き(?:部屋|あり|有)|募集中|即入居|入居可(?!能日|能時期|能予定)|\bvacant\b|\bavailable\b|\bvacanc(?:y|ies)\b/iu;
export function statusIn(text: string): "open" | "soon" | "full" | null {
  const own = text.replace(/空室\s*(?:状況|情報|確認|待ち)/gu, " ");
  if (FULL.test(own)) return "full";
  if (SOON.test(own)) return "soon";
  return OPEN.test(own) ? "open" : null;
}

const monthsOf = (n: string, unit: string): number =>
  Math.round(Number(n) * (/年|year/iu.test(unit) ? 12 : 1));
const SPAN = "(\\d{1,2})\\s*-?\\s*(年|(?:ヶ|ケ|か|カ|ヵ)月|years?|months?)";
export function minMonthsIn(text: string): number | null {
  const match =
    new RegExp(`(?:最低|最短)[^\\n\\d]{0,10}\\n?[\\s:]*${SPAN}`, "iu").exec(text) ??
    new RegExp(
      `(?:minimum|min\\.?)(?: (?:stay|term|contract|lease|period))*[\\s:]*(?:of )?${SPAN}`,
      "iu",
    ).exec(text) ??
    new RegExp(`${SPAN}\\s*(?:以上|から|~|minimum|or (?:more|longer))`, "iu").exec(text);
  return match ? monthsOf(match[1]!, match[2]!) : null;
}

export function termMonthsIn(text: string): number | null {
  const match = new RegExp(
    `(?:定期(?:建物賃貸)?借家?(?:契約)?|定借|fixed[- ]term(?: (?:lease|contract))?)[^\\d]{0,18}${SPAN}`,
    "iu",
  ).exec(text);
  return match ? monthsOf(match[1]!, match[2]!) : null;
}

export const advertiserIn = (text: string): string | null =>
  valueAfter(
    text,
    /取扱(?:い)?(?:店舗?|会社|不動産会社)(?:名)?|会社名|掲載会社|情報提供元|\b(?:listed by|agent|agency)\s*:/iu,
    60,
  );

export const buildingNameIn = (text: string): string | null =>
  valueAfter(text, /建物名|物件名|\b(?:building|property|house) name\b/iu, 60);

// The page's own numbers of free rooms, as "空室 3室" or "3 rooms available".
export function statedFreeIn(text: string): number[] {
  const pattern =
    /空(?:室|き部屋|き室)数\s*:?\s*(\d{1,3})(?!\d|号)|(?:空室|空き部屋|空き|募集中)\s*:?\s*(?:が|は)?\s*(\d{1,3})\s*(?:室(?!番)|部屋|戸|件)|(?<!全\s?)(?<!\d)(\d{1,3})\s*(?:室|部屋|戸|件)\s*(?:の|が)?\s*(?:空室|空き|募集中)|(?<!\d)(\d{1,3}) (?:rooms?|units?|vacanc(?:y|ies))(?: (?:are|is|currently))* (?:available|vacant|open)|(?<!\d)(\d{1,3}) (?:available|vacant|open) (?:rooms?|units?)|(?:vacanc(?:y|ies)|available rooms)\s*:\s*(\d{1,3})(?!\d)/giu;
  return [...text.matchAll(pattern)].map((m) => Number(m.slice(1).find((g) => g !== undefined)));
}

export function feeYen(amount: Amount, rentYen: number): number | "zero" | null {
  if (amount.kind === "none") return "zero";
  if (amount.kind === "months") return Math.round(amount.months * rentYen);
  return single(amount);
}
