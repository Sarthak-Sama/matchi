// What the person asking may use. A subscription writes a row to public.entitlements, and one can be
// granted by hand. Everything here is decided from the database, never from the page.
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { reserveUse, settleUse, type Limit, type LimitedUse } from "../agent/usage.js";
import { currentAccount } from "../auth/current-account.js";
import type { Config } from "../config.js";
import { rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { omit } from "../lib/omit.js";
import type { HomesService } from "./service.js";

export type PlanLimits = Record<LimitedUse, Limit>;

export interface Plan {
  homes: boolean;
  // How "Home search …" goes on for someone who doesn't have it.
  homesNeed: string;
  // Null when nothing is limited by a plan: plans are off, or nobody is signed in.
  limits: PlanLimits | null;
}

interface Plans {
  // Null: somebody signed out.
  planFor(accountId: string | null): Promise<Plan>;
}

declare module "fastify" {
  interface FastifyInstance {
    plans?: Plans;
  }
}

const EVERYTHING: Plan = { homes: true, homesNeed: "is included", limits: null };

const PLAN_SQL = `
  SELECT EXISTS (SELECT 1 FROM public.legal_clearances WHERE feature = 'billing') AS "isCleared",
    EXISTS (SELECT 1 FROM public.entitlements WHERE account_id = $1::uuid AND feature = 'homes'
      AND (until IS NULL OR until > now())) AS homes`;

type PlanSettings = Pick<
  Config,
  | "ACCOUNT_TURNS_PER_DAY"
  | "ACCOUNT_TASTE_PER_DAY"
  | "ACCOUNT_CHECKS_PER_HOUR"
  | "BILLING_ENABLED"
  | "HOMES_BY_GRANT"
>;

// While accounts are off, or both switches are, everybody may use everything that is switched on.
export function usePlans(app: FastifyInstance, pool: DbPool, settings: PlanSettings): void {
  const { BILLING_ENABLED: billing, HOMES_BY_GRANT: byGrant } = settings;
  if (!billing && !byGrant) return;
  const limits: PlanLimits = {
    turn: { most: settings.ACCOUNT_TURNS_PER_DAY, per: "day" },
    taste: { most: settings.ACCOUNT_TASTE_PER_DAY, per: "day" },
    check: { most: settings.ACCOUNT_CHECKS_PER_HOUR, per: "hour" },
  };
  app.decorate("plans", {
    async planFor(accountId) {
      const [row] = await rowsOf<{ isCleared: boolean; homes: boolean }>(pool, PLAN_SQL, [
        accountId,
      ]);
      const homes = row?.homes ?? false;
      // Plans need the flag and a legal record.
      if (billing && row?.isCleared) {
        return accountId === null
          ? { homes, homesNeed: "needs an account and a plan", limits: null }
          : { homes, homesNeed: "belongs to a paid plan", limits };
      }
      return byGrant
        ? { homes, homesNeed: "isn’t open to everyone yet", limits: null }
        : EVERYTHING;
    },
  });
}

const asked = new WeakMap<FastifyRequest, Promise<Plan>>();

async function findPlan(request: FastifyRequest): Promise<Plan> {
  const { plans } = request.server;
  if (plans === undefined) return EVERYTHING;
  return plans.planFor((await currentAccount(request))?.id ?? null);
}

// Read once a request, so one answer never mixes two plans.
export function planOf(request: FastifyRequest): Promise<Plan> {
  let plan = asked.get(request);
  if (plan === undefined) {
    plan = findPlan(request);
    asked.set(request, plan);
  }
  return plan;
}

type GetRuntime = () => Promise<AgentRuntime>;

// Without home search in the plan, every answer is made as if it were switched off.
export async function runtimeFor(
  getRuntime: GetRuntime,
  request: FastifyRequest,
): Promise<AgentRuntime> {
  const [runtime, plan] = await Promise.all([getRuntime(), planOf(request)]);
  return plan.homes ? runtime : omit(runtime, ["homes"]);
}

export async function homesFor(
  getRuntime: GetRuntime,
  request: FastifyRequest,
): Promise<HomesService> {
  const [{ homes }, plan] = await Promise.all([getRuntime(), planOf(request)]);
  if (!homes) throw new ApiError(403, "HOMES_DISABLED", "Home search is turned off.");
  if (!plan.homes) {
    throw new ApiError(403, "HOMES_NOT_IN_PLAN", `Home search ${plan.homesNeed}.`);
  }
  return homes;
}

const REFUSALS: Record<LimitedUse, (most: number) => ApiError> = {
  // The code the page already knows for chat.
  turn: (most) =>
    new ApiError(
      429,
      "DAILY_LIMIT",
      `You’ve used today’s ${String(most)} messages. You can write again after midnight, Tokyo time.`,
    ),
  taste: (most) =>
    new ApiError(
      429,
      "PLAN_LIMIT",
      `You’ve made today’s ${String(most)} comparisons. You can make more after midnight, Tokyo time.`,
    ),
  check: (most) =>
    new ApiError(
      429,
      "PLAN_LIMIT",
      `You’ve asked for ${String(most)} fresh looks in the last hour. Try again a little later.`,
    ),
};

// Holds one use before the work starts, so many at once can't all slip under the limit. Null when
// nothing limits this person. Give the answer to settleUse when the work is over.
export async function holdUse(
  request: FastifyRequest,
  pool: DbPool,
  kind: LimitedUse,
): Promise<string | null> {
  const { limits } = await planOf(request);
  const account = await currentAccount(request);
  if (limits === null || account === null) return null;
  const held = await reserveUse(pool, account.id, kind, limits[kind]);
  if (held === null) throw REFUSALS[kind](limits[kind].most);
  return held;
}

// Work that counts only when it succeeds and did what was asked.
export async function withinLimit<T>(
  request: FastifyRequest,
  pool: DbPool,
  kind: LimitedUse,
  work: () => Promise<T>,
  counts: (result: T) => boolean = () => true,
): Promise<T> {
  const held = await holdUse(request, pool, kind);
  if (held === null) return work();
  const settle = async (units: 0 | 1): Promise<void> => {
    try {
      await settleUse(pool, held, { kind, units, tokens: 0, yen: 0 });
    } catch (err) {
      // An unsettled use stops counting by itself.
      request.log.warn({ err }, "settling a limited use failed");
    }
  };
  try {
    const result = await work();
    await settle(counts(result) ? 1 : 0);
    return result;
  } catch (err) {
    await settle(0);
    throw err;
  }
}
