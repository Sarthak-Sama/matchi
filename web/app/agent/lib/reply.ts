import type { AgentStateView, ShortlistItem } from "./types";
import {
  plainText,
  splitName,
  splitQuestion,
  parseBlocks,
  type Block,
  type Inline,
} from "./markdown";
import { aboutYen, yen } from "./format";
import { hasBrief } from "./derive";

export interface QuickChoice {
  /** Japanese name. Also the key that matches a row in the model's comparison table. */
  label: string;
  title?: string;
  sublabel: string | null;
  message: string;
  metrics: { label: string; value: string }[];
}

export function choicesFor(view: AgentStateView | null): QuickChoice[] {
  const rec = view?.recommendation;
  const q = rec?.nextQuestion;
  if (!rec || !q || rec.shouldStop || q.kind === "profile_fact" || q.kind === "clarify_conflict")
    return [];
  if (q.kind === "time_tradeoff") return tradeoffChoices(q);
  const ids = q.kind === "pair" ? [q.a, q.b] : q.set;
  const items = ids.flatMap((id) => rec.shortlist.find((s) => s.localityId === id) ?? []);
  // A partial choice set would misrepresent the question.
  if (items.length !== ids.length) return [];
  return items.map(areaChoice);
}

function areaChoice(item: ShortlistItem): QuickChoice {
  const english = item.nameEn && item.nameEn !== item.nameJa ? item.nameEn : null;
  const commute =
    item.commuteMinutes !== null && Number.isFinite(item.commuteMinutes)
      ? `${Math.round(item.commuteMinutes)} min`
      : "Not set";
  return {
    label: item.nameJa,
    title: item.nameJa,
    // Names like 本町 exist in several wards, so the romanization and ward are shown; Nerima · Nerima is not.
    sublabel: [...new Set([english, item.wardNameEn].filter(Boolean))].join(" · ") || null,
    message: `I'd pick ${item.nameJa}${english ? ` (${english})` : ""}${item.wardNameEn ? `, ${item.wardNameEn}` : ""}.`,
    metrics: [
      { label: "Rent / month", value: aboutYen(item.rentYen) },
      { label: "One-way trip", value: commute },
    ],
  };
}

function tradeoffChoices(q: { yen: number; minutes: number }): QuickChoice[] {
  const price = `${yen(q.yen)} more a month to save ${q.minutes} minutes each way`;
  return [
    { label: "Yes", message: `Yes, I'd pay ${price}.` },
    { label: "No", message: `No, I wouldn't pay ${price}.` },
  ].map((c) => ({ ...c, sublabel: null, metrics: [] }));
}

export function showsInlineQuestion(view: AgentStateView | null): boolean {
  const rec = view?.recommendation;
  return (
    hasBrief(view?.profile) &&
    !!rec &&
    rec.shortlist.length > 0 &&
    !rec.shouldStop &&
    !!rec.nextQuestion
  );
}

const YEN_FIGURE =
  /(?:(?:about|around|roughly|approximately)\s+|[~≈]\s*)?(¥\s*)?(\d[\d,]*)(?:\s*[–-]\s*(?:¥\s*)?(\d[\d,]*))?(\s*(?:yen\b|円))?/gi;
/** Rent-sized amounts only; smaller yen figures (trade-offs, fees) stay exact. */
const ROUNDING_FLOOR = 10_000;

const PROSE_FIGURE = new RegExp(
  [
    String.raw`(?:(?:about|around|roughly|approximately)\s+|[~≈]\s*)?(?:`,
    String.raw`¥\s*\d[\d,]*(?:\.\d+)?(?:\s*[–-]\s*¥?\s*\d[\d,]*)?(?:\s*(?:yen\b|円))?`,
    String.raw`|\d[\d,]*(?:\.\d+)?(?:\s*[–-]\s*\d[\d,]*(?:\.\d+)?)?\s*(?:万円?|円|yen\b|minutes?\b|mins?\b|分|hours?\b|hrs?\b|時間|%|percent\b)`,
    ")",
  ].join(""),
  "gi",
);

/** Splits prose into plain runs and the money, time and percent figures the renderer sets in heavier ink. */
export function splitProseFigures(text: string): { text: string; figure: boolean }[] {
  const parts: { text: string; figure: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(PROSE_FIGURE)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), figure: false });
    parts.push({ text: m[0], figure: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), figure: false });
  return parts;
}

/** Display only: "63,000 yen" becomes "about ¥63k", as on the cards. */
export function aboutFigures(text: string): string {
  return text.replace(
    YEN_FIGURE,
    (match: string, mark?: string, lo = "", hi?: string, unit?: string) => {
      if (!mark && !unit) return match;
      const low = Number(lo.replace(/,/g, ""));
      const high = hi ? Number(hi.replace(/,/g, "")) : null;
      if (Math.max(low, high ?? 0) < ROUNDING_FLOOR) return match;
      if (high === null) return aboutYen(low);
      return `${aboutYen(low)}–${Math.round(high / 1000).toLocaleString("en-US")}k`;
    },
  );
}

export interface PresentedReply {
  body: Block[];
  question: Inline[] | null;
  choices: QuickChoice[];
}

type TableBlock = Extract<Block, { kind: "table" }>;

const GENERIC_CHOICE_QUESTION = /^(which (?:of these|area|one)|where would you|どの)/i;

/**
 * Consolidate only a matching comparison; unrelated tables and extra facts survive.
 * With an inline question on the page, the model's trailing question is dropped so
 * the turn asks one thing (unless the reply carries the choice cards itself).
 */
export function presentReply(
  text: string,
  choices: QuickChoice[] = [],
  hasInlineQuestion = false,
): PresentedReply {
  const { body, question } = splitQuestion(parseBlocks(text));
  const questionNodes = question ? question.children : null;
  const questionText = questionNodes ? plainText(questionNodes) : "";
  const asksAboutChoices = choices.some((c) => questionText.includes(c.label));
  const genericChoice = GENERIC_CHOICE_QUESTION.test(questionText);
  const isChoiceTable = (b: Block): b is TableBlock =>
    b.kind === "table" && matchingTable(b, choices);
  const choiceTables = body.filter(isChoiceTable);
  const showChoices =
    choices.length > 0 &&
    (asksAboutChoices || genericChoice || (!!question && choiceTables.length > 0) || !question);
  if (!showChoices)
    return { body, question: hasInlineQuestion ? null : questionNodes, choices: [] };
  return {
    body: body.filter((b) => !isChoiceTable(b)),
    question: asksAboutChoices || genericChoice ? null : questionNodes,
    choices: choiceTables.reduce(addTableMetrics, choices),
  };
}

function addTableMetrics(choices: QuickChoice[], table: TableBlock): QuickChoice[] {
  return choices.map((choice) => {
    const row = table.rows.find((r) => splitName(r[0] ?? "")[0] === choice.label);
    if (!row) return choice;
    const extra = table.header.slice(1).flatMap((label, i) => {
      // The engine owns rent and travel values; keep any other comparison facts.
      if (/rent|commute|one.way|to campus|trip/i.test(label)) return [];
      return [{ label, value: (row[i + 1] ?? "").replace(/\*\*/g, "") }];
    });
    return { ...choice, metrics: [...choice.metrics, ...extra] };
  });
}

function matchingTable(table: TableBlock, choices: QuickChoice[]): boolean {
  const names = table.rows.map((r) => splitName(r[0] ?? "")[0]);
  return (
    choices.length > 0 &&
    names.length === choices.length &&
    new Set(names).size === names.length &&
    choices.every((c) => names.includes(c.label))
  );
}
