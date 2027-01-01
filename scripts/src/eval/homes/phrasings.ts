// What the real chat model makes of the twelve requests, each said three ways.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { HOME_FEATURE_KEYS, buildGraphs, createEngine } from "@tokyo/shared";
import type { AgentStateView, AgentStreamEvent, Profile, RailEdgeRow } from "@tokyo/shared";
import type { Pool } from "pg";

import { importApiModule, loadLocalFeatureStore } from "../api-modules.js";
import { evalPath } from "../repo.js";
import { findStation, nameKey, withStations } from "./requests.js";
import type { RequestCase, StationName } from "./requests.js";

const LANGUAGES = ["en", "ja", "voice"] as const;
type Language = (typeof LANGUAGES)[number];

interface TurnRecord {
  outcome: string;
  ms: number;
  modelCalls: { ms: number; promptTokens: number | null; completionTokens: number | null }[];
  toolCalls: { name: string; ok: boolean; ms: number }[];
  firstGrounding: { pass: boolean; unmatched: string[] } | null;
  finalGrounding: { pass: boolean; unmatched: string[] } | null;
  fallbackUsed: boolean;
}

export interface Answer {
  reply: string;
  state: AgentStateView;
  record: TurnRecord;
  calls: { name: string; input: unknown }[];
  // What the tools said, for reading a reply against.
  results: unknown[];
}

export interface Chat {
  // One message in a conversation; without one, in a new conversation.
  say: (message: string, session?: unknown) => Promise<Answer & { session: unknown }>;
  spentYen: () => number;
}

type Loose = (...args: never[]) => unknown;

interface ModelSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
}

interface Price {
  input: number;
  cached: number;
  output: number;
}

const LONG_CALL: Usage = { prompt_tokens: 30_000, completion_tokens: 1_500 };

// The last usage the stream states, with tokens the provider had cached at their own price.
function costYen(stream: string, price: Price): number {
  const usage = stream
    .split("\n")
    .filter((line) => line.startsWith("data: {") && line.includes('"prompt_tokens"'))
    .map((line) => (JSON.parse(line.slice(6)) as { usage?: Usage | null }).usage)
    .filter((stated) => stated)
    .at(-1);
  const { prompt_tokens, completion_tokens, prompt_tokens_details } = usage ?? LONG_CALL;
  const cached = prompt_tokens_details?.cached_tokens ?? 0;
  const yen =
    (prompt_tokens - cached) * price.input +
    cached * price.cached +
    completion_tokens * price.output;
  return yen / 1_000_000;
}

interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
}

function modelSettings(): ModelSettings {
  const {
    AGENT_MODEL_BASE_URL: baseUrl,
    AGENT_MODEL: model,
    AGENT_MODEL_API_KEY: apiKey,
  } = process.env;
  if (!baseUrl || !model || !apiKey) throw new Error("--phrasings needs the AGENT_MODEL settings.");
  return { baseUrl, model, apiKey };
}

// Yen per million tokens, from the provider's own list.
async function modelPrice({ baseUrl, model, apiKey }: ModelSettings): Promise<Price> {
  const response = await fetch(`${baseUrl}/models`, {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  const { data } = (await response.json()) as { data?: Record<string, unknown>[] };
  const listed = data?.find(({ id }) => id === model);
  const input = Number(listed?.["input_per_1m"]);
  const output = Number(listed?.["output_per_1m"]);
  if (listed?.["currency"] !== "jpy" || !(input > 0) || !(output > 0))
    throw new Error("The provider lists no price in yen for this model.");
  return { input, cached: Number(listed["cached_input_per_1m"] ?? input), output };
}

// The chat as the server runs it, against the stored or sample homes. It stops at the money limit.
export async function openChat(pool: Pool, sample: boolean, maxYen: number): Promise<Chat> {
  const load = <T>(file: string): Promise<T> => importApiModule<T>(file);
  const [loop, tools, sessions, homesView, client, anchors, loader, routes] = await Promise.all([
    load<{ runTurn: (input: object) => Promise<TurnRecord> }>("agent/loop.ts"),
    load<{ createAgentTools: (options: object) => unknown }>("agent/tools.ts"),
    load<{ newSession: Loose; randomSeed: () => number }>("agent/session.ts"),
    load<{ createHomesService: (deps: object) => unknown }>("homes/view.ts"),
    load<{ createOpenAiCompatibleModel: (options: object) => unknown }>("agent/model-client.ts"),
    load<{ createComputeAnchorTimes: (deps: object) => unknown }>("agent/anchor-times.ts"),
    load<{ loadRailEdges: (pool: Pool) => Promise<RailEdgeRow[]> }>("domain/transit/loader.ts"),
    load<{ createComputeRouteFacts: (deps: object) => unknown }>("agent/route-facts.ts"),
  ]);
  const features = await loadLocalFeatureStore(pool);
  const graphs = buildGraphs(await loader.loadRailEdges(pool));
  const settings = modelSettings();
  const price = await modelPrice(settings);
  let spent = 0;
  const counting: Promise<void>[] = [];
  const counted = async (url: string, init: RequestInit): Promise<Response> => {
    if (spent >= maxYen) throw new Error(`Stopped at the limit of ¥${String(maxYen)}.`);
    const response = await fetch(url, init);
    if (!response.ok || !response.body) return response;
    const [forModel, forCount] = response.body.tee();
    const cost = new Response(forCount).text().then((text) => {
      spent += costYen(text, price);
    });
    // A call that is cut short costs what a long one does.
    counting.push(cost.catch(() => void (spent += costYen("", price))));
    return new Response(forModel, response);
  };
  const model = client.createOpenAiCompatibleModel({ ...settings, fetchImpl: counted });
  const homes = homesView.createHomesService({
    pool,
    graphs,
    config: { HOMES_SAMPLE: sample, CARD_PHOTOS: "off", TASTE_ENABLED: true },
    areas: () => Promise.resolve(features.areas),
  });
  const shared = {
    features,
    computeAnchorTimes: anchors.createComputeAnchorTimes({ pool, graphs }),
    computeRouteFacts: routes.createComputeRouteFacts({ pool, graphs }),
    pool,
    queryAreasEnabled: false,
    homes,
  };
  const newSession = sessions.newSession as (...args: unknown[]) => unknown;

  return {
    spentYen: () => spent,
    say: async (message, before) => {
      const session =
        before ?? newSession(createEngine, features, sessions.randomSeed(), crypto.randomUUID());
      let state: AgentStateView | undefined;
      let reply = "";
      const calls: Answer["calls"] = [];
      const results: unknown[] = [];
      const record = await loop.runTurn({
        traceId: "phrasings",
        message,
        model,
        tools: tools.createAgentTools({ queryAreasEnabled: false, homesEnabled: true }),
        toolContext: { ...shared, session },
        columnComments: {},
        emit: (event: AgentStreamEvent) => {
          if (event.type === "state") state = event.state;
          if (event.type === "tool_call") calls.push({ name: event.name, input: event.input });
          if (event.type === "tool_result" && event.ok) results.push(event.result);
          if (event.type === "text") reply += event.delta;
        },
        onError: (error: unknown) => {
          console.error(error instanceof Error ? error.message : error);
        },
      });
      await Promise.all(counting);
      if (!state) throw new Error(`No answer: ${record.outcome}`);
      return { reply, state, record, calls, results, session };
    },
  };
}

type Fields = Map<string, string>;

const SIZE_SLACK_SQM = 5;

// A profile as one line per thing the person said, so that two can be compared.
function fieldsOf(
  profile: Profile,
  areaWishes: readonly string[],
  stations: readonly StationName[],
): Fields {
  const fields: Fields = new Map();
  const add = (field: string, ...parts: unknown[]): void => {
    if (parts.some((part) => part !== undefined)) fields.set(field, parts.map(String).join(" "));
  };
  const limit = (field: string, value: Profile["budget"]): void => {
    if (value) add(field, value.value, value.firm ? "firm" : "soft");
  };
  const { home } = profile;
  limit("budget", profile.budget);
  const trips = new Map<string, string[]>();
  profile.anchors.forEach((anchor, i) => {
    const cap = anchor.cap ?? (i === 0 ? profile.commuteCap : undefined);
    const said = cap ? `${String(cap.value)} ${cap.firm ? "firm" : "soft"}` : "no limit";
    const id = anchor.stationId ?? anchor.label;
    trips.set(id, [...(trips.get(id) ?? []), said]);
  });
  for (const [id, caps] of trips) add(`trip to ${id}`, caps.sort().join(", "));
  add("layout", profile.layout);
  if (home?.types?.length) add("types", [...home.types].sort().join());
  if (home?.party && home.party.people > 1) {
    add("people", home.party.people);
    add("own doors", home.party.ownDoors);
    add("money is", home.party.moneyIs);
  }
  add("stay", home?.stayMonths);
  add("move in by", home?.moveInBy);
  limit("move-in money", home?.moveInBudget);
  limit("deposit", home?.maxDeposit);
  limit("key money", home?.maxKeyMoney);
  for (const area of home?.areas ?? []) add(`area ${area}`, "yes");
  for (const { name, maxWalk } of home?.places ?? [])
    add(`near ${nameKey(findStation(stations, name).nameEn)}`, maxWalk);
  const bedrooms = home?.party?.bedrooms;
  const wishes = [...(home?.wishes ?? [])];
  if (bedrooms && !wishes.some((wish) => wish.fact === "bedrooms"))
    wishes.push({ fact: "bedrooms", strength: "must", min: bedrooms });
  for (const { fact, strength, min, max } of wishes)
    add(`wish ${fact}`, strength, min ?? "", max ?? "");
  for (const wish of areaWishes) add(`area wish ${wish}`, "yes");
  for (const wish of home?.openWishes ?? []) add(`open wish "${wish}"`, "yes");
  return fields;
}

const isAboutHome = (feature: string): boolean =>
  (HOME_FEATURE_KEYS as readonly string[]).includes(feature);

const areaWishesIn = (state: AgentStateView): string[] => [
  ...new Set(
    state.evidence.flatMap((e) =>
      e.type === "direction" && e.sign === 1 && !isAboutHome(e.feature) ? [e.feature] : [],
    ),
  ),
];

function isSame(field: string, a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true;
  if (field !== "wish size_sqm" || a === undefined || b === undefined) return false;
  // The size a 1DK or 1LDK is taken to have is a stand-in, not something they said.
  const [x, y] = [a, b].map((text) => Number(text.split(" ")[1]));
  return Math.abs(x! - y!) <= SIZE_SLACK_SQM;
}

interface Score {
  right: number;
  all: number;
}
const percent = ({ right, all }: Score): string =>
  `${String(right)}/${String(all)} (${((100 * right) / Math.max(1, all)).toFixed(0)}%)`;

const AT_ONCE = 6;

async function inParallel<In, Out>(
  items: readonly In[],
  run: (item: In) => Promise<Out>,
): Promise<Out[]> {
  const results: Out[] = [];
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [i, item] of queue) results[i] = await run(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return results;
}

export async function checkPhrasings(input: {
  pool: Pool;
  requests: readonly RequestCase[];
  stations: readonly StationName[];
  sample: boolean;
  maxYen: number;
}): Promise<void> {
  const { pool, stations } = input;
  const chat = await openChat(pool, input.sample, input.maxYen);
  const turns = input.requests.flatMap((request) =>
    LANGUAGES.flatMap((language) => {
      const message = request.phrasings?.[language];
      return message === undefined ? [] : [{ request, language, message }];
    }),
  );
  const ask = async (turn: (typeof turns)[number]) => ({
    ...turn,
    ...(await chat.say(turn.message).catch((error: unknown) => ({ failed: String(error) }))),
  });
  // The first turn puts the shared instructions in the provider's cache, which the rest then read.
  const answers = [
    ...(await inParallel(turns.slice(0, 1), ask)),
    ...(await inParallel(turns.slice(1), ask)),
  ];

  const byLanguage = new Map<Language, Score>(LANGUAGES.map((l) => [l, { right: 0, all: 0 }]));
  const same: Score = { right: 0, all: 0 };
  for (const request of input.requests) {
    const wanted = fieldsOf(
      withStations(request.profile, stations),
      request.areaWishes ?? [],
      stations,
    );
    console.log(`\n${request.who}`);
    const heard: Fields[] = [];
    for (const answer of answers.filter((a) => a.request === request)) {
      const { language } = answer;
      if ("failed" in answer) {
        console.log(`  ${language.padEnd(5)} no answer, not scored: ${answer.failed}`);
        continue;
      }
      const got = fieldsOf(answer.state.profile, areaWishesIn(answer.state), stations);
      heard.push(got);
      const fields = [...new Set([...wanted.keys(), ...got.keys()])];
      const wrong = fields.filter((field) => !isSame(field, wanted.get(field), got.get(field)));
      const score = byLanguage.get(language)!;
      score.all += fields.length;
      score.right += fields.length - wrong.length;
      console.log(
        `  ${language.padEnd(5)} ${percent({ right: fields.length - wrong.length, all: fields.length })}`,
      );
      for (const field of wrong)
        console.log(
          `        ${field}: ${got.get(field) ?? "missing"}, expected ${wanted.get(field) ?? "nothing"}`,
        );
    }
    if (heard.length < LANGUAGES.length) continue;
    const fields = [...new Set(heard.flatMap((got) => [...got.keys()]))];
    same.all += fields.length;
    same.right += fields.filter((field) =>
      heard.every((got) => isSame(field, heard[0]!.get(field), got.get(field))),
    ).length;
  }

  const file = evalPath("out/phrasings.json");
  mkdirSync(dirname(file), { recursive: true });
  const kept = answers.map((answer) =>
    "failed" in answer
      ? { id: answer.request.id, language: answer.language, failed: answer.failed }
      : {
          id: answer.request.id,
          language: answer.language,
          message: answer.message,
          reply: answer.reply,
          profile: answer.state.profile,
          record: answer.record,
          calls: answer.calls,
          results: answer.results,
        },
  );
  writeFileSync(file, JSON.stringify(kept, null, 2));
  console.log("\nFields right");
  for (const [language, score] of byLanguage) console.log(`  ${language}: ${percent(score)}`);
  console.log(`Fields the same in all three phrasings: ${percent(same)}`);
  console.log(`Spent ¥${chat.spentYen().toFixed(2)}. Replies: ${file}`);
}
