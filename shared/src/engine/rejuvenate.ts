// Resample-move: when the replayed weights have collapsed, resample the prior
// samples and move them with Metropolis-Hastings steps that leave the
// posterior invariant. Deterministic in (seed, log length).
import { addLogLikelihood, effectiveSampleSize } from "./belief.js";
import { bindLikelihood } from "./evidence.js";
import { logPriorDensity } from "./prior.js";
import { createRng } from "./rng.js";
import { noiseFreeUtilities, utilityMatrix } from "./utility.js";
import {
  BARS_INDEX,
  PARAM_COUNT,
  type AreaContext,
  type Belief,
  type BoundLikelihood,
  type LoggedEvidence,
  type Profile,
  type Rng,
  type UtilityMatrix,
} from "./types.js";

/** Rejuvenate when ESS falls below this share of n. */
const REJUVENATE_ESS_SHARE = 0.25;
const MH_STEPS = 2;
/** Random-walk step per parameter, as a share of its weighted sd in walk coordinates. */
const MH_STEP_SHARE = 0.3;

/** The resampled samples with their utility rows, log-likelihoods and log prior densities; accepted moves overwrite them in place. */
interface Chain {
  belief: Belief;
  u: Float32Array;
  logLik: Float64Array;
  logPrior: Float64Array;
}

/**
 * `belief` is replay(prior, log) and `util` the noise-free utility of the
 * prior samples, left untouched. Returns the moved belief (uniform weights)
 * with its own noise-free utilities, or the inputs unchanged when ESS is fine.
 * `priorLikelihood` stands in for the likelihood bound to util on the prior
 * samples, so a caller that keeps those rows does not recompute them; the
 * proposals' own likelihoods are always computed.
 *
 * Target: the posterior density over the original parameters theta given the
 * fixed archetype, pi(theta) = p(theta | k) * prod_e ((1 - eps_e) L_e + eps_e)^alpha_e,
 * the same product replay weights by. The proposal is a Gaussian random walk
 * on log|theta_p| (sign kept) for every parameter but bars, and on theta
 * itself for bars. That walk is symmetric in log space, not in theta, so the
 * Hastings ratio carries the Jacobian prod_p |theta'_p| / |theta_p|:
 * log a = log pi(theta') - log pi(theta) + sum_p (log|theta'_p| - log|theta_p|).
 */
export function rejuvenate(
  belief: Belief,
  prior: Belief,
  util: UtilityMatrix,
  log: readonly LoggedEvidence[],
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  priorLikelihood?: BoundLikelihood,
): { belief: Belief; util: UtilityMatrix } {
  const n = belief.n;
  const essBeforeMove = effectiveSampleSize(belief.weights);
  if (n === 0 || essBeforeMove >= REJUVENATE_ESS_SHARE * n) return { belief, util };

  const rng = createRng(moveSeed(seed, log.length));
  const step = walkSd(belief).map((sd) => MH_STEP_SHARE * sd);
  const priorLogLik = new Float64Array(n);
  addLogLikelihood(priorLogLik, prior, log, priorLikelihood ?? bindLikelihood(util, ctx, profile));

  const chain = resample(
    prior,
    util,
    priorLogLik,
    systematicResample(belief.weights, rng.next()),
    essBeforeMove,
  );
  for (let s = 0; s < MH_STEPS; s++) {
    const { proposal, logJacobian } = proposeMove(chain.belief.theta, step, n, rng);
    const { archetype, weights, scale, priors } = chain.belief;
    const proposed: Belief = { n, theta: proposal, archetype, weights, scale, priors };
    const propUtil = noiseFreeUtilities(proposed, ctx, profile);
    const propLogLik = new Float64Array(n);
    addLogLikelihood(propLogLik, proposed, log, bindLikelihood(propUtil, ctx, profile));
    acceptMoves(chain, proposed, propUtil, propLogLik, logJacobian, rng);
  }
  return { belief: chain.belief, util: utilityMatrix(chain.u, n, util.nAreas) };
}

/** Seed of the resampling and move stream: one per (session seed, log length). */
function moveSeed(seed: number, logLength: number): number {
  return (Math.imul(seed ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(logLength + 1, 0x85ebca6b)) >>> 0;
}

/** Indices of n draws by systematic resampling: one uniform offset u0 in [0, 1), points (k + u0) / n. */
function systematicResample(weights: Float64Array, u0: number): Uint32Array {
  const n = weights.length;
  let total = 0;
  for (let i = 0; i < n; i++) total += weights[i]!;
  const picks = new Uint32Array(n);
  let cum = weights[0]! / total;
  let src = 0;
  for (let k = 0; k < n; k++) {
    const point = (k + u0) / n;
    while (cum < point && src < n - 1) cum += weights[++src]! / total;
    picks[k] = src;
  }
  return picks;
}

/** Copies of the picked prior samples carry their utility rows and log-likelihoods. */
function resample(
  prior: Belief,
  util: UtilityMatrix,
  logLik: Float64Array,
  picks: Uint32Array,
  essBeforeMove: number,
): Chain {
  const n = prior.n;
  const nA = util.nAreas;
  const theta = new Float64Array(n * PARAM_COUNT);
  const archetype = new Uint8Array(n);
  const u = new Float32Array(n * nA);
  const chainLogLik = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const src = picks[i]!;
    theta.set(prior.theta.subarray(src * PARAM_COUNT, (src + 1) * PARAM_COUNT), i * PARAM_COUNT);
    archetype[i] = prior.archetype[src]!;
    u.set(util.u.subarray(src * nA, (src + 1) * nA), i * nA);
    chainLogLik[i] = logLik[src]!;
  }
  const weights = new Float64Array(n).fill(1 / n);
  const belief: Belief = {
    n,
    theta,
    archetype,
    weights,
    scale: prior.scale,
    rejuvenated: true,
    essBeforeMove,
    priors: prior.priors,
  };
  const logPrior = new Float64Array(n);
  for (let i = 0; i < n; i++) logPrior[i] = logPriorDensity(belief, i);
  return { belief, u, logLik: chainLogLik, logPrior };
}

/** Weighted sd of each parameter in the random walk's coordinates: log|theta| except bars. */
function walkSd(belief: Belief): number[] {
  const mean = new Float64Array(PARAM_COUNT);
  const sq = new Float64Array(PARAM_COUNT);
  let total = 0;
  for (let i = 0; i < belief.n; i++) {
    const w = belief.weights[i]!;
    total += w;
    for (let p = 0; p < PARAM_COUNT; p++) {
      const v = belief.theta[i * PARAM_COUNT + p]!;
      const x = p === BARS_INDEX ? v : Math.log(Math.abs(v));
      mean[p] = mean[p]! + w * x;
      sq[p] = sq[p]! + w * x * x;
    }
  }
  return Array.from(mean, (m, p) => {
    const mu = m / total;
    return Math.sqrt(Math.max(0, sq[p]! / total - mu * mu));
  });
}

/** A random-walk proposal for every sample, with log prod_p |theta'_p| / |theta_p| per sample. */
function proposeMove(
  theta: Float64Array,
  step: readonly number[],
  n: number,
  rng: Rng,
): { proposal: Float64Array; logJacobian: Float64Array } {
  const proposal = new Float64Array(n * PARAM_COUNT);
  const logJacobian = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    for (let p = 0; p < PARAM_COUNT; p++) {
      const v = theta[row + p]!;
      const dz = step[p]! * rng.normal();
      if (p === BARS_INDEX) {
        proposal[row + p] = v + dz;
      } else {
        proposal[row + p] = v * Math.exp(dz); // log|v'| = log|v| + dz, sign kept
        logJacobian[i] = logJacobian[i]! + dz;
      }
    }
  }
  return { proposal, logJacobian };
}

function acceptMoves(
  chain: Chain,
  proposed: Belief,
  propUtil: UtilityMatrix,
  propLogLik: Float64Array,
  logJacobian: Float64Array,
  rng: Rng,
): void {
  const { theta } = chain.belief;
  const nA = propUtil.nAreas;
  for (let i = 0; i < proposed.n; i++) {
    const propLogPrior = logPriorDensity(proposed, i);
    const logA =
      propLogLik[i]! + propLogPrior - chain.logLik[i]! - chain.logPrior[i]! + logJacobian[i]!;
    if (!(Math.log(rng.next()) < logA)) continue; // NaN rejects
    theta.set(proposed.theta.subarray(i * PARAM_COUNT, (i + 1) * PARAM_COUNT), i * PARAM_COUNT);
    chain.u.set(propUtil.u.subarray(i * nA, (i + 1) * nA), i * nA);
    chain.logLik[i] = propLogLik[i]!;
    chain.logPrior[i] = propLogPrior;
  }
}
