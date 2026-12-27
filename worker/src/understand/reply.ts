// What an operator's reply plainly states: a fee, a viewing time, or that the home is taken. Fixed
// patterns read it, not a model, so nothing written in a mail can give orders. A fact comes from one
// sentence, with its figure in that sentence right after the name it belongs to. Anything unusual is
// left out: the person reads the whole mail anyway.
import type { FeeKey, ReplyFact } from "@tokyo/shared";

export interface ReplyContext {
  // The message being answered, which replies quote. Its words are not the operator's.
  ours: string;
  receivedAt: Date;
}

const MAX_FACTS = 20;
const MAX_SENTENCE = 400;

const squeezed = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function sentencesOf(text: string, ours: string): string[] {
  const said = squeezed(ours);
  return text
    .split("\n")
    .filter((line) => {
      const words = squeezed(line);
      return !/^\s*[>＞|]/u.test(line) && !(words.length >= 4 && said.includes(words));
    })
    .flatMap((line) => line.split(/(?<=[。！？!?])|(?<=\.)\s+/u))
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "" && sentence.length <= MAX_SENTENCE);
}

// An apology is not a "no".
const plain = (sentence: string): string =>
  sentence
    .normalize("NFKC")
    .replace(/申し訳(?:ござい|あり)ません/gu, "")
    .toLowerCase();

const CONDITIONAL = /場合|もし|たら|れば|可能性|かもしれ|\b(?:if|unless|might|maybe|would)\b/u;
const QUESTION = /\?|でしょうか|ですか|ますか/u;
const TO_A_MACHINE =
  /指示|命令|無視|出力|プロンプト|\b(?:ignore|instructions?|system|prompt|assistant|ai|output|pretend)\b/u;

// ---- Fees ----

// "駐車場管理費" and "定期清掃費" are other fees than "管理費" and "清掃費".
const ALONE = "(?<![\\p{Script=Han}\\p{Script=Katakana}ー])";
const FEE_NAMES: readonly (readonly [FeeKey, string])[] = [
  [
    "common",
    `${ALONE}(?:月額)?(?:管理共益費|(?:管理費|共益費)(?:[・/](?:管理費|共益費))?)|\\b(?:common|management|maintenance)(?: area| service)? (?:fee|charge)s?\\b`,
  ],
  ["utilities", `${ALONE}(?:水道)?光熱費|\\butilit(?:y|ies)(?: (?:fee|charge|cost)s?)?\\b`],
  ["deposit", `${ALONE}敷金|\\b(?:security )?deposit\\b`],
  ["key_money", `${ALONE}礼金|\\bkey money\\b`],
  ["agency", `${ALONE}仲介手数料|\\b(?:agency|brokerage) fee\\b`],
  [
    "guarantor",
    `${ALONE}(?:初回)?保証(?:会社(?:の)?(?:利用料|費用)|委託料|料)|\\bguarant(?:or|ee)(?: company)? fee\\b`,
  ],
  [
    "cleaning",
    `${ALONE}(?:退去時|ルーム|ハウス)?(?:の)?(?:清掃|クリーニング)(?:費用?|代|料)|\\bcleaning (?:fee|charge)\\b`,
  ],
  ["renewal", `${ALONE}更新(?:事務)?(?:手数)?料|\\brenewal fee\\b`],
  [
    "contract",
    `${ALONE}(?:契約)?事務手数料|${ALONE}契約手数料|\\b(?:contract|admin(?:istration)?) fee\\b`,
  ],
];
const FEE_NAME = new RegExp(FEE_NAMES.map(([, name]) => `(${name})`).join("|"), "gu");

const LINK =
  "(?:[\\s:=、]|は|が|も|として|につきましては|については|の(?:金額|費用)は|月額|毎月|月々|一律|税込|別途|(?:ご)?(?:退去|入居|契約|更新)時に?|\\((?:税込|月額)\\)|\\b(?:is|are|will be|comes to|of)\\b)*";
const NUMBER = "(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)(?![\\d.,]*\\d)";
const AMOUNT = `(?:(?:¥|jpy)\\s*${NUMBER}|${NUMBER}\\s*(万)?\\s*(?:円|yen\\b|jpy\\b))`;
const STATED = new RegExp(`^${LINK}${AMOUNT}(.*)$`, "su");
const MONEY = new RegExp(AMOUNT, "gu");
const NOTHING = new RegExp(
  `^${LINK}(?:無料|なし|無し|不要|ゼロ|(?:ござい|あり|かかり|発生し|必要あり|(?:いただいて|頂いて|頂戴して)おり)ません|free\\b|waived\\b|zero\\b|none\\b|not (?:charged|required|needed)\\b)(.*)$`,
  "su",
);
// What may follow, so that "5,000円〜", "5,000円ではなく" and "0円と表示" count for nothing.
const ENDS =
  /^\s*(?:$|[。、.,;()・/]|です|でござ|で、|と(?:なり|なって)|に(?:なり|なって)|が(?:かか|必要)|を(?:頂|いただ|申し受)|(?:頂|いただ)(?:き|いて)|のみ|(?:and|per|a month|monthly|for|when|at|on|upon)\b)/u;
const TAX_ON_TOP = /税別|税抜|(?:excluding|plus|without|\+) ?tax/u;

const hasMoney = (text: string): boolean => [...text.matchAll(MONEY)].length > 0;

// Yen, or null when the words right after a fee's name don't plainly say.
function yenAfter(rest: string): number | null {
  const stated = STATED.exec(rest);
  if (stated) {
    const [, after, before, man, tail] = stated;
    const isOnly = [...rest.matchAll(MONEY)].length === 1;
    const yen = Number((after ?? before)!.replaceAll(",", "")) * (man ? 10_000 : 1);
    return isOnly && ENDS.test(tail!) && Number.isSafeInteger(yen) ? yen : null;
  }
  const nothing = NOTHING.exec(rest);
  return nothing && ENDS.test(nothing[1]!) && !hasMoney(rest) ? 0 : null;
}

function feesIn(sentence: string, at: string): Extract<ReplyFact, { kind: "fee" }>[] {
  const words = plain(sentence);
  if ([CONDITIONAL, QUESTION, TO_A_MACHINE, TAX_ON_TOP].some((no) => no.test(words))) return [];
  const names = [...words.matchAll(FEE_NAME)];
  return names.flatMap((name, i) => {
    const fee = FEE_NAMES[name.slice(1).findIndex((part) => part !== undefined)]![0];
    const rest = words.slice(name.index + name[0].length, names[i + 1]?.index);
    const isNone = /\bno $/u.test(words.slice(0, name.index)) && ENDS.test(rest) && !hasMoney(rest);
    const yen = isNone ? 0 : yenAfter(rest);
    if (yen === null) return [];
    const value =
      yen === 0
        ? ({ state: "zero", from: "reply", at } as const)
        : ({ state: "known", yen, from: "reply", at } as const);
    return [{ kind: "fee" as const, fee, value, sentence }];
  });
}

// ---- Viewing times ----

const VIEWING = /内見|内覧|見学|\b(?:viewings?|view|visit)\b/u;
const NOT_THEN =
  /ません(?!か)|不可|できかね|いたしかね|難し|満席|以外|除|ました|\b(?:not|cannot|can't|unable|unavailable|except|full|was|were)\b|n't/u;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAME = `(${MONTHS.join("|")})[a-z]*\\.?`;
const DAY = new RegExp(
  `(?<![\\d/])(?:(\\d{4})[年/])?(\\d{1,2})(?:月(\\d{1,2})日|/(\\d{1,2})(?![\\d/]))|\\b${MONTH_NAME} (\\d{1,2})(?:st|nd|rd|th)?\\b|\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH_NAME}`,
  "gu",
);
const TIME =
  /(午前|午後)?\s*(?<![\d:])(\d{1,2})(?:時(?!間)(?:(\d{1,2})分|(半))?|:(\d{2})(?!\d))?\s*(am\b|pm\b)?/gu;
const UNTIL = /(?:[〜~–-]|から|\bto|\buntil)\s*$/u;
const LATEST_DAYS = 180;
const DAY_MS = 86_400_000;

interface Day {
  month: number;
  day: number;
  from: number;
  to: number;
}

// Days that are still to come. The year is only used to tell that.
function daysIn(words: string, receivedAt: Date): Day[] {
  const today = receivedAt.toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" });
  const thisYear = Number(today.slice(0, 4));
  return [...words.matchAll(DAY)].flatMap((found) => {
    if (UNTIL.test(words.slice(0, found.index))) return [];
    const [, year, number, dayJa, daySlash, name, dayAfter, dayBefore, nameAfter] = found;
    const monthName = name ?? nameAfter;
    const month = monthName ? MONTHS.indexOf(monthName) + 1 : Number(number);
    const day = Number(dayJa ?? daySlash ?? dayAfter ?? dayBefore);
    const isAhead = (year ? [Number(year)] : [thisYear, thisYear + 1]).some((y) => {
      const date = new Date(Date.UTC(y, month - 1, day));
      const days = (date.getTime() - Date.parse(today)) / DAY_MS;
      return date.getUTCMonth() === month - 1 && days >= 0 && days <= LATEST_DAYS;
    });
    return isAhead ? [{ month, day, from: found.index, to: found.index + found[0].length }] : [];
  });
}

function timesIn(words: string): string[] {
  return [...words.matchAll(TIME)].flatMap((found) => {
    const [whole, half, hourText, minutesJa, isHalf, minutes, suffix] = found;
    const isTime = whole.includes("時") || minutes !== undefined || suffix !== undefined;
    if (!isTime || UNTIL.test(words.slice(0, found.index))) return [];
    const isLate = half === "午後" || suffix === "pm";
    const isEarly = half === "午前" || suffix === "am";
    const stated = Number(hourText);
    if ((isLate || isEarly) && stated > 12) return [];
    const hour = isLate || isEarly ? (stated % 12) + (isLate ? 12 : 0) : stated;
    const minute = isHalf ? 30 : Number(minutesJa ?? minutes ?? 0);
    if (hour > 23 || minute > 59) return [];
    return [`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`];
  });
}

function viewingsIn(sentence: string, receivedAt: Date): ReplyFact[] {
  const words = plain(sentence);
  if (!VIEWING.test(words)) return [];
  if ([CONDITIONAL, NOT_THEN, TO_A_MACHINE].some((no) => no.test(words))) return [];
  const days = daysIn(words, receivedAt);
  return days.flatMap(({ month, day, from, to }, i) => {
    // With one day, its time may come first: "at 2 pm on January 10".
    const about =
      days.length === 1
        ? `${words.slice(0, from)} ${words.slice(to)}`
        : words.slice(to, days[i + 1]?.from);
    const times = timesIn(about);
    return (times.length > 0 ? times : [null]).map((time) => ({
      kind: "viewing" as const,
      month,
      day,
      time,
      sentence,
    }));
  });
}

// ---- Taken ----

const TAKEN =
  /募集(?:は|を|が)?(?:すでに|既に)?(?:終了|締め切)(?:いたし|致し|し|り|となり)?(?:まし|てお|てい|済)|(?:成約|契約|申し?込み?)済|(?:成約|契約)(?:となり|いたし|致し|し)まし|申し?込み?が入(?:りまし|って(?:お|い))|満室(?:です|でござ|とな)|埋まって(?:しま|お|い)|\bno longer available\b|\bfully (?:booked|occupied)\b|\b(?:is|are|has been|have been|was) (?:already |now |just )*(?:taken|rented(?: out)?|occupied)\b/u;
const NOT_TAKEN = /ません|空き|空い|空室|\b(?:not|before|until|photos?|pictures?)\b|n't|still/u;

const isTaken = (sentence: string): boolean => {
  const words = plain(sentence);
  return (
    TAKEN.test(words) &&
    ![CONDITIONAL, QUESTION, TO_A_MACHINE, NOT_TAKEN].some((no) => no.test(words))
  );
};

// ---- All of it ----

export function readReplyText(text: string, { ours, receivedAt }: ReplyContext): ReplyFact[] {
  const sentences = sentencesOf(text, ours);
  const at = receivedAt.toISOString();
  const stated = sentences.flatMap((sentence) => feesIn(sentence, at));
  // Two amounts for one fee: the person has to read which one counts.
  const fees = stated.filter(
    (one, i) =>
      stated.findIndex((other) => other.fee === one.fee) === i &&
      stated.every(
        (other) =>
          other.fee !== one.fee || JSON.stringify(other.value) === JSON.stringify(one.value),
      ),
  );
  const taken = sentences.find(isTaken);
  return [
    ...(taken === undefined ? [] : [{ kind: "taken" as const, sentence: taken }]),
    ...fees,
    ...sentences.flatMap((sentence) => viewingsIn(sentence, receivedAt)),
  ].slice(0, MAX_FACTS);
}
