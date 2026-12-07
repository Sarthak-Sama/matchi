// A small local page for rating persona replies by hand, for `--calibrate`. `pnpm judge:rate` serves it on 127.0.0.1 only.
// It shows about 50 replies (planted-defect, perturbed and clean ones, mixed and shuffled) with the person's message,
// the tool results the judge sees and the reply. Planted labels and judge scores are never sent to the page.
// Ratings are saved after every item to judge-labels.human.jsonl; run it again to carry on where you stopped.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";

import { createRng } from "@tokyo/shared";

import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { CRITERIA, compactToolResults, parseLabels, type LabelledReply } from "./judge.js";

const dir = fileURLToPath(new URL(".", import.meta.url));
const readLabels = (name: string): LabelledReply[] =>
  parseLabels(readFileSync(`${dir}${name}`, "utf8"));
const HUMAN_FILE = `${dir}judge-labels.human.jsonl`;
const ITEM_COUNT = 50;
const PERTURBED_COUNT = 6;
const MAX_BODY_CHARS = 10_000;
const DEFAULT_PORT = 4173;

const contextKey = (r: LabelledReply): string => JSON.stringify([r.userMessage, r.toolResults]);
const itemKey = (r: { userMessage: string; reply: string }): string =>
  JSON.stringify([r.userMessage, r.reply]);

/** Seeded, so a restart shows the same order and ratings can resume. */
function shuffle<T>(items: readonly T[], seed: number): T[] {
  const rng = createRng(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** About 50 replies with distinct contexts: every planted one, some perturbed, the reference replies with a low label, then clean ones. */
function pickItems(
  challenge: readonly LabelledReply[],
  perturbed: readonly LabelledReply[],
  reference: readonly LabelledReply[],
): LabelledReply[] {
  const seen = new Set<string>();
  const picked: LabelledReply[] = [];
  const add = (r: LabelledReply): void => {
    if (picked.length >= ITEM_COUNT || seen.has(contextKey(r))) return;
    seen.add(contextKey(r));
    picked.push(r);
  };
  challenge.filter((r) => r.defect !== undefined).forEach(add);
  shuffle(perturbed, 7).slice(0, PERTURBED_COUNT).forEach(add);
  reference.filter((r) => CRITERIA.some((c) => r.labels[c] < 4)).forEach(add);
  shuffle([...challenge, ...reference], 11).forEach(add);
  return shuffle(picked, 2026);
}

interface Range {
  low?: number;
  high?: number;
}

interface NamedArea {
  names?: { untrusted_text?: { name_en?: string; name_ja?: string; ward_name_en?: string } };
}

interface ShortlistFacts extends NamedArea {
  rent_yen?: number;
  rent_range_yen?: Range;
  commute_minutes?: number;
  commute_range_minutes?: Range;
  chance_best_percent?: number;
}

interface AnchorFacts {
  trips_per_week?: number;
  period?: string;
  late_return?: boolean;
  cap?: unknown;
}

interface ProfileFacts {
  layout?: string;
  budget?: { yen?: number; firm?: boolean };
  commute_cap?: unknown;
  anchors?: AnchorFacts[];
}

interface RelaxFacts {
  limit?: string;
  new_value?: unknown;
  areas_gained?: { count?: number };
  yen_gained?: { yen?: number };
}

interface LookupFacts extends NamedArea {
  kind?: string;
  daily_life?: object;
}

/** The fields of the tool results (api/src/agent/tools.ts) that the page shows as facts. */
interface ToolResultFacts {
  profile?: ProfileFacts;
  shortlist?: ShortlistFacts[];
  feasible_count?: { count?: number };
  prior_driven?: boolean;
  excluded?: Record<string, number>;
  relax?: RelaxFacts[];
  alternative?: NamedArea;
  matches?: LookupFacts[];
  refused_anchors?: unknown[];
}

const money = (n: number | undefined): string =>
  typeof n === "number" ? n.toLocaleString("en-US") : "?";

function nameOf(area: NamedArea): string {
  const names = area.names?.untrusted_text;
  if (names === undefined) return "?";
  const ward = names.ward_name_en === undefined ? "" : ` (${names.ward_name_en})`;
  return `${names.name_en ?? ""} ${names.name_ja ?? ""}${ward}`.trim();
}

function profileLines(profile: ProfileFacts): string[] {
  const { budget, commute_cap: commuteCap, anchors = [] } = profile;
  const budgetText = budget ? `${money(budget.yen)} yen${budget.firm ? " (firm)" : ""}` : "none";
  const capText = commuteCap ? JSON.stringify(commuteCap) : "none";
  const lines = [
    `Profile: layout ${profile.layout ?? "none"}, budget ${budgetText}, commute cap ${capText}, ${anchors.length} anchor(s)`,
  ];
  for (const a of anchors) {
    const late = a.late_return ? ", late return" : "";
    const cap = a.cap ? `, cap ${JSON.stringify(a.cap)}` : "";
    lines.push(`  anchor: ${a.trips_per_week}x a week, ${a.period}${late}${cap}`);
  }
  return lines;
}

function shortlistLine(row: ShortlistFacts): string {
  const rent = row.rent_range_yen;
  const trip = row.commute_range_minutes;
  return `${nameOf(row)}: rent ${money(row.rent_yen)} (${money(rent?.low)}-${money(rent?.high)}), trip ${row.commute_minutes ?? "?"} min (${trip?.low ?? "?"}-${trip?.high ?? "?"}), chance best ${row.chance_best_percent ?? "?"}%`;
}

function relaxLine(option: RelaxFacts): string {
  return `Loosen ${option.limit} to ${JSON.stringify(option.new_value)}: gains ${option.areas_gained?.count} areas, worth ${money(option.yen_gained?.yen)} yen a month`;
}

function lookupLine(match: LookupFacts): string {
  const dailyLife = match.daily_life
    ? ` daily life ${JSON.stringify({ ...match.daily_life, within: undefined })}`
    : "";
  return `Lookup ${match.kind ?? "area"}: ${nameOf(match)}${dailyLife}`;
}

function digestOne(result: ToolResultFacts): string[] {
  const lines: string[] = [];
  if (result.profile) lines.push(...profileLines(result.profile));
  lines.push(...(result.shortlist ?? []).map(shortlistLine));
  if (result.feasible_count) lines.push(`Areas within the limits: ${result.feasible_count.count}`);
  if (result.prior_driven)
    lines.push("The list rests on typical preferences, not on the person's answers.");
  if (result.excluded) {
    const excluded = Object.entries(result.excluded)
      .filter(([, n]) => n !== 0)
      .map(([reason, n]) => `${reason} ${n}`);
    if (excluded.length > 0) lines.push(`Excluded: ${excluded.join(", ")}`);
  }
  lines.push(...(result.relax ?? []).map(relaxLine));
  if (result.alternative) lines.push(`Alternative: ${nameOf(result.alternative)}`);
  lines.push(...(result.matches ?? []).map(lookupLine));
  if (result.refused_anchors?.length)
    lines.push(`Could not place: ${JSON.stringify(result.refused_anchors)}`);
  return lines;
}

/** Readable facts from the tool results: shortlist rows, counts, exclusions, relaxations and the stored profile. The page also offers the raw JSON. */
function digestToolResults(results: readonly unknown[]): string[] {
  return results.flatMap((result) =>
    result !== null && typeof result === "object" ? digestOne(result as ToolResultFacts) : [],
  );
}

interface PageItem {
  id: number;
  userMessage: string;
  facts: string[];
  raw: string;
  reply: string;
}

function loadRated(): Map<string, LabelledReply> {
  const rated = new Map<string, LabelledReply>();
  if (!existsSync(HUMAN_FILE)) return rated;
  for (const row of parseLabels(readFileSync(HUMAN_FILE, "utf8"))) rated.set(itemKey(row), row);
  return rated;
}

function save(rated: Map<string, LabelledReply>): void {
  const lines = [...rated.values()].map((r) =>
    JSON.stringify({
      userMessage: r.userMessage,
      toolResults: r.toolResults,
      reply: r.reply,
      labels: r.labels,
    }),
  );
  writeFileSync(`${HUMAN_FILE}.tmp`, `${lines.join("\n")}\n`);
  renameSync(`${HUMAN_FILE}.tmp`, HUMAN_FILE);
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString();
      if (body.length > MAX_BODY_CHARS) {
        req.destroy();
        reject(new Error("body too large"));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });

function main(argv: readonly string[]): void {
  const port = Number(parseFlagValue(argv, "--port") ?? DEFAULT_PORT);
  const html = readFileSync(`${dir}rate.html`, "utf8");
  const items = pickItems(
    readLabels("judge-labels.challenge.jsonl"),
    readLabels("judge-labels.reference-perturbed.jsonl"),
    readLabels("judge-labels.reference.jsonl"),
  );
  const rated = loadRated();
  const pageItems = items.map<PageItem>((r, id) => ({
    id,
    userMessage: r.userMessage,
    facts: digestToolResults(compactToolResults(r.toolResults) as unknown[]),
    raw: JSON.stringify(compactToolResults(r.toolResults), null, 1),
    reply: r.reply,
  }));
  const server = createServer((req, res) => {
    // Bound to 127.0.0.1, and a request must name a local host (blocks DNS rebinding) and, for POST, a local origin.
    const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "");
    const originOk =
      req.headers.origin === undefined ||
      /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin);
    if (!hostOk || !originOk) return void res.writeHead(403).end("local only");
    if (req.method === "GET" && req.url === "/")
      return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    if (req.method === "GET" && req.url === "/api/items") {
      const body = pageItems.map((p) => ({ ...p, rated: rated.has(itemKey(p)) }));
      return void res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ items: body, done: rated.size }));
    }
    if (req.method === "POST" && req.url === "/api/rating") {
      readBody(req)
        .then((text) => {
          const { id, labels } = JSON.parse(text) as { id: number; labels: unknown };
          const item = items[id];
          const parsed = parseLabels(JSON.stringify({ userMessage: "x", reply: "x", labels }));
          if (item === undefined || parsed[0] === undefined) throw new Error("bad rating");
          rated.set(itemKey(item), { ...item, labels: parsed[0].labels });
          save(rated);
          res.writeHead(200).end("ok");
        })
        .catch((err: unknown) =>
          res.writeHead(400).end(err instanceof Error ? err.message : "bad request"),
        );
      return;
    }
    res.writeHead(404).end("not found");
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(
      `Rate ${items.length} replies at http://127.0.0.1:${port}  (${rated.size} already rated; Ctrl-C to stop, progress is saved)`,
    );
    console.log(
      `Ratings go to ${HUMAN_FILE}\nThen: pnpm eval:personas --calibrate scripts/src/eval/personas/judge-labels.human.jsonl`,
    );
  });
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
