import { ARCHETYPE_TIME_MULTIPLIER } from "./archetype-priors.js";
import { effectiveSampleSize, replay } from "./belief.js";
import { bindLikelihood, evidenceAreas } from "./evidence.js";
import { buildAreaContext, hasTimes, profileLayoutSqm } from "./features.js";
import { withAnchors } from "./firm-limits.js";
import { C_T_DIVISOR, categorical, samplePrior } from "./prior.js";
import { layoutClassOf, type LayoutClass } from "./priors.js";
import { createRng } from "./rng.js";
import {
  AFFLUENCE_INDEX,
  APPETITE_INDEX,
  ARCHETYPES,
  C_T_INDEX,
  PARAM_COUNT,
  ProfileSchema,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type Belief,
  type BoundLikelihood,
  type Evidence,
  type LoggedEvidence,
  type ModelParams,
  type Profile,
  type Rng,
} from "./types.js";
import { noiseFreeUtilities } from "./utility.js";

export interface FitSession {
  profile: Profile;
  evidence: readonly Evidence[];
  shortlist?: readonly string[];
  finalPick?: string;
  anchorTimes: AnchorTimes;
}

export interface ProposalStats {
  n: number;
  archetype: Uint8Array;
  logAffluence: Float64Array;
  logAppetite: Float64Array;
  logTimeResidual: Float64Array;
}

export function proposalStats(n: number, seed: number): ProposalStats {
  const prior = samplePrior(1, seed, { n });
  const logAffluence = new Float64Array(n);
  const logAppetite = new Float64Array(n);
  const logTimeResidual = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    const affluence = prior.theta[row + AFFLUENCE_INDEX]!;
    logAffluence[i] = Math.log(affluence);
    logAppetite[i] = Math.log(prior.theta[row + APPETITE_INDEX]!);
    const median =
      (1 / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[ARCHETYPES[prior.archetype[i]!]!] * affluence;
    logTimeResidual[i] = Math.log(prior.theta[row + C_T_INDEX]! / median);
  }
  return { n, archetype: prior.archetype, logAffluence, logAppetite, logTimeResidual };
}

export interface SessionPosterior {
  weights: Float32Array;
  ess: number;
  layoutClass: LayoutClass | null;
}

export function sessionPosterior(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  session: FitSession,
  n: number,
  proposalSeed: number,
): SessionPosterior | null {
  const parsed = ProfileSchema.safeParse(session.profile);
  if (!parsed.success) return null;
  const profile = withAnchors(parsed.data, (anchor) =>
    hasTimes(session.anchorTimes, anchor.id, areas.length),
  );
  if (profile.anchors.length === 0) return null;
  const ctx = buildAreaContext(areas, handSetParams(params), profile, session.anchorTimes);
  const items: Evidence[] = [...session.evidence];
  const finalPick = finalPickItem(session);
  if (finalPick) items.push(finalPick);
  const namesUnknownArea = items.some((item) =>
    evidenceAreas(item).some((id) => !ctx.index.has(id)),
  );
  if (namesUnknownArea) return null;
  const log: LoggedEvidence[] = items.map((item, i) => ({
    ...item,
    id: `e${String(i + 1).padStart(4, "0")}`,
  }));
  const prior = samplePrior(ctx.scale, proposalSeed, { n });
  const util = noiseFreeUtilities(prior, ctx, profile);
  const posterior = replay(prior, log, bindLikelihood(util, ctx, profile));
  return {
    weights: Float32Array.from(posterior.weights),
    ess: effectiveSampleSize(posterior.weights),
    layoutClass: layoutClassOf(profileLayoutSqm(profile, params)),
  };
}

function handSetParams(params: ModelParams): ModelParams {
  return { ...params, fittedPriors: undefined };
}

function finalPickItem(session: FitSession): Evidence | null {
  const { shortlist, finalPick } = session;
  if (finalPick === undefined || shortlist === undefined) return null;
  if (shortlist.length < 2 || !shortlist.includes(finalPick)) return null;
  return {
    type: "pick_from_set",
    set: [...shortlist],
    chosen: finalPick,
    strength: "normal",
    source: "tap",
  };
}

interface ExactPerson {
  person: Belief;
  like: BoundLikelihood;
  out: Float64Array;
}

function simulateTimeTradeoff(rng: Rng, { person, like, out }: ExactPerson): Evidence {
  const probe: Evidence = {
    type: "time_tradeoff",
    yen: 4000 + 2000 * rng.int(15),
    minutes: 4 + rng.int(14),
    accept: true,
    strength: "normal",
    source: "tap",
  };
  like(probe, person, out);
  return { ...probe, accept: rng.next() < out[0]! };
}

function simulatePick(
  rng: Rng,
  { person, like, out }: ExactPerson,
  ctx: AreaContext,
  feasible: readonly number[],
): Evidence {
  const options = new Set<string>();
  while (options.size < 4) options.add(ctx.areas[feasible[rng.int(feasible.length)]!]!.locality_id);
  const ids = [...options];
  const pickProbabilities = ids.map((chosen) => {
    like(
      { type: "pick_from_set", set: ids, chosen, strength: "normal", source: "tap" },
      person,
      out,
    );
    return out[0]!;
  });
  const total = pickProbabilities.reduce((sum, probability) => sum + probability, 0);
  const picked = categorical(pickProbabilities, rng.next() * total);
  return {
    type: "pick_from_set",
    set: ids,
    chosen: ids[picked]!,
    strength: "normal",
    source: "tap",
  };
}

export function simulateExactSession(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  base: Pick<FitSession, "profile" | "anchorTimes">,
  person: { theta: ArrayLike<number>; archetype: number },
  items: number,
  seed: number,
): FitSession | null {
  const profile = withAnchors(ProfileSchema.parse(base.profile), (anchor) =>
    hasTimes(base.anchorTimes, anchor.id, areas.length),
  );
  const ctx = buildAreaContext(areas, handSetParams(params), profile, base.anchorTimes);
  const feasible = Array.from(ctx.feasible.keys()).filter((a) => ctx.feasible[a]);
  if (feasible.length < 4) return null;
  const onePerson: Belief = {
    n: 1,
    theta: Float64Array.from(person.theta),
    archetype: Uint8Array.of(person.archetype),
    weights: Float64Array.of(1),
    scale: ctx.scale,
  };
  const util = noiseFreeUtilities(onePerson, ctx, profile);
  const exact: ExactPerson = {
    person: onePerson,
    like: bindLikelihood(util, ctx, profile),
    out: new Float64Array(1),
  };
  const rng = createRng(seed);
  const evidence: Evidence[] = [];
  for (let t = 0; t < items; t++) {
    evidence.push(
      t % 2 === 0 ? simulateTimeTradeoff(rng, exact) : simulatePick(rng, exact, ctx, feasible),
    );
  }
  return { profile: base.profile, evidence, anchorTimes: base.anchorTimes };
}
