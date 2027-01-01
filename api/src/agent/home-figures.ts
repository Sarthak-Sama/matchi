// The figures in a sentence about homes. A home has more kinds of number than an area: sizes,
// floors, years, dates and counts, and a rent written without its unit is still a rent.
export type HomeUnit =
  | "yen"
  | "minutes"
  | "sqm"
  | "tatami"
  | "percent"
  | "months"
  | "days"
  | "age"
  | "year"
  | "floor"
  | "rank"
  | "count"
  | "date"
  | "layout"
  | "storeys"
  | "bare";

export interface HomeFigure {
  unit: HomeUnit;
  value: number | string;
  at: number;
  // "about ¥68k" may be a rounded ¥67,600; "¥68,000" may not.
  isRounded: boolean;
}

// "¥99,000,2020年" is two numbers: a comma only joins groups of three digits.
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?`;
const NUM = `(${NUMBER})`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Whole names only: "2 separate flats" is not a day in September.
const MONTH_NAMES =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTH = `\\b(${MONTH_NAMES})\\b\\.?`;
const SMALL_BARE = 10;

const parse = (digits: string): number => Number(digits.replace(/,/g, ""));
const dayOf = (month: number, day: number): string =>
  `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const monthNumber = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

const ONES =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const WORD = `(?:${[...TENS, ...ONES].join("|")})`;
const UNIT_AFTER = String.raw`(?=[\s-]+(?:\w+\s+){0,2}(?:thousand|yen|minutes?|mins?|hours?|percent|square|sqm|m2|months?|years?|days?|homes?|houses?|flats?|apartments?|rooms?|places?|adverts?|listings?|options?|picks?|sites?|bedrooms?|people|buildings?)\b)`;
const SPELLED = new RegExp(
  `\\b(${WORD}(?:[\\s-]${WORD})?|(?:a|one)\\s+hundred(?:\\s+(?:and\\s+)?${WORD}(?:[\\s-]${WORD})?)?)${UNIT_AFTER}`,
  "gi",
);
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth".split(" ");
const KANJI = "一二三四五六七八九";

function spelledValue(words: string): number {
  return words
    .toLowerCase()
    .split(/[\s-]+/)
    .reduce((sum, word) => {
      if (word === "hundred") return Math.max(1, sum) * 100;
      const ten = TENS.indexOf(word);
      if (ten >= 0) return sum + (ten + 2) * 10;
      return sum + ONES.indexOf(word) + 1;
    }, 0);
}

function kanjiValue(text: string): number {
  let sum = 0;
  let digit = 0;
  for (const char of text) {
    const place = { 十: 10, 百: 100, 千: 1000 }[char];
    if (place === undefined) digit = KANJI.indexOf(char) + 1;
    else {
      sum += (digit || 1) * place;
      digit = 0;
    }
  }
  return sum + digit;
}

// Number words as digits, so one set of patterns reads every way of writing a figure.
export function withDigits(text: string): string {
  return text
    .replace(SPELLED, (words) => String(spelledValue(words.replace(/^a\b/i, "one"))))
    .replace(/(\d)\s+thousand\b/gi, "$1,000")
    .replace(
      new RegExp(`\\b(${ORDINALS.join("|")})(?=[\\s-]+(?:floor|storey)\\b)`, "gi"),
      (word) => `${String(ORDINALS.indexOf(word.toLowerCase()) + 1)}th`,
    )
    .replace(/\bground floor\b/gi, "floor 1")
    .replace(
      // 三軒茶屋 and 百人町 are places.
      /[一二三四五六七八九十百千]+(?=万|円|分|階|年|件|人(?!町)|名|[かヶカヵケ]月|平米|部屋|軒(?!茶屋)|サイト)/g,
      (text) => String(kanjiValue(text)),
    );
}

interface Pattern {
  unit: HomeUnit;
  match: RegExp;
  read: (groups: string[], whole: string) => number | string | null;
}

const COUNTED =
  "homes?|houses?|flats?|apartments?|rooms?|places?|adverts?|listings?|options?|picks?|sites?|bedrooms?|people|buildings?|properties";
const first = ([digits]: string[]): number => parse(digits!);

function yenValue([, digits, scale]: string[]): number {
  const factor = { 万: 10_000, 千: 1_000, k: 1_000 }[scale?.toLowerCase() ?? ""] ?? 1;
  return Math.round(parse(digits!) * factor);
}

// In this order: each match is taken out before the next pattern looks.
const PATTERNS: Pattern[] = [
  { unit: "bare", match: /^\s*\d{1,2}[.)]\s/g, read: () => null },
  {
    unit: "date",
    match: /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g,
    read: ([, month, day]) => dayOf(Number(month), Number(day)),
  },
  {
    unit: "date",
    match: /(?:\d{4}年)?(\d{1,2})月(\d{1,2})日/g,
    read: ([month, day]) => dayOf(Number(month), Number(day)),
  },
  {
    unit: "date",
    match: new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+\\d{4})?\\b`,
      "gi",
    ),
    read: ([day, month]) => dayOf(monthNumber(month!), Number(day)),
  },
  {
    unit: "date",
    match: new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?`, "gi"),
    read: ([month, day]) => dayOf(monthNumber(month!), Number(day)),
  },
  {
    unit: "layout",
    match: /(?<![\d,.¥])([1-9])\s?(R|S?L?D?K)(?![A-Za-z])/g,
    read: ([rooms, kind]) => `${rooms!}${kind!}`,
  },
  {
    unit: "yen",
    match: /(?:¥\s*)?(\d+)万\s*(?:(\d)千|(\d{4}))(?:\s*円)?/g,
    read: ([tens, thousands, rest]) =>
      Number(tens) * 10_000 + Number(thousands ?? 0) * 1_000 + Number(rest ?? 0),
  },
  {
    unit: "yen",
    match: new RegExp(`(¥\\s*)${NUM}\\s*(万|千|k\\b)?(?:\\s*(?:円|yen\\b))?`, "gi"),
    read: yenValue,
  },
  {
    unit: "yen",
    match: new RegExp(`()${NUM}\\s*(万|千|k)?\\s*(?:円|yen\\b|jpy\\b)`, "gi"),
    read: yenValue,
  },
  { unit: "yen", match: new RegExp(`()${NUM}\\s*(万|k\\b)`, "gi"), read: yenValue },
  { unit: "minutes", match: new RegExp(`${NUM}[\\s-]*(?:minutes?|mins?)\\b`, "gi"), read: first },
  { unit: "minutes", match: new RegExp(`${NUM}\\s*分`, "g"), read: first },
  {
    unit: "minutes",
    match: new RegExp(`${NUM}[\\s-]*(?:hours?\\b|hrs?\\b|時間)`, "gi"),
    read: ([hours]) => parse(hours!) * 60,
  },
  {
    unit: "sqm",
    match: new RegExp(
      `${NUM}\\s*(?:m2|m\\^2|sqm\\b|sq\\.?\\s?m\\b|square[\\s-]?met(?:re|er)s?|平米|平方メートル)`,
      "gi",
    ),
    read: first,
  },
  {
    unit: "tatami",
    match: new RegExp(`${NUM}\\s*(?:tatami|mats?\\b|帖|畳|jo\\b)`, "gi"),
    read: first,
  },
  {
    unit: "percent",
    match: new RegExp(`${NUM}\\s*(?:%|percent\\b|パーセント)`, "gi"),
    read: first,
  },
  {
    unit: "months",
    match: new RegExp(`${NUM}[\\s-]*(?:months?\\b|[かヶカヵケ箇]月)`, "gi"),
    read: first,
  },
  { unit: "year", match: /((?:19|20)\d\d)年/g, read: first },
  { unit: "age", match: new RegExp(`${NUM}[\\s-]*(?:years?\\b|yrs?\\b|年)`, "gi"), read: first },
  { unit: "days", match: new RegExp(`${NUM}[\\s-]*(?:days?\\b|日)`, "gi"), read: first },
  { unit: "storeys", match: /(\d+)\s*(?:階建|[\s-]stor(?:ey|ie|y)s?\b)/gi, read: first },
  { unit: "floor", match: /(\d+)(?:st|nd|rd|th)[\s-]+floor/gi, read: first },
  { unit: "floor", match: /\bfloor\s+(\d+)/gi, read: first },
  { unit: "floor", match: /(\d+)階/g, read: first },
  { unit: "rank", match: /(?:#|\bno\.?\s?)(\d+)/gi, read: first },
  { unit: "rank", match: /(\d+)位/g, read: first },
  // "A 1971 building" is its age; "1971 buildings" are many.
  {
    unit: "year",
    match:
      /(?<![\d,.¥])((?:19|20)\d\d)(?=[\s-]+(?:[a-z-]+\s+)?(?:building|build|house|flat|apartment|home|block)\b)/gi,
    read: first,
  },
  { unit: "count", match: new RegExp(`${NUM}\\s+of (?:them|these|those)\\b`, "gi"), read: first },
  {
    unit: "count",
    match: new RegExp(`${NUM}\\s+(?:[a-z'-]+\\s+){0,2}(?:${COUNTED})\\b`, "gi"),
    read: first,
  },
  {
    unit: "count",
    match: new RegExp(`${NUM}[\\s-]*(?:件|部屋|軒|サイト|社|人|名|室|物件|戸)`, "g"),
    read: first,
  },
  { unit: "year", match: /(?<![\d,.])((?:19|20)\d\d)(?!\d|,\d)/g, read: first },
  // What is left that is as large as a rent is read as one.
  {
    unit: "yen",
    match: new RegExp(NUM, "g"),
    read: ([digits], whole) => (/^\d{4,}|,\d{3}/.test(whole) ? parse(digits!) : null),
  },
  {
    unit: "bare",
    match: new RegExp(`(?<![\\w-])${NUM}(?![\\w])`, "g"),
    read: ([digits]) => (parse(digits!) > SMALL_BARE ? parse(digits!) : null),
  },
];

const ABOUT =
  /\b(?:about|around|roughly|approximately|nearly|almost|some)\b|~|約|ほど|前後|くらい|ぐらい/i;
const RANGE_BEFORE = new RegExp(`(¥\\s*)?${NUM}\\s*(?:[-–—~〜～]|to|から)\\s*$`, "i");

export function homeFigures(text: string): HomeFigure[] {
  const figures: HomeFigure[] = [];
  const about = ABOUT.test(text);
  let rest = text;
  const blank = (from: number, length: number): void => {
    rest = rest.slice(0, from) + " ".repeat(length) + rest.slice(from + length);
  };
  for (const { unit, match, read } of PATTERNS) {
    for (const found of [...rest.matchAll(match)]) {
      const [whole, ...groups] = found;
      const value = read(groups, whole);
      const isTaken = value !== null || match === PATTERNS[0]!.match;
      if (!isTaken) continue;
      if (value !== null) {
        const isRounded = about || /[万k]/i.test(whole);
        figures.push({ unit, value, at: found.index, isRounded });
        const low = RANGE_BEFORE.exec(rest.slice(0, found.index));
        if (low && typeof value === "number") {
          const from = parse(low[2]!);
          // "6–8万円": the first number has the same scale as the second.
          const scale =
            unit === "yen" && from < 1000 && value >= 10_000
              ? /万/.test(whole)
                ? 10_000
                : 1_000
              : 1;
          figures.push({ unit, value: from * scale, at: low.index, isRounded: true });
          blank(low.index, low[0].length);
        }
      }
      blank(found.index, whole.length);
    }
  }
  return figures.sort((a, b) => a.at - b.at);
}
