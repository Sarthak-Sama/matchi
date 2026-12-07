import type { AgentStreamEvent, AreaFeatures, Engine, Evidence, LoggedEvidence, Profile, Recommendation } from "@tokyo/shared";
import { describe, expect, it, vi } from "vitest";

import { TOOL_FAILED_MESSAGE, TURN_ERROR_MESSAGES } from "./errors.js";
import { MAX_MODEL_CALLS_PER_TURN, MAX_TOOL_CALLS_PER_TURN, runTurn, sanitizeReply } from "./loop.js";
import { ModelHttpError, createScriptedModel, readChatStream } from "./model-client.js";
import type { ModelClient, ScriptedStep } from "./model-client.js";
import type { AgentSession } from "./session.js";
import { createAgentTools } from "./tools.js";
import type { AgentTools, ToolContext } from "./tools.js";
import type { RunTurnInput } from "./loop.js";

const AREAS = [{ locality_id: "L1" }, { locality_id: "L2" }] as AreaFeatures[];

const REC: Recommendation = {
  pareto: { cheapest: null, closest: null, balanced: null },
  shortlist: [
    {
      localityId: "L1", nameEn: "Ebisu", nameJa: "恵比寿", wardNameEn: "Shibuya", lat: 35.65, lon: 139.71, nearestStation: null, safety: null, rentYen: 82_340, rentRange: [75_000, 90_000], commuteRange: null,
      commuteMinutes: 23.4, commuteMinutesByAnchor: {}, monthlyTravelHours: 16.3, pBest: 0.4567, regretYen: 1_234, role: null,
      breakdown: { rent: -82_340, timeCost: -10_000, features: {} as never, budgetPenalty: 0, capPenalty: 0, total: -92_340 },
      vsMedian: { rent: 0, timeCost: 0, features: {} as never, budgetPenalty: 0, capPenalty: 0, total: 0 },
      confidence: { rent: "near_price_point", landValueNearestM: 100, access: "high", commuteBandMinutes: 4, lateReturnNotCovered: false, imputed: [] },
    },
  ],
  feasibleCount: 2, riskYen: 2_345, shouldStop: false, stopReason: null, nextQuestion: null,
  excluded: { nullRent: 0, nullLifestyle: 0, missingAccess: 0, disconnected: 0, overBudgetFirm: 0, overCommuteCapFirm: 0, uninhabited: 0 },
  ess: 3000,
  informationShare: 0.5,
  priorDriven: false,
};

function stubEngine() {
  const state: { profile: Profile; log: LoggedEvidence[] } = { profile: { anchors: [], enoughMultipliers: {} } as Profile, log: [] };
  const e = {
    setProfile: vi.fn((p: Profile) => {
      state.profile = p;
      return { profile: p, refusedAnchors: [], feasibleCount: 2, missing: [] };
    }),
    observe: vi.fn((ev: Evidence) => {
      const id = `ev${String(state.log.length + 1)}`;
      state.log.push({ ...ev, id });
      return { ok: true as const, id, predictive: 0.6, surprising: false };
    }),
    removeEvidence: vi.fn(),
    recommend: vi.fn(() => REC),
    whyNot: vi.fn(),
    relax: vi.fn(() => []),
    compare: vi.fn(),
    beliefSummary: vi.fn(() => ({ params: [], ess: 3000, lowConfidence: false, scale: 100_000 })),
    snapshot: vi.fn(() => ({ profile: state.profile, evidence: state.log, seed: 1, questionsAsked: 0 })),
    restore: vi.fn(),
  };
  const engine: Engine = e;
  void engine;
  return Object.defineProperty(e, "profile", { get: () => state.profile }) as typeof e & { readonly profile: Profile };
}

function setup(steps: ScriptedStep[], turns: AgentSession["turns"] = [], tools: AgentTools = createAgentTools(() => ["1LDK"])) {
  const engine = stubEngine();
  const session: AgentSession = { id: "s1", seed: 1, engine, anchorTimes: {}, turns, tokensUsed: 0 };
  const toolContext: ToolContext = {
    session,
    features: { areas: AREAS, areaIndex: new Map([["L1", 0], ["L2", 1]]) },
    computeAnchorTimes: vi.fn(async (anchors: readonly { id: string }[]) => ({
      times: Object.fromEntries(anchors.map((a) => [a.id, [10, 20]])),
      refused: [],
    })),
    pool: { query: vi.fn() },
    queryAreasEnabled: false,
  };
  const model = createScriptedModel(steps);
  const events: AgentStreamEvent[] = [];
  const run = (message: string, extra: Partial<RunTurnInput> = {}) =>
    runTurn({
      traceId: "trace-1",
      message,
      model,
      tools,
      toolContext,
      columnComments: { rent_per_sqm_yen: "Modelled rent per square metre, yen" },
      emit: (e) => events.push(e),
      ...extra,
    });
  return { engine, session, model, events, run };
}

const PROFILE_CALL = {
  name: "set_profile",
  input: { anchors: [{ label: "office", stationId: "S1", tripsPerWeek: 5 }], budget: { value: 100_000, firm: true } },
};
const OBSERVE_CALL = {
  name: "observe",
  input: { items: [{ type: "direction", feature: "green_space", sign: 1, quote: "I like parks" }] },
};
const FALLBACK = "Ebisu is the strongest match so far, with a 46% chance it's your best fit. The cards show the details.";
const GROUNDED = "Ebisu leads: modelled rent ¥82,000, about 23 minutes to the office, a 46% chance of being best.";

describe("runTurn", () => {
  it("emits tool calls, a harness recommend, grounded text, grounding, state and done in order", async () => {
    const t = setup([{ toolCalls: [PROFILE_CALL, OBSERVE_CALL] }, { text: GROUNDED }]);
    await t.run("I work in Shibuya, budget 100k, I like parks");
    expect(t.events.map((e) => (e.type === "tool_call" || e.type === "tool_result" ? `${e.type}:${e.name}` : e.type))).toEqual([
      "tool_call:set_profile",
      "tool_result:set_profile",
      "tool_call:observe",
      "tool_result:observe",
      "tool_call:recommend",
      "tool_result:recommend",
      "state",
      "text",
      "grounding",
      "done",
    ]);
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: GROUNDED });
    expect(t.events.find((e) => e.type === "grounding")).toEqual({ type: "grounding", pass: true, failures: [] });
    const state = t.events.find((e) => e.type === "state");
    expect(state?.type === "state" && state.state.recommendation?.shortlist[0]?.localityId).toBe("L1");
    expect(state?.type === "state" && state.state.evidence).toHaveLength(1);
    // The second model call saw the harness recommend result.
    const second = t.model.requests[1]!.messages;
    expect(second.some((m) => m.role === "tool" && m.tool_call_id.startsWith("harness_recommend") && m.content.includes("82000"))).toBe(true);
    expect(t.session.turns).toEqual([
      { role: "user", content: "I work in Shibuya, budget 100k, I like parks" },
      { role: "assistant", content: GROUNDED },
    ]);
    // Static rules first, the state as a data message, the person's message last; no column reference while query_areas is off.
    const sent = t.model.requests[0]!.messages;
    expect(sent[0]).toMatchObject({ role: "system", content: expect.stringMatching(/untrusted_text/) });
    expect(sent.some((m) => m.role === "system" && /rent_per_sqm_yen/.test(m.content ?? ""))).toBe(false);
    expect(sent.at(-1)).toEqual({ role: "user", content: "I work in Shibuya, budget 100k, I like parks" });
  });

  it("does not add a recommend when the model already called it after the change", async () => {
    const t = setup([{ toolCalls: [OBSERVE_CALL, { name: "recommend", input: {} }] }, { text: GROUNDED }]);
    await t.run("parks");
    expect(t.events.filter((e) => e.type === "tool_call").map((e) => e.type === "tool_call" && e.name)).toEqual(["observe", "recommend"]);
  });

  it("on a grounding failure sends one correction and takes the retry", async () => {
    const t = setup([
      { toolCalls: [{ name: "recommend", input: {} }] },
      { text: "Ebisu rent is ¥95,000 a month." },
      { text: GROUNDED },
    ]);
    await t.run("what do you suggest?");
    const types = t.events.map((e) => e.type);
    expect(types.slice(-4)).toEqual(["state", "text", "grounding", "done"]);
    // Only the final check reaches the page; the first pass lives in the turn record.
    expect(t.events.filter((e) => e.type === "grounding")).toEqual([{ type: "grounding", pass: true, failures: [] }]);
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: GROUNDED });
    expect(t.model.requests).toHaveLength(3);
    const retry = t.model.requests[2]!;
    expect(retry.tools).toBeUndefined();
    const lastMsg = retry.messages.at(-1)!;
    expect(lastMsg.role === "user" && lastMsg.content).toMatch(/¥95,000/);
    expect(lastMsg.role === "user" && lastMsg.content).toMatch(/No tools are available/);
  });

  it("drops only the failing clause or sentence after the retry", async () => {
    const t = setup([
      { toolCalls: [{ name: "recommend", input: {} }] },
      { text: "Rent is ¥95,000." },
      { text: "Ebisu has a 46% chance of being best, and rent is ¥91,000. Rent elsewhere is ¥70,000." },
    ]);
    await t.run("hi");
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: "Ebisu has a 46% chance of being best." });
    expect(t.events.filter((e) => e.type === "grounding").at(-1)).toMatchObject({ pass: false, failures: [{ figure: "¥91,000" }, { figure: "¥70,000" }] });
  });

  it("never stores an empty reply: when every clause is dropped the fallback is checked and used", async () => {
    const t = setup([
      { toolCalls: [{ name: "recommend", input: {} }] },
      { text: "Rent is ¥95,000." },
      { text: "Rent is ¥91,000." },
    ]);
    await t.run("hi");
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
    expect(t.events.filter((e) => e.type === "grounding").at(-1)).toEqual({ type: "grounding", pass: true, failures: [] });
    expect(t.session.turns.at(-1)).toEqual({ role: "assistant", content: FALLBACK });
  });

  it("runs read-only tools concurrently, mutating ones in order, and keeps result order", async () => {
    const log: string[] = [];
    const slow = (name: string) => async (): Promise<{ ok: true; result: unknown }> => {
      log.push(`start:${name}`);
      await new Promise((r) => setTimeout(r, 15));
      log.push(`end:${name}`);
      return { ok: true, result: {} };
    };
    const fake: AgentTools = {
      specs: [],
      run: (name, raw) => slow(`${name}:${String((JSON.parse(raw as string) as { q?: string }).q ?? "")}`)(),
    };
    const t = setup(
      [
        {
          toolCalls: [
            { id: "a", name: "lookup", input: { q: "1" } },
            { id: "b", name: "lookup", input: { q: "2" } },
            { id: "c", name: "set_profile", input: { q: "3" } },
            { id: "d", name: "lookup", input: { q: "4" } },
          ],
        },
        { text: "Done." },
      ],
      [],
      fake,
    );
    await t.run("go");
    // Both lookups start before either ends.
    expect(log.slice(0, 2)).toEqual(["start:lookup:1", "start:lookup:2"]);
    expect(log.slice(4, 6)).toEqual(["start:set_profile:3", "end:set_profile:3"]);
    expect(log.indexOf("start:lookup:4")).toBeGreaterThan(log.indexOf("end:set_profile:3"));
    const toolIds = t.model.requests[1]!.messages.filter((m) => m.role === "tool").map((m) => m.role === "tool" && m.tool_call_id);
    expect(toolIds).toEqual(["a", "b", "c", "d", expect.stringMatching(/^harness_recommend/)]);
  });

  it("calls onMutated after each round that changed the engine, not after read-only rounds", async () => {
    const onMutated = vi.fn(async () => undefined);
    const t = setup([
      { toolCalls: [{ name: "relax", input: {} }] },
      { toolCalls: [PROFILE_CALL] },
      { toolCalls: [OBSERVE_CALL] },
      { text: GROUNDED },
    ]);
    await t.run("go", { onMutated });
    expect(onMutated).toHaveBeenCalledTimes(2);
  });

  it("replays the stored reply for a repeated turn id without calling the model", async () => {
    const history: AgentSession["turns"] = [
      { role: "user", content: "parks", turnId: "t-1" },
      { role: "assistant", content: "Noted." },
    ];
    const t = setup([{ text: "should not be used" }], history);
    const record = await t.run("parks", { turnId: "t-1" });
    expect(record.replayed).toBe(true);
    expect(t.model.requests).toHaveLength(0);
    expect(t.events.map((e) => e.type)).toEqual(["text", "state", "done"]);
    expect(t.events[0]).toEqual({ type: "text", delta: "Noted." });
    expect(t.session.turns).toEqual(history);
  });

  it("caps tool calls per turn and keeps the last 8 turns of context", async () => {
    const many = Array.from({ length: MAX_TOOL_CALLS_PER_TURN + 2 }, () => ({ name: "relax", input: {} }));
    const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), content: `m${String(i)}` }));
    const t = setup([{ toolCalls: many }, { text: "Done." }], history);
    await t.run("go");
    const results = t.events.filter((e) => e.type === "tool_result");
    expect(results.filter((e) => e.type === "tool_result" && e.ok)).toHaveLength(MAX_TOOL_CALLS_PER_TURN);
    expect(results.filter((e) => e.type === "tool_result" && !e.ok)).toMatchObject([{ result: { code: "budget_exceeded" } }, { result: { code: "budget_exceeded" } }]);
    // Tools stay on offer; the budget error is what stops the extra calls.
    expect(t.model.requests[1]!.tools).toBeDefined();
    const first = t.model.requests[0]!.messages;
    // system, digest of the 4 older turns, the last 16 turns, state, message.
    expect(first).toHaveLength(1 + 1 + 16 + 1 + 1);
    expect(first[2]).toEqual({ role: "user", content: "m4" });
  });

  it("turns a model failure into an error event followed by done", async () => {
    const t = setup([
      () => {
        throw new Error("upstream 500");
      },
    ]);
    await t.run("hi");
    expect(t.events).toEqual([{ type: "error", code: "TURN_FAILED", message: "Something went wrong answering that." }, { type: "done" }]);
  });

  const DSML = "Let me check. <｜DSML｜ function_calls><｜DSML｜ invoke name=\"lookup\"><｜DSML｜ parameter name=\"query\">代田</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ function_calls>";
  const noMarkup = (events: AgentStreamEvent[]) =>
    events.filter((e) => e.type === "text").every((e) => e.type === "text" && !/[｜＜]|<|DSML/.test(e.delta));

  it("replaces a markup final answer with a grounded fallback and stores no markup", async () => {
    const t = setup([{ toolCalls: [{ name: "recommend", input: {} }] }, { text: DSML }]);
    await t.run("Why not 代田?");
    const text = t.events.find((e) => e.type === "text");
    expect(text).toEqual({ type: "text", delta: FALLBACK });
    expect(noMarkup(t.events)).toBe(true);
    expect(t.events.filter((e) => e.type === "grounding")).toEqual([{ type: "grounding", pass: true, failures: [] }]);
    const types = t.events.map((e) => e.type);
    expect(types.slice(-4)).toEqual(["state", "text", "grounding", "done"]);
    expect(t.session.turns.at(-1)).toEqual({ role: "assistant", content: FALLBACK });
    expect(t.model.requests).toHaveLength(2);
  });

  it("grounds the fallback on the state view even when no recommend ran this turn", async () => {
    const t = setup([{ text: "<｜DSML｜ calls>" }]);
    await t.run("hi");
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
    expect(t.events.find((e) => e.type === "grounding")).toEqual({ type: "grounding", pass: true, failures: [] });
  });

  it("renders the engine's next question in the fallback", async () => {
    const t = setup([{ text: "<tool_call>x" }]);
    t.engine.recommend.mockReturnValue({ ...REC, nextQuestion: { kind: "profile_fact", missing: "budget" } });
    await t.run("hi");
    expect(t.events.find((e) => e.type === "text")).toEqual({
      type: "text",
      delta: "Ebisu is the strongest match so far, with a 46% chance it's your best fit. What is your monthly budget?",
    });
  });

  it("offers tools on every call, stops after the tool-phase calls and falls back without markup", async () => {
    const forever = Array.from({ length: 10 }, () => ({ toolCalls: [{ name: "relax", input: {} }] }));
    const t = setup(forever);
    await t.run("go");
    const toolPhase = MAX_MODEL_CALLS_PER_TURN - 1;
    expect(t.model.requests).toHaveLength(toolPhase);
    expect(t.model.requests.every((r) => r.tools !== undefined && r.tools.length > 0)).toBe(true);
    // The last tool-phase call's tool requests are not run.
    expect(t.events.filter((e) => e.type === "tool_call")).toHaveLength(toolPhase - 1);
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
    expect(noMarkup(t.events)).toBe(true);
    expect(t.events.at(-1)).toEqual({ type: "done" });
    expect(t.events.some((e) => e.type === "error")).toBe(false);
  });

  it("sanitizes the grounding retry as well", async () => {
    const t = setup([
      { toolCalls: [{ name: "recommend", input: {} }] },
      { text: "Ebisu rent is ¥95,000 a month." },
      { text: DSML },
    ]);
    await t.run("hi");
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
    expect(t.events.filter((e) => e.type === "grounding").at(-1)).toEqual({ type: "grounding", pass: true, failures: [] });
    expect(t.session.turns.at(-1)).toEqual({ role: "assistant", content: FALLBACK });
  });

  it("answers from the state, not TURN_FAILED, when the model throws after a tool ran", async () => {
    const t = setup([
      { toolCalls: [{ name: "recommend", input: {} }] },
      () => {
        throw new Error("The operation was aborted due to timeout");
      },
    ]);
    await t.run("hi");
    expect(t.events.some((e) => e.type === "error")).toBe(false);
    expect(t.events.map((e) => e.type).slice(-4)).toEqual(["state", "text", "grounding", "done"]);
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
  });

  it("leaves polluted assistant turns out of the next turn's messages", async () => {
    const history: AgentSession["turns"] = [
      { role: "user", content: "Why not 代田?" },
      { role: "assistant", content: DSML },
      { role: "user", content: "ok" },
      { role: "assistant", content: "Fine." },
    ];
    const t = setup([{ text: "Hello." }], history);
    await t.run("again");
    const sent = t.model.requests[0]!.messages;
    expect(sent.some((m) => typeof m.content === "string" && /DSML/.test(m.content))).toBe(false);
    expect(sent.filter((m) => m.role === "assistant")).toEqual([{ role: "assistant", content: "Fine." }]);
  });
});

describe("failed turns", () => {
  const pgError = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432: password authentication failed"), {
    code: "ECONNREFUSED",
  });
  it.each([
    ["a database error", pgError, "DATABASE_UNAVAILABLE"],
    ["a provider HTTP error", new ModelHttpError(503), "MODEL_UNAVAILABLE"],
    ["a timeout", new DOMException("The operation timed out", "TimeoutError"), "MODEL_TIMEOUT"],
    ["anything else", new Error("boom"), "TURN_FAILED"],
  ] as const)("%s ends in a typed code with a fixed message and no detail", async (_, err, code) => {
    const t = setup([]);
    const onError = vi.fn();
    const failing: ModelClient = { complete: () => Promise.reject(err) };
    await t.run("hi", { model: failing, onError });
    const error = t.events.find((e) => e.type === "error");
    expect(error).toEqual({ type: "error", code, message: TURN_ERROR_MESSAGES[code] });
    expect(JSON.stringify(t.events)).not.toContain(err.message);
    expect(onError).toHaveBeenCalledWith(err);
  });

  it("sends the page a failed tool's code only, and the model its full error", async () => {
    const raw = 'relation "agent.secret_table" does not exist';
    const tools: AgentTools = {
      specs: createAgentTools(() => ["1LDK"]).specs,
      run: async () => ({ ok: false, error: { code: "query_failed", message: raw } }),
    };
    const t = setup([{ toolCalls: [{ name: "query_areas", input: { sql: "select 1" } }] }, { text: "I could not run that." }], [], tools);
    await t.run("how many areas?");
    expect(t.events.find((e) => e.type === "tool_result")).toMatchObject({
      result: { code: "query_failed", message: TOOL_FAILED_MESSAGE },
    });
    expect(JSON.stringify(t.events)).not.toContain(raw);
    expect(JSON.stringify(t.model.requests[1]!.messages)).toContain("secret_table");
  });
});

describe("token limits", () => {
  const withUsage = (inner: ModelClient): ModelClient => ({
    complete: async (request) => ({ ...(await inner.complete(request)), usage: { promptTokens: 50, completionTokens: 10 } }),
  });
  const limits = { maxTokensPerTurn: 100, maxTokensPerSession: 1000, prices: { inputYenPerMtok: 10_000, outputYenPerMtok: 30_000 } };

  it("stops calling the model once the turn's tokens reach the cap, and prices the turn", async () => {
    const t = setup(Array.from({ length: 10 }, () => ({ toolCalls: [{ name: "relax", input: {} }] })));
    const record = await t.run("go", { model: withUsage(t.model), limits });
    // 60 tokens after the first call, 120 after the second: the second call's tools are not run.
    expect(t.model.requests).toHaveLength(2);
    expect(t.events.find((e) => e.type === "text")).toEqual({ type: "text", delta: FALLBACK });
    expect(t.events.some((e) => e.type === "error")).toBe(false);
    expect(t.session.tokensUsed).toBe(120);
    expect(record.costYen).toBe(1.6);
  });

  it("leaves the cost null without prices", async () => {
    const t = setup([{ text: GROUNDED }]);
    const record = await t.run("hi", { model: withUsage(t.model), limits: { maxTokensPerTurn: 100, maxTokensPerSession: 1000, prices: null } });
    expect(record.costYen).toBeNull();
  });

  it("refuses a turn on a session at its token cap without calling the model", async () => {
    const t = setup([{ text: GROUNDED }]);
    t.session.tokensUsed = 1000;
    const record = await t.run("hi", { limits });
    expect(record.outcome).toBe("SESSION_TOKEN_LIMIT");
    expect(t.events.find((e) => e.type === "error")).toMatchObject({ code: "SESSION_TOKEN_LIMIT" });
    expect(t.model.requests).toHaveLength(0);
  });
});

describe("sanitizeReply", () => {
  it.each([
    ["Sure. <｜DSML｜ function_calls>x", "Sure."],
    ["Sure. ＜｜DSML｜calls>x", "Sure."],
    ["Sure. <\u200b｜DSML｜ calls>x", "Sure."],
    ["Sure. < ｜ DSML｜calls>x", "Sure."],
    ["Sure. <tool_call>{}</tool_call>", "Sure."],
    ["Sure. <function_calls><invoke name=\"x\">", "Sure."],
    ["Sure. <｜tool▁calls▁begin｜><｜tool▁call▁begin｜>x", "Sure."],
    ["<｜DSML｜ calls>", ""],
  ])("cuts %j", (input, expected) => {
    expect(sanitizeReply(input)).toEqual({ text: expected, flagged: true });
  });

  it("leaves ordinary text alone", () => {
    expect(sanitizeReply("  Ebisu leads, 3 < 5.  ")).toEqual({ text: "Ebisu leads, 3 < 5.", flagged: false });
  });
});

describe("readChatStream", () => {
  it("assembles text and tool calls from OpenAI-style chunks", async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n',
      'data: {"choices":[{"delta":{"content":"lo","tool_calls":[{"index":0,"id":"c1","function":{"name":"recommend","arguments":"{\\"k\\""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":3}"}}]}}]}\n',
      "data: [DONE]\n",
    ];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
        controller.close();
      },
    });
    const deltas: string[] = [];
    const r = await readChatStream(body, (d) => deltas.push(d));
    expect(r).toEqual({
      text: "Hello",
      toolCalls: [{ id: "c1", name: "recommend", arguments: '{"k":3}' }],
      usage: null,
      finishReason: null,
    });
    expect(deltas).toEqual(["Hel", "lo"]);
  });
});
