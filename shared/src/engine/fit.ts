// R15: what the prior fit reads from one stored session. The posterior over a
// fixed set of prior samples (same seed, uniform archetype mix, no shifts) is
// all the fit needs: with those samples shared by every session, a candidate
// prior is a reweighting of them (an importance ratio on the archetype and the
// three latent scales), so the fit never replays a session twice.
import { bindLikelihood, evidenceAreas } from "./evidence.js";
import { createRng } from "./rng.js";
import {
  replay,
  samplePrior,
  C_T_DIVISOR,
  AFFLUENCE_INDEX,
  APPETITE_INDEX,
  C_T_INDEX,
  effectiveSampleSize,
} from "./belief.js";
import { buildAreaContext, withAnchors } from "./features.js";
import { layoutClassOf, type LayoutClass } from "./priors.js";
import { noiseFreeUtilities } from "./recommend.js";
import { ARCHETYPE_TIME_MULTIPLIER } from "./belief.js";
import {
  ARCHETYPES,
  PARAM_COUNT,
  ProfileSchema,
  type AnchorTimes,
  type AreaFeatures,
  type Evidence,
  type LoggedEvidence,
  type ModelParams,
  type Profile,
} from "./types.js";

/** One stored session, as the fit reads it. */
export interface FitSession {
  profile: Profile;
  /** The evidence log in order; ids are assigned here. */
  evidence: readonly Evidence[];
  /** The shortlist shown last and the area the person chose from it; both or neither. */
  shortlist?: readonly string[];
  finalPick?: string;
  /** Travel minutes per anchor id, one per area in `areas` order. */
  anchorTimes: AnchorTimes;
}

/** The shared prior samples the fit reweights: the latent draws that a candidate prior moves. */
export interface ProposalStats {
  n: number;
  archetype: Uint8Array;
  /** log affluence, log appetite, and log of c_T over its archetype-and-affluence median (all independent of the scale B). */
  logAffluence: Float64Array;
  logAppetite: Float64Array;
  logTimeResidual: Float64Array;
}

export function proposalStats(n: number, seed: number): ProposalStats {
  const b = samplePrior(1, seed, n);
  const logAffluence = new Float64Array(n);
  const logAppetite = new Float64Array(n);
  const logTimeResidual = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    const aff = b.theta[row + AFFLUENCE_INDEX]!;
    logAffluence[i] = Math.log(aff);
    logAppetite[i] = Math.log(b.theta[row + APPETITE_INDEX]!);
    const median =
      (1 / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[ARCHETYPES[b.archetype[i]!]!] * aff;
    logTimeResidual[i] = Math.log(b.theta[row + C_T_INDEX]! / median);
  }
  return { n, archetype: b.archetype, logAffluence, logAppetite, logTimeResidual };
}

export interface SessionPosterior {
  /** Posterior weights over the shared samples under the hand-set prior with a uniform mix (sums to 1). */
  weights: Float32Array;
  ess: number;
  /** The layout class that sets this session's archetype mix; null when the layout is unknown (uniform mix). */
  layoutClass: LayoutClass | null;
}

/**
 * Replays a session on the shared samples. Null when it cannot be replayed on
 * these areas (an unknown area id, an anchor without times, a profile that
 * does not parse). `seed` must be the one given to proposalStats.
 */
export function sessionPosterior(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  session: FitSession,
  n: number,
  seed: number,
): SessionPosterior | null {
  const parsed = ProfileSchema.safeParse(session.profile);
  if (!parsed.success) return null;
  const profile = withAnchors(
    parsed.data,
    (a) => session.anchorTimes[a.id]?.length === areas.length,
  );
  if (profile.anchors.length === 0) return null;
  const ctx = buildAreaContext(
    areas,
    { ...params, fittedPriors: undefined },
    profile,
    session.anchorTimes,
  );
  const items: Evidence[] = [...session.evidence];
  if (
    session.finalPick !== undefined &&
    session.shortlist !== undefined &&
    session.shortlist.length >= 2 &&
    session.shortlist.includes(session.finalPick)
  ) {
    items.push({
      type: "pick_from_set",
      set: [...session.shortlist],
      chosen: session.finalPick,
      strength: "normal",
      source: "tap",
    });
  }
  for (const e of items) for (const id of evidenceAreas(e)) if (!ctx.index.has(id)) return null;
  const log: LoggedEvidence[] = items.map((e, i) => ({
    ...e,
    id: `e${String(i + 1).padStart(4, "0")}`,
  }));
  const prior = samplePrior(ctx.scale, seed, n);
  const util = noiseFreeUtilities(prior, ctx, profile);
  const posterior = replay(prior, log, bindLikelihood(util, ctx, profile));
  const layoutSqm = profile.layout !== undefined ? params.layoutAreaSqm[profile.layout] : undefined;
  return {
    weights: Float32Array.from(posterior.weights),
    ess: effectiveSampleSize(posterior.weights),
    layoutClass:
      layoutSqm === undefined || !Number.isFinite(layoutSqm) ? null : layoutClassOf(layoutSqm),
  };
}

/**
 * For validation only: a session whose answers are drawn from the engine's own
 * likelihood for a known person (a row of theta), so the fit's model is exactly
 * right. `items` answers alternate time trade-offs and picks from four areas.
 * Null when the profile leaves fewer than four feasible areas.
 */
export function simulateExactSession(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  base: Pick<FitSession, "profile" | "anchorTimes">,
  person: { theta: ArrayLike<number>; archetype: number },
  items: number,
  seed: number,
): FitSession | null {
  const profile = withAnchors(
    ProfileSchema.parse(base.profile),
    (a) => base.anchorTimes[a.id]?.length === areas.length,
  );
  const ctx = buildAreaContext(
    areas,
    { ...params, fittedPriors: undefined },
    profile,
    base.anchorTimes,
  );
  const feasible = Array.from(ctx.feasible.keys()).filter((a) => ctx.feasible[a]);
  if (feasible.length < 4) return null;
  const one = {
    n: 1,
    theta: Float64Array.from(person.theta),
    archetype: Uint8Array.of(person.archetype),
    weights: Float64Array.of(1),
    scale: ctx.scale,
  };
  const util = noiseFreeUtilities(one, ctx, profile);
  const like = bindLikelihood(util, ctx, profile);
  const rng = createRng(seed);
  const out = new Float64Array(1);
  const evidence: Evidence[] = [];
  for (let t = 0; t < items; t++) {
    if (t % 2 === 0) {
      const probe: Evidence = {
        type: "time_tradeoff",
        yen: 4000 + 2000 * rng.int(15),
        minutes: 4 + rng.int(14),
        accept: true,
        strength: "normal",
        source: "tap",
      };
      like(probe, one, util, ctx, profile, out);
      evidence.push({ ...probe, accept: rng.next() < out[0]! });
    } else {
      const set = new Set<string>();
      while (set.size < 4) set.add(ctx.areas[feasible[rng.int(feasible.length)]!]!.locality_id);
      const ids = [...set];
      const p = ids.map((chosen) => {
        like(
          { type: "pick_from_set", set: ids, chosen, strength: "normal", source: "tap" },
          one,
          util,
          ctx,
          profile,
          out,
        );
        return out[0]!;
      });
      const total = p.reduce((a, b) => a + b, 0);
      let u = rng.next() * total;
      let k = 0;
      while (k < ids.length - 1 && (u -= p[k]!) > 0) k++;
      evidence.push({
        type: "pick_from_set",
        set: ids,
        chosen: ids[k]!,
        strength: "normal",
        source: "tap",
      });
    }
  }
  return { profile: base.profile, evidence, anchorTimes: base.anchorTimes };
}
