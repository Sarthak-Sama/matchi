import type {
  AgentStateView,
  AgentStreamEvent,
  HomeCard,
  HomeRanked,
  ShortlistItem,
} from "@tokyo/shared";

import type { Probes, Transcript, Turn } from "./transcript.js";

export const card = (id: string, over: Partial<ShortlistItem> = {}): ShortlistItem => {
  const features = Object.fromEntries(
    ["residential_calm", "road_rail_exposure"].map((k) => [k, 0]),
  );
  return {
    localityId: id,
    nameEn: id,
    nameJa: id,
    wardNameEn: null,
    lat: 35.68,
    lon: 139.76,
    nearestStation: null,
    safety: null,
    rentYen: 60000,
    rentRange: [55000, 65000],
    commuteRange: [18, 22],
    commuteMinutes: 20,
    commuteMinutesByAnchor: {},
    monthlyTravelHours: 30,
    pBest: 0.2,
    regretYen: 0,
    role: null,
    breakdown: { features } as unknown as ShortlistItem["breakdown"],
    vsMedian: {} as ShortlistItem["vsMedian"],
    confidence: {
      rent: "near_price_point",
      landValueNearestM: 10,
      access: "high",
      commuteBandMinutes: 3,
      lateReturnNotCovered: false,
      imputed: [],
    },
    ...over,
  };
};

export const state = (
  over: {
    profile?: object;
    shortlist?: ShortlistItem[];
    evidence?: object[];
    relax?: object[];
  } = {},
): AgentStateView =>
  ({
    profile: { anchors: [], enoughMultipliers: {}, ...(over.profile ?? {}) },
    evidence: over.evidence ?? [],
    belief: { params: [], ess: 1000, lowConfidence: false, scale: 100000 },
    recommendation: {
      shortlist: over.shortlist ?? [],
      feasibleCount: 0,
      riskYen: 0,
      shouldStop: false,
      stopReason: null,
      nextQuestion: null,
      excluded: {},
      ess: 1000,
      ...(over.relax ? { relax: over.relax } : {}),
    },
    riskYen: 0,
    excluded: null,
  }) as unknown as AgentStateView;

export const turn = (events: AgentStreamEvent[], message = "hi"): Turn => ({
  message,
  httpStatus: 200,
  events,
  invalidFrames: [],
});
export const text = (delta: string): AgentStreamEvent => ({ type: "text", delta });
export const grounding = (pass: boolean, figure = "99 minutes"): AgentStreamEvent => ({
  type: "grounding",
  pass,
  failures: pass ? [] : [{ figure, context: "" }],
});
export const done: AgentStreamEvent = { type: "done" };
export const call = (id: string, name: string, input: unknown = {}): AgentStreamEvent => ({
  type: "tool_call",
  id,
  name,
  input,
});
export const result = (id: string, name: string, ok: boolean, res: unknown): AgentStreamEvent => ({
  type: "tool_result",
  id,
  name,
  ok,
  result: res,
});
export const st = (s: AgentStateView): AgentStreamEvent => ({ type: "state", state: s });
export const tr = (turns: Turn[], probes: Probes = {}): Transcript => ({
  persona: "synthetic",
  sessionId: "s1",
  turns,
  probes,
});

export interface StandInHome {
  id: string;
  yen?: number;
  minutes?: number;
  unknown?: HomeRanked["unknown"];
  card?: Partial<HomeCard>;
}

// A home search as the server streams it, with invented homes marked as samples.
export function homeState(
  homes: readonly StandInHome[],
  over: { sample?: boolean; total?: number; musts?: string[]; picks?: number } = {},
): AgentStateView {
  const rows = homes.map(({ id, yen = 90_000, minutes = 20, unknown = [] }) => ({
    houseId: id,
    stay: { monthlyYen: yen },
    minutesByAnchor: { a1: minutes },
    unknown,
  }));
  const cards = homes.map(({ id, card }) => ({
    houseId: id,
    sample: true,
    name: `Sample ${id}`,
    nameJa: `見本${id}`,
    homeType: "apartment",
    sizeSqm: 30,
    stationName: id,
    operator: "Sample Rooms",
    sourceUrl: `https://sample.invalid/${id}`,
    facts: {},
    ...card,
  }));
  return {
    ...state({
      profile: {
        anchors: [{ id: "a1", label: "Work, Shinbashi", stationId: "mlit-新橋" }],
        home: { types: [], wishes: over.musts?.map((fact) => ({ fact, strength: "must" })) },
      },
    }),
    mode: "homes",
    homes: {
      recommendation: {
        shortlist: rows.slice(0, over.picks ?? 3),
        total: over.total ?? rows.length,
      },
      rows,
      cards: Object.fromEntries(cards.map((one) => [one.houseId, one])),
      sample: over.sample ?? true,
    },
  } as unknown as AgentStateView;
}
