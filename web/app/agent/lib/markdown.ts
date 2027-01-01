export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "code"; text: string };

export type Align = "left" | "right" | "center" | null;

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; children: Inline[] }
  | { kind: "paragraph"; children: Inline[]; raw: string }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "quote"; children: Inline[] }
  | { kind: "rule" }
  | { kind: "table"; header: string[]; align: Align[]; rows: string[][] };

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function alignOf(cell: string): Align {
  const c = cell.trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

interface ParsedBlock {
  block: Block;
  next: number;
}

type BlockParser = (lines: string[], at: number) => ParsedBlock | null;

function isTableStart(line: string, next: string | undefined): boolean {
  return line.includes("|") && next !== undefined && TABLE_DIVIDER.test(next);
}

function isBlockStart(line: string, next: string | undefined): boolean {
  return (
    HEADING.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line) ||
    QUOTE.test(line) ||
    RULE.test(line) ||
    isTableStart(line, next)
  );
}

const parseHeadingBlock: BlockParser = (lines, at) => {
  const heading = HEADING.exec(lines[at]!);
  if (!heading) return null;
  const level = Math.min(heading[1]!.length, 3) as 1 | 2 | 3;
  return { block: { kind: "heading", level, children: parseInline(heading[2]!) }, next: at + 1 };
};

const parseRuleBlock: BlockParser = (lines, at) =>
  RULE.test(lines[at]!) ? { block: { kind: "rule" }, next: at + 1 } : null;

const parseTableBlock: BlockParser = (lines, at) => {
  if (!isTableStart(lines[at]!, lines[at + 1])) return null;
  const header = splitRow(lines[at]!);
  const align = splitRow(lines[at + 1]!).map(alignOf);
  const rows: string[][] = [];
  let next = at + 2;
  while (next < lines.length && lines[next]!.includes("|") && lines[next]!.trim() !== "") {
    const cells = splitRow(lines[next]!);
    rows.push(header.map((_, column) => cells[column] ?? ""));
    next++;
  }
  return { block: { kind: "table", header, align, rows }, next };
};

const isListContinuation = (line: string): boolean => line.trim() !== "" && /^\s{2,}\S/.test(line);

const parseListBlock: BlockParser = (lines, at) => {
  if (!BULLET.test(lines[at]!) && !ORDERED.test(lines[at]!)) return null;
  const ordered = !BULLET.test(lines[at]!);
  const pattern = ordered ? ORDERED : BULLET;
  const items: Inline[][] = [];
  let next = at;
  while (next < lines.length) {
    const item = pattern.exec(lines[next]!);
    if (item) {
      items.push(parseInline(item[1]!));
    } else if (isListContinuation(lines[next]!) && items.length > 0) {
      items[items.length - 1]!.push(
        { kind: "text", text: " " },
        ...parseInline(lines[next]!.trim()),
      );
    } else break;
    next++;
  }
  return { block: { kind: "list", ordered, items }, next };
};

const parseQuoteBlock: BlockParser = (lines, at) => {
  if (!QUOTE.test(lines[at]!)) return null;
  const parts: string[] = [];
  let next = at;
  while (next < lines.length && QUOTE.test(lines[next]!)) {
    parts.push(QUOTE.exec(lines[next]!)![1]!);
    next++;
  }
  return { block: { kind: "quote", children: parseInline(parts.join(" ")) }, next };
};

function parseParagraphBlock(lines: string[], at: number): ParsedBlock {
  const parts = [lines[at]!.trim()];
  let next = at + 1;
  while (
    next < lines.length &&
    lines[next]!.trim() !== "" &&
    !isBlockStart(lines[next]!, lines[next + 1])
  ) {
    parts.push(lines[next]!.trim());
    next++;
  }
  const raw = parts.join(" ");
  return { block: { kind: "paragraph", children: parseInline(raw), raw }, next };
}

const SPECIFIC_BLOCK_PARSERS: BlockParser[] = [
  parseHeadingBlock,
  parseRuleBlock,
  parseTableBlock,
  parseListBlock,
  parseQuoteBlock,
];

function parseBlockAt(lines: string[], at: number): ParsedBlock {
  for (const parse of SPECIFIC_BLOCK_PARSERS) {
    const parsed = parse(lines, at);
    if (parsed) return parsed;
  }
  return parseParagraphBlock(lines, at);
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    if (lines[at]!.trim() === "") {
      at++;
      continue;
    }
    const { block, next } = parseBlockAt(lines, at);
    blocks.push(block);
    at = next;
  }
  return blocks;
}

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer !== "") out.push({ kind: "text", text: buffer });
    buffer = "";
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "`") {
      const end = source.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ kind: "code", text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (source.startsWith("**", i) || source.startsWith("__", i)) {
      const marker = source.slice(i, i + 2);
      const end = source.indexOf(marker, i + 2);
      if (end > i + 2) {
        flush();
        out.push({ kind: "strong", children: parseInline(source.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && source[i + 1] !== " " && source[i + 1] !== ch) {
      const startsAtWordBoundary = ch === "*" || i === 0 || /[\s(]/.test(source[i - 1]!);
      const end = source.indexOf(ch, i + 1);
      if (startsAtWordBoundary && end > i + 1 && source[end - 1] !== " ") {
        flush();
        out.push({ kind: "em", children: parseInline(source.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    buffer += ch;
    i++;
  }
  flush();
  return out;
}

export function plainText(nodes: readonly Inline[]): string {
  return nodes
    .map((n) => (n.kind === "text" || n.kind === "code" ? n.text : plainText(n.children)))
    .join("");
}

// A reply as a screen reader should say it: the words without the marks.
export function spokenText(source: string): string {
  const say = (block: Block): string => {
    if (block.kind === "rule") return "";
    if (block.kind === "list") return block.items.map(plainText).join("\n");
    if (block.kind === "table")
      return [block.header, ...block.rows]
        .map((row) => row.map((cell) => plainText(parseInline(cell))).join(", "))
        .join("\n");
    return plainText(block.children);
  };
  return parseBlocks(source).map(say).filter(Boolean).join("\n");
}

export type CellUnit = "yen" | "minutes" | "percent" | "hours";

export interface CellFigure {
  value: number;
  unit: CellUnit;
}

const CELL_FIGURE =
  /^[~≈]?\s*(¥\s*)?(\d[\d,]*(?:\.\d+)?)\s*(万)?\s*(円|yen|jpy|min(?:ute)?s?|分|%|percent|h(?:ou)?rs?|hours?|時間)?/i;

export function cellFigure(cell: string): CellFigure | null {
  const m = CELL_FIGURE.exec(cell.replace(/\*\*/g, "").normalize("NFKC").trim());
  if (!m) return null;
  const [, yen, digits, man, suffix] = m;
  const base = Number(digits!.replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  const s = suffix?.toLowerCase();
  if (yen || man || s === "円" || s === "yen" || s === "jpy")
    return { value: man ? base * 10_000 : base, unit: "yen" };
  if (s === "%" || s === "percent") return { value: base, unit: "percent" };
  if (s === "分" || s?.startsWith("min")) return { value: base, unit: "minutes" };
  if (s === "時間" || s?.startsWith("h")) return { value: base, unit: "hours" };
  return null;
}

export interface NumericColumn {
  index: number;
  unit: CellUnit;
  values: (number | null)[];
  min: number;
  max: number;
  best: number;
}

export function numericColumns(table: { header: string[]; rows: string[][] }): NumericColumn[] {
  const out: NumericColumn[] = [];
  table.header.forEach((_, index) => {
    if (index === 0) return;
    const figures = table.rows.map((r) => cellFigure(r[index] ?? ""));
    const units = new Set(figures.filter((f): f is CellFigure => f !== null).map((f) => f.unit));
    const present = figures.filter((f) => f !== null).length;
    if (units.size !== 1 || present < 2) return;
    const unit = [...units][0]!;
    const values = figures.map((f) => f?.value ?? null);
    const nums = values.filter((v): v is number => v !== null);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    out.push({ index, unit, values, min, max, best: unit === "percent" ? max : min });
  });
  return out;
}

export function isLeadRow(row: readonly string[]): boolean {
  return /^\s*\*\*.*\*\*\s*$/.test(row[0] ?? "");
}

export function splitName(cell: string): [string, string | null] {
  const clean = cell.replace(/\*\*/g, "").trim();
  const m = /^(.+?)\s*[(（]([^()（）]+)[)）]\s*$/.exec(clean);
  return m ? [m[1]!, m[2]!] : [clean, null];
}

export type Question = Extract<Block, { kind: "paragraph" | "quote" }>;

export function splitQuestion(blocks: readonly Block[]): {
  body: Block[];
  question: Question | null;
} {
  const last = blocks[blocks.length - 1];
  if (!last || (last.kind !== "paragraph" && last.kind !== "quote"))
    return { body: [...blocks], question: null };
  if (!/[?？]\s*\**\s*$/.test(plainText(last.children)))
    return { body: [...blocks], question: null };
  if (last.kind === "paragraph") {
    const cut = lastSentenceStart(last.raw);
    if (cut > 0) {
      const lead = last.raw.slice(0, cut).trim();
      const ask = last.raw.slice(cut).trim();
      return {
        body: [
          ...blocks.slice(0, -1),
          { kind: "paragraph", children: parseInline(lead), raw: lead },
        ],
        question: { kind: "paragraph", children: parseInline(ask), raw: ask },
      };
    }
  }
  return { body: blocks.slice(0, -1), question: last };
}

function lastSentenceStart(raw: string): number {
  let at = 0;
  for (const m of raw.matchAll(/[.!。！](?:\*\*)?\s+|[。！]/g)) {
    const end = m.index + m[0].length;
    if (end < raw.length) at = end;
  }
  return at;
}
