type FigureUnit = "yen" | "minutes" | "hours" | "percent" | "count";

export interface Figure {
  raw: string;
  value: number;
  unit: FigureUnit;
}

export function parseNumber(token: string): number {
  return Number(token.replace(/,/g, ""));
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
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const WORD = `(?:${[...Object.keys(TENS), ...Object.keys(ONES)].join("|")})`;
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

const KANJI: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const SPELLED_JA = /([一二三四五六七八九十百]+)(万円|分|時間|パーセント|円)/g;

function kanjiToNumber(text: string): number {
  if (text === "百") return 100;
  const [tens, ones, extra] = text.split("十");
  if (extra !== undefined || text.includes("百")) return NaN;
  const digit = (d: string | undefined): number =>
    d === "" || d === undefined ? 0 : (KANJI[d] ?? NaN);
  if (ones === undefined) return digit(tens);
  return (tens === "" ? 1 : digit(tens)) * 10 + digit(ones);
}

function spelledEnglishFigures(reply: string): Figure[] {
  const figures: Figure[] = [];
  for (const m of reply.matchAll(SPELLED)) {
    const [raw, words = "", thousand, suffix = ""] = m;
    const unit = unitOf(suffix);
    if (unit === undefined || (thousand && unit !== "yen")) continue;
    const value = wordsToNumber(words) * (thousand ? 1000 : 1);
    figures.push({ raw: raw.trim(), value, unit });
  }
  return figures;
}

function spelledJapaneseFigures(reply: string): Figure[] {
  const figures: Figure[] = [];
  for (const m of reply.matchAll(SPELLED_JA)) {
    const [raw, numeral = "", suffix = ""] = m;
    const n = kanjiToNumber(numeral);
    if (!Number.isFinite(n)) continue;
    if (suffix === "万円") {
      figures.push({ raw, value: n * 10_000, unit: "yen" });
    } else {
      figures.push({ raw, value: n, unit: unitOf(suffix) ?? "count" });
    }
  }
  return figures;
}

function spelledFigures(reply: string): Figure[] {
  return [...spelledEnglishFigures(reply), ...spelledJapaneseFigures(reply)];
}

export function extractFigures(reply: string): Figure[] {
  const figures: Figure[] = spelledFigures(reply.normalize("NFKC"));
  for (const match of reply.normalize("NFKC").matchAll(FIGURE)) {
    const [whole, yenPrefix, digits = "", multiplier, suffix] = match;
    const scale = multiplier ? (MULTIPLIER[multiplier.toLowerCase()] ?? 1) : 1;
    let unit = unitOf(suffix);
    const impliesYen = yenPrefix || multiplier === "万" || multiplier === "千";
    if (impliesYen) unit ??= "yen";
    if (unit === undefined) continue;
    const isOtherUnitWithMultiplier = unit !== "yen" && multiplier && !yenPrefix;
    if (isOtherUnitWithMultiplier) continue;
    const base = parseNumber(digits);
    if (!Number.isFinite(base)) continue;
    const value = unit === "yen" ? Math.round(base * scale) : base;
    figures.push({ raw: whole.trim(), value, unit });
  }
  return figures;
}

export const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

export function matches(
  figure: Figure,
  values: readonly number[],
  counts: readonly number[],
): boolean {
  const { value } = figure;
  const any = (test: (candidate: number) => boolean): boolean => values.some(test);
  switch (figure.unit) {
    case "yen":
      return any((c) => {
        const unsigned = Math.abs(c);
        return near(unsigned, value) || near(Math.round(unsigned / 1000) * 1000, value);
      });
    case "minutes":
      return any((c) => near(c, value) || near(Math.round(c), value));
    case "hours":
      return any((c) => near(c, value) || near(Math.round(c), value * 60));
    case "percent":
      return any(
        (c) =>
          near(c, value) ||
          near(Math.round(c), value) ||
          (c >= 0 && c <= 1 && near(Math.round(c * 100), value)),
      );
    case "count":
      return any((c) => near(c, value)) || counts.includes(value);
  }
}
