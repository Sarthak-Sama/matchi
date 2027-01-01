// pnpm eval:golden             ask a running local Matchi each brief, then judge the homes on a page
// pnpm eval:golden --only 1,4  ask only these briefs; --again asks even where an answer is saved
// --look 90  seconds to let the live sites answer, as an open page would (needs the worker); 0 for none
// --max-yen 20  --api http://localhost:4000  --briefs <folder>  --out <folder>  --port 4175
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { FACTS, FEE_KEYS } from "@tokyo/shared";
import type {
  AgentStateView,
  AgentStreamEvent,
  FactKey,
  FeeKey,
  HomeCard,
  HomeDetail,
  HomeRanked,
  LookView,
} from "@tokyo/shared";

import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { evalPath, gitSha, repoPath } from "../repo.js";

const DEFAULT_API = "http://localhost:4000";
const DEFAULT_PORT = 4175;
const DEFAULT_MAX_YEN = 20;
// The API tells no caller what a turn cost, so each message counts as this much. The plan puts a
// turn at about ¥1.
const YEN_PER_MESSAGE = 1.5;
const LOOK_SECONDS = 90;
const ASK_EVERY_MS = 4_000;
const MAX_REACTIONS = 2;
const KEEP_MS = 24 * 60 * 60_000;
const GATE = { top: 7, listed: 9, of: 10 };
const MAX_BODY_CHARS = 10_000;

const REASONS = [
  "too expensive",
  "too far",
  "too small",
  "wrong style",
  "wrong facts",
  "already gone",
  "other",
] as const;
type Reason = (typeof REASONS)[number];
const MISSES = ["not enough homes", "wrong order", "wrong facts"] as const;
type Miss = (typeof MISSES)[number];

interface Brief {
  id: number;
  kind: string;
  invented: boolean;
  // The only part that ever reaches Matchi.
  request: string;
  judgeOnly: string;
}

interface HomeFacts {
  card: HomeCard;
  ranked: HomeRanked;
  fees: HomeDetail["fees"];
  rooms: HomeDetail["rooms"];
  planUrl: string | null;
}
interface Home {
  houseId: string;
  roomId: string;
  source: string;
  // When the facts and photo must be dropped. Null for a source whose homes may be kept.
  dropAt: string | null;
  facts: HomeFacts | null;
}
interface Placed {
  key: string;
  rank: number;
}
interface Round {
  // Null for the first answer, to the brief itself.
  reaction: string | null;
  at: string;
  commit: string;
  model: string;
  // Null once it quoted a home that may no longer be kept.
  reply: string | null;
  compared: number;
  fit: number;
  trips: { id: string; label: string }[];
  picks: Placed[];
  listed: Placed[];
}
interface Judgement {
  houseId: string;
  roomId: string;
  source: string;
  rank: number;
  verdict: "yes" | "no";
  reason: Reason | null;
  note: string;
  at: string;
}
interface Result {
  brief: number;
  request: string;
  sessionId: string;
  rounds: Round[];
  homes: Record<string, Home>;
  verdicts: Record<string, Judgement>;
  miss: Miss | null;
}

// ---- Briefs

function parseBrief(id: number, text: string): Brief {
  const tidy = text.replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---\n/.exec(tidy);
  const field = (name: string): string =>
    new RegExp(`^${name}:(.*)$`, "m").exec(front?.[1] ?? "")?.[1]?.trim() ?? "";
  const body = tidy.slice(front?.[0].length ?? 0);
  // Everything from the first heading on is for the judge.
  const heading = body.search(/^#{1,6}\s/m);
  const request = (heading < 0 ? body : body.slice(0, heading)).trim();
  if (request === "")
    throw new Error(`Brief ${String(id)} has no request before its first heading.`);
  const judged = heading < 0 ? "" : body.slice(heading).trim();
  const notes = ["confirmed", "unconfirmed"].flatMap((name) =>
    field(name) === "" ? [] : [`${name}: ${field(name)}`],
  );
  return {
    id,
    kind: field("kind"),
    invented: field("source").startsWith("invented"),
    request,
    judgeOnly: [judged, ...notes].filter((part) => part !== "").join("\n\n"),
  };
}

function readBriefs(folder: string): Brief[] {
  if (!existsSync(folder)) throw new Error(`There is no briefs folder at ${folder}. Use --briefs.`);
  return readdirSync(folder)
    .filter((name) => /^\d+\.md$/.test(name))
    .map((name) => parseBrief(Number(name.slice(0, -3)), readFileSync(join(folder, name), "utf8")))
    .sort((a, b) => a.id - b.id);
}

// ---- What may be kept

// Names of the sources whose homes may be kept. Any other home, and any the person handed over, is
// dropped after a day.
async function keptSources(): Promise<ReadonlySet<string>> {
  // Scripts must not depend on the worker; a static import would leave this package's rootDir.
  const { SOURCES } = (await import(/* @vite-ignore */ repoPath("worker/src/sources.ts"))) as {
    SOURCES: readonly { name: string; keepHours: number | null }[];
  };
  return new Set(SOURCES.filter((s) => s.keepHours === null).map((s) => s.name));
}

function dropAtOf(card: HomeCard, kept: ReadonlySet<string>, now: number): string | null {
  if (kept.has(card.sourceName) && card.confirmed.kind !== "member") return null;
  // An advert's date says when it was written, not when Matchi read it.
  const { how, at } = card.confirmed;
  const read = how !== "agent_advert" && at !== null ? Math.min(now, Date.parse(at)) : now;
  return new Date(read + KEEP_MS).toISOString();
}

// True when something was dropped, so the file must be written again.
function dropExpired(result: Result, now: number): boolean {
  let dropped = false;
  for (const home of Object.values(result.homes)) {
    if (!home.facts || home.dropAt === null || Date.parse(home.dropAt) > now) continue;
    home.facts = null;
    dropped = true;
  }
  if (!dropped) return false;
  // A reply may speak of any home shown up to then.
  const shown: Placed[] = [];
  for (const round of result.rounds) {
    shown.push(...round.picks, ...round.listed);
    if (shown.some(({ key }) => !result.homes[key]?.facts)) round.reply = null;
  }
  return true;
}

// ---- The score

type Hit = "yes" | "no" | "unjudged";
type Verdicts = Readonly<Record<string, Judgement>>;

function hitIn(homes: readonly Placed[], verdicts: Verdicts): Hit {
  if (homes.some(({ key }) => verdicts[key]?.verdict === "yes")) return "yes";
  return homes.every(({ key }) => verdicts[key]) ? "no" : "unjudged";
}

// The place in the first answer's list of the first home they would ask about.
function firstYes(listed: readonly Placed[], verdicts: Verdicts): string {
  for (const [i, { key }] of listed.entries()) {
    const judged = verdicts[key];
    if (!judged) return "not yet judged";
    if (judged.verdict === "yes") return `number ${String(i + 1)}`;
  }
  return `none in the first ${String(listed.length)}`;
}

interface Score {
  brief: number;
  before: Hit | "not run";
  within: Hit | "not run";
  listed: Hit | "not run";
  firstYes: string;
  reactions: number;
  miss: Miss | null;
}

function scoreOf(brief: number, result: Result | undefined): Score {
  const first = result?.rounds[0];
  if (!result || !first) {
    const none = "not run";
    return {
      brief,
      before: none,
      within: none,
      listed: none,
      firstYes: none,
      reactions: 0,
      miss: null,
    };
  }
  const { verdicts, rounds } = result;
  return {
    brief,
    before: hitIn(first.picks, verdicts),
    within: hitIn(
      rounds.flatMap((round) => round.picks),
      verdicts,
    ),
    listed: hitIn(first.listed, verdicts),
    firstYes: firstYes(first.listed, verdicts),
    reactions: rounds.length - 1,
    miss: result.miss,
  };
}

function tallyOf(what: string, hits: readonly Score["within"][]) {
  const yes = hits.filter((hit) => hit === "yes").length;
  const open = hits.filter((hit) => hit === "unjudged" || hit === "not run").length;
  const waiting = open > 0 ? `, ${String(open)} not yet judged` : "";
  return { yes, open, text: `${what}: ${String(yes)} of ${String(hits.length)}${waiting}.` };
}

function gateLine(what: string, hits: readonly Score["within"][], needed: number): string {
  const { yes, open, text } = tallyOf(what, hits);
  return `${text} The gate needs ${String(needed)} of ${String(GATE.of)}: ${gateStatus(yes, open, needed)}.`;
}

function gateStatus(yes: number, open: number, needed: number): string {
  if (yes >= needed) return "met";
  return open > 0 ? "not yet judged" : "not met";
}

function summaryOf(briefs: readonly Brief[], results: ReadonlyMap<number, Result>) {
  const scores = briefs.map((brief) => scoreOf(brief.id, results.get(brief.id)));
  const isMissing = scores.some((score) =>
    [score.before, score.within, score.listed].some(
      (hit) => hit === "unjudged" || hit === "not run",
    ),
  );
  const invented = briefs.filter((brief) => brief.invented).map((brief) => brief.id);
  const lines = [
    tallyOf(
      "Top three before any reaction",
      scores.map((s) => s.before),
    ).text,
    gateLine(
      "Top three within two reactions",
      scores.map((s) => s.within),
      GATE.top,
    ),
    gateLine(
      "First twenty, on the first answer",
      scores.map((s) => s.listed),
      GATE.listed,
    ),
  ];
  if (invented.length > 0) {
    lines.push(
      `${String(invented.length)} of these ${String(briefs.length)} briefs (${invented.join(", ")}) are invented people, not real ones.`,
    );
  }
  return { status: isMissing ? "Not yet judged by a person" : "Judged", lines, scores };
}

// ---- Asking Matchi

interface Run {
  api: string;
  out: string;
  maxYen: number;
  lookSeconds: number;
  spentYen: number;
  commit: string;
  model: string;
  kept: ReadonlySet<string>;
  results: Map<number, Result>;
  briefs: Brief[];
}

async function call(api: string, path: string, body?: object): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(
      `${api}${path}`,
      body && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    ).catch(() => {
      throw new Error(`Matchi is not answering at ${api}. Start it, then run this again.`);
    });
    // A page of homes is many small requests, which can meet the API's limit for a minute.
    const seconds = Number(response.headers.get("retry-after"));
    if (response.status === 429 && seconds > 0 && seconds <= 60 && attempt < 3) {
      console.log(`  The API asks for a pause of ${String(seconds)} s.`);
      await sleep(seconds * 1000);
      continue;
    }
    if (response.ok) return response;
    throw new Error(`Matchi answered ${String(response.status)}: ${await response.text()}`);
  }
}

const json = async <T>(api: string, path: string, body?: object): Promise<T> =>
  (await (await call(api, path, body)).json()) as T;

interface Said {
  reply: string;
  state: AgentStateView;
}

function assertAffordable({ spentYen, maxYen }: Run): void {
  if (spentYen + YEN_PER_MESSAGE > maxYen) {
    throw new Error(
      `Stopped at the limit of ¥${String(maxYen)} for this run. Raise it with --max-yen.`,
    );
  }
}

async function say(run: Run, sessionId: string, message: string): Promise<Said> {
  assertAffordable(run);
  run.spentYen += YEN_PER_MESSAGE;
  const response = await call(run.api, "/v1/agent/turn", {
    sessionId,
    message,
    turnId: randomUUID(),
  });
  const events = (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as AgentStreamEvent);
  let reply = "";
  let state: AgentStateView | undefined;
  for (const event of events) {
    if (event.type === "error") throw new Error(`Matchi could not answer: ${event.message}`);
    if (event.type === "text") reply += event.delta;
    if (event.type === "state") state = event.state;
  }
  if (!state || (state.mode === "homes" && !state.homes)) {
    throw new Error("Matchi answered without the homes. See the API's log.");
  }
  return { reply, state };
}

interface ListPage {
  rows: HomeRanked[];
  cards: Record<string, HomeCard>;
}

const keyOf = ({ houseId, roomId }: { houseId: string; roomId: string }): string =>
  `${houseId}.${roomId}`;

// Reads the live sites for as long as the person would wait, then ranks again: "Update list".
async function afterLook(run: Run, base: string, before: AgentStateView): Promise<AgentStateView> {
  const until = Date.now() + run.lookSeconds * 1000;
  if (Date.now() >= until) return before;
  while (Date.now() < until) {
    const { state, pending } = await json<LookView>(run.api, `${base}/look`, {});
    if (state === "off" || (state === "done" && pending === 0)) break;
    await sleep(ASK_EVERY_MS);
  }
  const { view } = await json<{ view: AgentStateView }>(run.api, `${base}/rerank`, {});
  return view;
}

// One chat message, and the homes it left the person with.
async function roundOf(
  run: Run,
  sessionId: string,
  message: string,
): Promise<{ round: Omit<Round, "reaction">; homes: Record<string, Home> }> {
  const said = await say(run, sessionId, message);
  const { reply } = said;
  const base = `/v1/agent/session/${encodeURIComponent(sessionId)}/homes`;
  const state = said.state.homes ? await afterLook(run, base, said.state) : said.state;
  const view = state.homes;
  const picks = view?.recommendation.shortlist ?? [];
  const page = view ? await json<ListPage>(run.api, `${base}/list`) : { rows: [], cards: {} };
  const cards = { ...view?.cards, ...page.cards };
  const now = Date.now();
  const homes: Record<string, Home> = {};
  for (const ranked of [...picks, ...page.rows]) {
    const key = keyOf(ranked);
    const card = cards[ranked.houseId];
    if (homes[key] || !card) continue;
    const detail = await json<HomeDetail>(run.api, `${base}/${encodeURIComponent(ranked.houseId)}`);
    homes[key] = {
      houseId: ranked.houseId,
      roomId: ranked.roomId,
      source: card.sourceName,
      dropAt: dropAtOf(card, run.kept, now),
      facts: { card, ranked, fees: detail.fees, rooms: detail.rooms, planUrl: detail.planUrl },
    };
  }
  const placed = (rows: readonly HomeRanked[]): Placed[] =>
    rows.filter((row) => homes[keyOf(row)]).map((row) => ({ key: keyOf(row), rank: row.rank }));
  const round = {
    at: new Date(now).toISOString(),
    commit: run.commit,
    model: run.model,
    reply,
    compared: view?.coverage.homes ?? 0,
    fit: view?.recommendation.total ?? 0,
    trips: state.profile.anchors.map(({ id, label }) => ({ id, label })),
    picks: placed(picks),
    listed: placed(page.rows),
  };
  return { round, homes };
}

const resultFile = (out: string, id: number): string =>
  join(out, `${String(id).padStart(2, "0")}.json`);

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
  renameSync(`${file}.tmp`, file);
}

function save(run: Run, result: Result): void {
  writeJson(resultFile(run.out, result.brief), result);
  writeJson(join(run.out, "summary.json"), summaryOf(run.briefs, run.results));
}

function sweep(run: Run): void {
  for (const result of run.results.values()) {
    if (dropExpired(result, Date.now())) save(run, result);
  }
}

async function newSession(api: string): Promise<string> {
  const { sessionId } = await json<{ sessionId: string }>(api, "/v1/agent/session", {});
  // Free, and fails before any paid message where home search is off.
  const page = await json<ListPage>(
    api,
    `/v1/agent/session/${encodeURIComponent(sessionId)}/homes/list`,
  );
  if (Object.values(page.cards).some((card) => card.sample)) {
    console.log("These are invented sample homes (HOMES_SAMPLE=1): this run does not count.");
  }
  return sessionId;
}

async function ask(run: Run, brief: Brief): Promise<void> {
  // Before a session is made: the API also limits how many are made a day.
  assertAffordable(run);
  const sessionId = await newSession(run.api);
  const { round, homes } = await roundOf(run, sessionId, brief.request);
  const result: Result = {
    brief: brief.id,
    request: brief.request,
    sessionId,
    rounds: [{ reaction: null, ...round }],
    homes,
    // A home judged before stays judged.
    verdicts: run.results.get(brief.id)?.verdicts ?? {},
    miss: null,
  };
  run.results.set(brief.id, result);
  save(run, result);
  console.log(
    `Brief ${String(brief.id)}: ${String(round.picks.length)} picks, ${String(round.listed.length)} listed, ${String(round.compared)} homes compared.`,
  );
}

async function askAll(run: Run, only: readonly number[] | null, again: boolean): Promise<void> {
  for (const brief of run.briefs) {
    if (only && !only.includes(brief.id)) continue;
    const saved = run.results.get(brief.id);
    if (saved && !again) {
      const changed =
        saved.request === brief.request ? "" : " (the brief has changed: use --again)";
      console.log(`Brief ${String(brief.id)}: using the saved answer${changed}.`);
      continue;
    }
    try {
      await ask(run, brief);
    } catch (error) {
      console.log(`Brief ${String(brief.id)}: ${messageOf(error)}`);
    }
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : "Something failed";

// ---- What the page shows

const FEE_WORDS: Record<FeeKey, string> = {
  common: "Common fee a month",
  utilities: "Utilities a month",
  deposit: "Deposit",
  key_money: "Key money",
  agency: "Agency fee",
  guarantor: "Guarantor company",
  cleaning: "Cleaning",
  contract: "Contract fee",
  renewal: "Renewal fee",
};
const CONFIRMED_WORDS: Record<HomeCard["confirmed"]["how"], string> = {
  owner_page: "seen on the owner's own page",
  agent_advert: "advertised by an agent",
  you_opened: "opened by the person",
  told_by_you: "read off a screenshot and confirmed by the person",
  portal_only: "only a listing site says so",
  reported_gone: "reported gone",
  stale: "not checked lately",
};
const ROOM_WORDS: Record<HomeCard["roomType"], string> = {
  private: "private room",
  shared: "shared room",
  dorm: "dorm bed",
  unit: "whole unit",
};

type Row = [label: string, value: string];

const yen = (amount: number): string => `¥${amount.toLocaleString("en-US")}`;
const stated = (value: string | number | null, unit = ""): string =>
  value === null || value === "" ? "not stated" : `${String(value)}${unit}`;
const spoken = (word: string): string => word.replaceAll("_", " ");

const factValue = (value: boolean | number): string => {
  if (typeof value === "number") return String(value);
  return value ? "yes" : "no";
};
const metWords = (met: boolean | null): string => {
  if (met === null) return "not stated";
  return met ? "yes" : "no";
};

function feeValue(fee: HomeDetail["fees"][FeeKey]): string {
  if (fee.state === "known") return yen(fee.yen);
  return fee.state === "zero" ? "none" : "not stated";
}

function costRows({ ranked, fees }: HomeFacts): Row[] {
  const { stay } = ranked;
  const months = `${String(stay.months)} months${stay.monthsAssumed ? ", assumed" : ""}`;
  return [
    ["Rent and known monthly fees", yen(stay.monthlyYen)],
    ["Known cash to move in", yen(stay.cashKnownYen)],
    ["Known money that does not come back", yen(stay.sunkKnownYen)],
    [`A month over the stay (${months})`, yen(stay.perMonthOverStayYen)],
    ...(stay.sharedBy > 1 ? [["Divided between", `${String(stay.sharedBy)} people`] as Row] : []),
    ...stay.lines.map((line): Row => [
      `Counted: ${spoken(line.item)}, ${spoken(line.when)}${line.comesBack ? ", returned" : ""}`,
      `${yen(line.yen)}${line.estimated ? " (estimate)" : ""}`,
    ]),
    ...FEE_KEYS.map((key): Row => [FEE_WORDS[key], feeValue(fees[key])]),
  ];
}

function homeRows(facts: HomeFacts, trips: Round["trips"]): Row[] {
  const { card, ranked, rooms } = facts;
  const { confirmed } = card;
  const looks = card.looks.map((look) => look.word).join(", ");
  const commute = trips.map(({ id, label }): Row => {
    const minutes = ranked.minutesByAnchor[id];
    return [`Minutes to ${label}`, stated(minutes == null ? null : Math.round(minutes))];
  });
  return [
    ["Kind", `${spoken(card.homeType)}, ${ROOM_WORDS[card.roomType]}`],
    ["Layout", stated(card.layout)],
    ["Size", stated(card.sizeSqm, " m²")],
    ["Floor", stated(card.floor)],
    ["Built", stated(card.yearBuilt)],
    ["Area", stated(card.areaName)],
    ["Station", stated(card.stationName)],
    ["Walk to the station", stated(card.walkMinutes, " min")],
    ["Map point", card.precision ? `placed by ${card.precision}` : "not placed"],
    ...commute,
    ["Operator", stated(card.operator)],
    ["Status", spoken(card.status)],
    ["Can move in from", stated(ranked.opensOn)],
    [
      "Confirmed",
      `${CONFIRMED_WORDS[confirmed.how]} (${confirmed.by}), ${stated(confirmed.at?.slice(0, 10) ?? null)}`,
    ],
    ["Photos of the inside", card.hasInsidePhoto ? "some" : "none seen"],
    ["The photos look", looks || "not read"],
    ...ranked.wishes.map(({ fact, met }): Row => [
      `Asked for: ${FACTS[fact].label}`,
      metWords(met),
    ]),
    ...Object.entries(card.facts).map(([fact, value]): Row => [
      FACTS[fact as FactKey].label,
      factValue(value),
    ]),
    ["Ask them about", ranked.asks.map(spoken).join(", ") || "nothing"],
    ["Cannot be a pick because", ranked.gate ? spoken(ranked.gate) : "nothing"],
    ["Strongest point", ranked.strongest ? spoken(ranked.strongest.term) : "none"],
    ["Compromise", ranked.compromise ? spoken(ranked.compromise.term) : "none"],
    ...ranked.alsoAt.map((other): Row => ["Also advertised by", other.by]),
    [
      "Free rooms here",
      rooms
        .map((room) => `${room.label ?? "room"} ${room.rentYen === null ? "?" : yen(room.rentYen)}`)
        .join("; ") || "none listed",
    ],
  ];
}

const webAddress = (url: string | null | undefined): string | null =>
  url && /^https?:\/\//i.test(url) ? url : null;

function homeView({ source, facts }: Home, trips: Round["trips"]) {
  if (!facts) return { source, removed: true as const };
  const { card, ranked } = facts;
  return {
    source,
    removed: false as const,
    name: card.name,
    nameJa: card.nameJa,
    link: webAddress(card.sourceUrl),
    planLink: webAddress(facts.planUrl),
    photo: card.photo && { url: card.photo.url, credit: card.photo.credit },
    costs: costRows(facts),
    notStated: ranked.unknown.map((fee) => FEE_WORDS[fee]),
    rows: homeRows(facts, trips),
  };
}

function briefView(run: Run, brief: Brief) {
  const result = run.results.get(brief.id);
  const all = result?.rounds.flatMap((round) => round.trips) ?? [];
  const trips = [...new Map(all.map((trip) => [trip.id, trip])).values()];
  return {
    ...brief,
    rounds: result?.rounds ?? [],
    homes: Object.fromEntries(
      Object.entries(result?.homes ?? {}).map(([key, home]) => [key, homeView(home, trips)]),
    ),
    verdicts: result?.verdicts ?? {},
    miss: result?.miss ?? null,
    reactionsLeft: result ? MAX_REACTIONS + 1 - result.rounds.length : 0,
  };
}

const stateOf = (run: Run) => ({
  reasons: REASONS,
  misses: MISSES,
  money: { spentYen: run.spentYen, maxYen: run.maxYen },
  summary: summaryOf(run.briefs, run.results),
  briefs: run.briefs.map((brief) => briefView(run, brief)),
});

// ---- The page

const isLocal = (host: string | undefined): boolean =>
  /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? "");

// Blocks other sites open in the same browser from reading briefs or spending money.
function isLocalRequest({ headers }: IncomingMessage): boolean {
  return (
    isLocal(headers.host) &&
    (headers.origin === undefined || isLocal(headers.origin.replace(/^http:\/\//, "")))
  );
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > MAX_BODY_CHARS) throw new Error("Too much was sent");
  }
  return JSON.parse(body) as Record<string, unknown>;
}

function resultOf(run: Run, brief: unknown): Result {
  const result = typeof brief === "number" ? run.results.get(brief) : undefined;
  if (!result) throw new Error("That brief has no saved answer. Reload the page.");
  return result;
}

function saveVerdict(run: Run, body: Record<string, unknown>): void {
  const result = resultOf(run, body["brief"]);
  const { key, verdict, note } = body;
  const home = typeof key === "string" ? result.homes[key] : undefined;
  const reason = REASONS.find((known) => known === body["reason"]) ?? null;
  if (typeof key !== "string" || !home || (verdict !== "yes" && verdict !== "no")) {
    throw new Error("That answer could not be read. Reload the page.");
  }
  if (verdict === "no" && !reason) throw new Error("A no needs a reason.");
  const placed = result.rounds
    .flatMap((round) => [...round.listed, ...round.picks])
    .find((entry) => entry.key === key)!;
  result.verdicts[key] = {
    houseId: home.houseId,
    roomId: home.roomId,
    source: home.source,
    rank: placed.rank,
    verdict,
    reason: verdict === "no" ? reason : null,
    note: typeof note === "string" ? note.trim() : "",
    at: new Date().toISOString(),
  };
  save(run, result);
}

function saveMiss(run: Run, body: Record<string, unknown>): void {
  const result = resultOf(run, body["brief"]);
  result.miss = MISSES.find((known) => known === body["miss"]) ?? null;
  save(run, result);
}

const reacting = new Set<number>();

async function react(run: Run, body: Record<string, unknown>): Promise<void> {
  const { brief, message } = body;
  const result = resultOf(run, brief);
  const text = typeof message === "string" ? message.trim() : "";
  if (text === "") throw new Error("Write the reaction first.");
  if (result.rounds.length > MAX_REACTIONS) throw new Error("Both reactions are used.");
  if (reacting.has(result.brief)) throw new Error("A reaction is already on its way.");
  reacting.add(result.brief);
  try {
    const { round, homes } = await roundOf(run, result.sessionId, text);
    result.rounds.push({ reaction: text, ...round });
    Object.assign(result.homes, homes);
    save(run, result);
  } finally {
    reacting.delete(result.brief);
  }
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; img-src https: http://127.0.0.1:* http://localhost:*; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
};

async function answer(run: Run, request: IncomingMessage, response: ServerResponse) {
  if (!isLocalRequest(request)) return void response.writeHead(403).end("This computer only");
  const route = `${request.method} ${request.url}`;
  if (route === "GET /") {
    const html = readFileSync(evalPath("homes/golden.html"), "utf8");
    return void response.writeHead(200, PAGE_HEADERS).end(html);
  }
  sweep(run);
  if (route === "POST /api/verdict") saveVerdict(run, await readBody(request));
  else if (route === "POST /api/miss") saveMiss(run, await readBody(request));
  else if (route === "POST /api/react") await react(run, await readBody(request));
  else if (route !== "GET /api/state") return void response.writeHead(404).end("Not found");
  response
    .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
    .end(JSON.stringify(stateOf(run)));
}

async function serve(run: Run, port: number): Promise<void> {
  const server = createServer((request, response) => {
    answer(run, request, response).catch((error: unknown) =>
      response.writeHead(400).end(messageOf(error)),
    );
  });
  server.listen(port, "127.0.0.1", () =>
    console.log(
      `Open http://127.0.0.1:${String(port)} in your browser. Every verdict is saved at once. Press Ctrl-C here to stop.`,
    ),
  );
  await new Promise((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
    server.once("error", (error) => {
      console.error(error.message);
      resolve(null);
    });
  });
  server.close();
  server.closeAllConnections();
}

// Private files live in the main checkout, which a worktree does not share.
function mainCheckout(): string {
  const gitDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: repoPath("."),
    encoding: "utf8",
  });
  return dirname(gitDir.trim());
}

function onlyOf(text: string | undefined): number[] | null {
  if (text === undefined) return null;
  const ids = text.split(",").map(Number);
  if (!ids.every(Number.isInteger)) throw new Error("--only takes numbers, such as 1,4");
  return ids;
}

function readResults(out: string, briefs: readonly Brief[]): Map<number, Result> {
  return new Map(
    briefs.flatMap(({ id }) => {
      const file = resultFile(out, id);
      return existsSync(file) ? [[id, JSON.parse(readFileSync(file, "utf8")) as Result]] : [];
    }),
  );
}

async function main(argv: readonly string[]): Promise<void> {
  const flag = (name: string): string | undefined => parseFlagValue(argv, name);
  const api = (flag("--api") ?? DEFAULT_API).replace(/\/$/, "");
  // The briefs are private: they are only ever sent to a Matchi on this computer.
  if (!isLocal(new URL(api).host)) throw new Error("--api must be on this computer.");
  const maxYen = Number(flag("--max-yen") ?? DEFAULT_MAX_YEN);
  if (!(maxYen >= 0)) throw new Error("--max-yen takes a number of yen");
  const lookSeconds = Number(flag("--look") ?? LOOK_SECONDS);
  if (!(lookSeconds >= 0)) throw new Error("--look takes a number of seconds");
  const briefs = readBriefs(flag("--briefs") ?? join(mainCheckout(), "data/private/briefs"));
  const out = flag("--out") ?? join(mainCheckout(), "data/private/golden");
  const run: Run = {
    api,
    out,
    maxYen,
    lookSeconds,
    spentYen: 0,
    commit: gitSha(),
    model: process.env["AGENT_MODEL"] ?? "not stated",
    kept: await keptSources(),
    results: readResults(out, briefs),
    briefs,
  };
  sweep(run);
  await askAll(run, onlyOf(flag("--only")), argv.includes("--again"));
  console.log(
    `Counted ¥${String(run.spentYen)} of ¥${String(run.maxYen)}, at ¥${String(YEN_PER_MESSAGE)} a message.`,
  );
  const summary = summaryOf(run.briefs, run.results);
  console.log([summary.status, ...summary.lines].join("\n"));
  await serve(run, Number(flag("--port") ?? DEFAULT_PORT));
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)), "message-only");
