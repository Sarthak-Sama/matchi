import type {
  AreaFeatures,
  Evidence,
  LoggedEvidence,
  Profile,
  Recommendation,
} from "@tokyo/shared";
import { vi } from "vitest";

import type { AgentSession } from "../agent/session.js";
import type { ToolContext } from "../agent/tool-types.js";

export const RECOMMENDATION: Recommendation = {
  pareto: { cheapest: null, closest: null, balanced: null },
  shortlist: [
    {
      localityId: "L1",
      nameEn: "Ebisu",
      nameJa: "恵比寿",
      wardNameEn: "Shibuya",
      lat: 35.65,
      lon: 139.71,
      nearestStation: null,
      safety: null,
      rentYen: 82_340,
      rentRange: [75_000, 90_000],
      commuteRange: null,
      commuteMinutes: 23.4,
      commuteMinutesByAnchor: {},
      monthlyTravelHours: 16.3,
      pBest: 0.4567,
      regretYen: 1_234,
      role: null,
      breakdown: {
        rent: -82_340,
        timeCost: -10_000,
        features: {} as never,
        budgetPenalty: 0,
        capPenalty: 0,
        total: -92_340,
      },
      vsMedian: {
        rent: 0,
        timeCost: 0,
        features: {} as never,
        budgetPenalty: 0,
        capPenalty: 0,
        total: 0,
      },
      confidence: {
        rent: "near_price_point",
        landValueNearestM: 100,
        access: "high",
        commuteBandMinutes: 4,
        lateReturnNotCovered: false,
        imputed: [],
      },
    },
  ],
  feasibleCount: 2,
  riskYen: 2_345,
  shouldStop: false,
  stopReason: null,
  nextQuestion: null,
  excluded: {
    nullRent: 0,
    nullLifestyle: 0,
    missingAccess: 0,
    disconnected: 0,
    overBudgetFirm: 0,
    overCommuteCapFirm: 0,
    uninhabited: 0,
  },
  ess: 3000,
  informationShare: 0.5,
  priorDriven: false,
};

export function stubEngine(options: { recommendation?: Recommendation; predictive?: number } = {}) {
  const recommendation = options.recommendation ?? RECOMMENDATION;
  const state: { profile: Profile; log: LoggedEvidence[] } = {
    profile: { anchors: [], enoughMultipliers: {} } as Profile,
    log: [],
  };
  const engine = {
    setProfile: vi.fn((p: Profile) => {
      state.profile = p;
      return { profile: p, refusedAnchors: [], feasibleCount: 2, missing: [] };
    }),
    observe: vi.fn((ev: Evidence) => {
      const id = `ev${String(state.log.length + 1)}`;
      state.log.push({ ...ev, id });
      return { ok: true as const, id, predictive: options.predictive ?? 0.6, surprising: false };
    }),
    removeEvidence: vi.fn((id: string) => {
      state.log = state.log.filter((x) => x.id !== id);
    }),
    recommend: vi.fn(() => recommendation),
    whyNot: vi.fn((id: string) => ({
      kind: "dominated" as const,
      localityId: id,
      gapYen: 4_321,
      pWin: 0.1,
    })),
    relax: vi.fn(() => []),
    compare: vi.fn((a: string, b: string) => ({
      a,
      b,
      diff: recommendation.shortlist[0]!.vsMedian,
      pABeatsB: 0.6,
    })),
    beliefSummary: vi.fn(() => ({ params: [], ess: 3000, lowConfidence: false, scale: 100_000 })),
    snapshot: vi.fn(() => ({
      profile: state.profile,
      evidence: state.log,
      seed: 1,
      questionsAsked: 0,
      mode: "areas" as const,
    })),
    restore: vi.fn(),
    setMode: vi.fn(),
    setTasteSpace: vi.fn(),
    homes: vi.fn(() => {
      throw new Error("The stub engine has no homes");
    }),
  };
  return Object.defineProperty(engine, "profile", { get: () => state.profile }) as typeof engine & {
    readonly profile: Profile;
  };
}

export function fakeComputeAnchorTimes(minutes: number[] = [10, 20]) {
  return vi.fn(async (anchors: readonly { id: string }[]) => ({
    times: Object.fromEntries(anchors.map((a) => [a.id, minutes])),
    refused: [],
  }));
}

export function stubToolContext(
  areas: AreaFeatures[],
  overrides: Partial<ToolContext> = {},
  engine = stubEngine(),
) {
  const session: AgentSession = {
    id: "s1",
    seed: 1,
    engine,
    anchorTimes: {},
    turns: [],
    version: 0,
    tokensUsed: 0,
  };
  const computeAnchorTimes = fakeComputeAnchorTimes();
  const context: ToolContext = {
    session,
    features: {
      areas,
      areaIndex: new Map(areas.map((a, i) => [a.locality_id, i])),
      params: { rentElasticity: 0.356, layoutAreaSqm: { "1K": 20, "1LDK": 38 } },
    },
    computeAnchorTimes,
    computeRouteFacts: vi.fn(async () => new Map()),
    pool: { query: vi.fn().mockResolvedValue({ rows: [] }) },
    queryAreasEnabled: false,
    ...overrides,
  };
  return { context, session, engine, computeAnchorTimes };
}
