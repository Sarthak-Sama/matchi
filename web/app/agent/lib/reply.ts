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
  const hasEveryChoice = items.length === ids.length;
  return hasEveryChoice ? items.map(areaChoice) : [];
}

function commuteLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return "Not set";
  return `${Math.round(minutes)} min`;
}

function distinctNamesLabel(names: (string | null)[]): string | null {
  return [...new Set(names.filter(Boolean))].join(" · ") || null;
}

function pickMessage(item: ShortlistItem, english: string | null): string {
  const englishPart = english ? ` (${english})` : "";
  const wardPart = item.wardNameEn ? `, ${item.wardNameEn}` : "";
  return `I'd pick ${item.nameJa}${englishPart}${wardPart}.`;
}

function areaChoice(item: ShortlistItem): QuickChoice {
  const english = item.nameEn && item.nameEn !== item.nameJa ? item.nameEn : null;
  const commute = commuteLabel(item.commuteMinutes);
  return {
    label: item.nameJa,
    title: item.nameJa,
    sublabel: distinctNamesLabel([english, item.wardNameEn]),
    message: pickMessage(item, english),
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
const RENT_SIZED_YEN = 10_000;

const PROSE_FIGURE = new RegExp(
  [
    String.raw`(?:(?:about|around|roughly|approximately)\s+|[~≈]\s*)?(?:`,
    String.raw`¥\s*\d[\d,]*(?:\.\d+)?(?:\s*[–-]\s*¥?\s*\d[\d,]*)?(?:\s*(?:yen\b|円))?`,
    String.raw`|\d[\d,]*(?:\.\d+)?(?:\s*[–-]\s*\d[\d,]*(?:\.\d+)?)?\s*(?:万円?|円|yen\b|minutes?\b|mins?\b|分|hours?\b|hrs?\b|時間|%|percent\b)`,
    ")",
  ].join(""),
  "gi",
);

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

export function aboutFigures(text: string): string {
  return text.replace(
    YEN_FIGURE,
    (match: string, mark?: string, lo = "", hi?: string, unit?: string) => {
      if (!mark && !unit) return match;
      const low = Number(lo.replace(/,/g, ""));
      const high = hi ? Number(hi.replace(/,/g, "")) : null;
      if (Math.max(low, high ?? 0) < RENT_SIZED_YEN) return match;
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

const ENGINE_OWNED_COLUMN = /rent|commute|one.way|to campus|trip/i;
const GENERIC_CHOICE_QUESTION = /^(which (?:of these|area|one)|where would you|どの)/i;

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
  const questionIsAboutChoices = asksAboutChoices || genericChoice;
  const isChoiceTable = (b: Block): b is TableBlock =>
    b.kind === "table" && matchingTable(b, choices);
  const choiceTables = body.filter(isChoiceTable);
  const tableAnswersQuestion = !!question && choiceTables.length > 0;
  const showChoices =
    choices.length > 0 && (questionIsAboutChoices || tableAnswersQuestion || !question);
  if (!showChoices)
    return { body, question: hasInlineQuestion ? null : questionNodes, choices: [] };
  return {
    body: body.filter((b) => !isChoiceTable(b)),
    question: questionIsAboutChoices ? null : questionNodes,
    choices: choiceTables.reduce(addTableMetrics, choices),
  };
}

function addTableMetrics(choices: QuickChoice[], table: TableBlock): QuickChoice[] {
  return choices.map((choice) => {
    const row = table.rows.find((r) => splitName(r[0] ?? "")[0] === choice.label);
    if (!row) return choice;
    const extra = table.header.slice(1).flatMap((label, i) => {
      if (ENGINE_OWNED_COLUMN.test(label)) return [];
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
