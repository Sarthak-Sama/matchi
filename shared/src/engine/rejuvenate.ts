import { addLogLikelihood, effectiveSampleSize } from "./belief.js";
import { bindLikelihood } from "./evidence.js";
import { isHomeWeight, logHomePriorDensity } from "./home-priors.js";
import { logPriorDensity } from "./prior.js";
import { createRng } from "./rng.js";
import { noiseFreeUtilities, utilityMatrix } from "./utility.js";
import {
  BARS_INDEX,
  HOME_OFFSET,
  PARAM_COUNT,
  type AreaContext,
  type Belief,
  type BoundLikelihood,
  type Evidence,
  type LoggedEvidence,
  type Profile,
  type Rng,
  type UtilityMatrix,
} from "./types.js";

const REJUVENATE_ESS_SHARE = 0.25;
const MH_STEPS = 2;
const MH_STEP_SHARE = 0.3;
const HOME_MOVE_SALT = 0x6c0fe175;

type Density = (belief: Belief, i: number) => number;

interface Chain {
  belief: Belief;
  u: Float32Array;
  logLik: Float64Array;
  logPrior: Float64Array;
}

function isHomeEvidence(evidence: Evidence): boolean {
  switch (evidence.type) {
    case "choose_home":
    case "reject_home":
      return true;
    case "direction":
    case "magnitude":
    case "no_preference":
    case "amenity_tradeoff":
      return isHomeWeight(evidence.feature);
    case "compare_importance":
      return isHomeWeight(evidence.more) || isHomeWeight(evidence.less);
    default:
      return false;
  }
}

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
  const sampleCount = belief.n;
  const essBeforeMove = effectiveSampleSize(belief.weights);
  if (sampleCount === 0 || essBeforeMove >= REJUVENATE_ESS_SHARE * sampleCount) {
    return { belief, util };
  }

  const rng = createRng(moveSeed(seed, log.length));
  // Home weights stay put, and no density is added for them, until something is known about homes.
  const homeRng = log.some(isHomeEvidence)
    ? createRng((moveSeed(seed, log.length) ^ HOME_MOVE_SALT) >>> 0)
    : null;
  const density: Density = homeRng
    ? (candidate, i) => logPriorDensity(candidate, i) + logHomePriorDensity(candidate, i)
    : logPriorDensity;
  const step = walkSd(belief).map((sd) => MH_STEP_SHARE * sd);
  const priorLogLik = new Float64Array(sampleCount);
  addLogLikelihood(priorLogLik, prior, log, priorLikelihood ?? bindLikelihood(util, ctx, profile));

  const chain = resample(
    prior,
    util,
    priorLogLik,
    systematicResample(belief.weights, rng.next()),
    essBeforeMove,
    density,
  );
  for (let move = 0; move < MH_STEPS; move++) {
    const { proposal, logJacobian } = proposeMove(
      chain.belief.theta,
      step,
      sampleCount,
      rng,
      homeRng,
    );
    const { archetype, weights, scale, priors, savingMean } = chain.belief;
    const proposed: Belief = {
      n: sampleCount,
      theta: proposal,
      archetype,
      weights,
      scale,
      priors,
      savingMean,
    };
    const proposedUtil = noiseFreeUtilities(proposed, ctx, profile);
    const proposedLogLik = new Float64Array(sampleCount);
    addLogLikelihood(proposedLogLik, proposed, log, bindLikelihood(proposedUtil, ctx, profile));
    acceptMoves(chain, proposed, proposedUtil, proposedLogLik, logJacobian, rng, density);
  }
  return { belief: chain.belief, util: utilityMatrix(chain.u, sampleCount, util.nAreas) };
}

function moveSeed(seed: number, logLength: number): number {
  return (Math.imul(seed ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(logLength + 1, 0x85ebca6b)) >>> 0;
}

function systematicResample(weights: Float64Array, u0: number): Uint32Array {
  const count = weights.length;
  let total = 0;
  for (let i = 0; i < count; i++) total += weights[i]!;
  const picks = new Uint32Array(count);
  let cumulative = weights[0]! / total;
  let source = 0;
  for (let k = 0; k < count; k++) {
    const point = (k + u0) / count;
    while (cumulative < point && source < count - 1) cumulative += weights[++source]! / total;
    picks[k] = source;
  }
  return picks;
}

function resample(
  prior: Belief,
  util: UtilityMatrix,
  logLik: Float64Array,
  picks: Uint32Array,
  essBeforeMove: number,
  density: Density,
): Chain {
  const sampleCount = prior.n;
  const areaCount = util.nAreas;
  const theta = new Float64Array(sampleCount * PARAM_COUNT);
  const archetype = new Uint8Array(sampleCount);
  const u = new Float32Array(sampleCount * areaCount);
  const chainLogLik = new Float64Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const source = picks[i]!;
    const thetaRow = prior.theta.subarray(source * PARAM_COUNT, (source + 1) * PARAM_COUNT);
    theta.set(thetaRow, i * PARAM_COUNT);
    archetype[i] = prior.archetype[source]!;
    u.set(util.u.subarray(source * areaCount, (source + 1) * areaCount), i * areaCount);
    chainLogLik[i] = logLik[source]!;
  }
  const weights = new Float64Array(sampleCount).fill(1 / sampleCount);
  const belief: Belief = {
    n: sampleCount,
    theta,
    archetype,
    weights,
    scale: prior.scale,
    rejuvenated: true,
    essBeforeMove,
    priors: prior.priors,
    savingMean: prior.savingMean,
  };
  const logPrior = new Float64Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) logPrior[i] = density(belief, i);
  return { belief, u, logLik: chainLogLik, logPrior };
}

function walkSd(belief: Belief): number[] {
  const sums = new Float64Array(PARAM_COUNT);
  const squareSums = new Float64Array(PARAM_COUNT);
  let total = 0;
  for (let i = 0; i < belief.n; i++) {
    const weight = belief.weights[i]!;
    total += weight;
    for (let param = 0; param < PARAM_COUNT; param++) {
      const theta = belief.theta[i * PARAM_COUNT + param]!;
      const coordinate = param === BARS_INDEX ? theta : Math.log(Math.abs(theta));
      sums[param] = sums[param]! + weight * coordinate;
      squareSums[param] = squareSums[param]! + weight * coordinate * coordinate;
    }
  }
  return Array.from(sums, (sum, param) => {
    const mean = sum / total;
    return Math.sqrt(Math.max(0, squareSums[param]! / total - mean * mean));
  });
}

function proposeMove(
  theta: Float64Array,
  step: readonly number[],
  sampleCount: number,
  rng: Rng,
  homeRng: Rng | null,
): { proposal: Float64Array; logJacobian: Float64Array } {
  const proposal = new Float64Array(sampleCount * PARAM_COUNT);
  const logJacobian = new Float64Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const row = i * PARAM_COUNT;
    for (let param = 0; param < HOME_OFFSET; param++) {
      const current = theta[row + param]!;
      const logStep = step[param]! * rng.normal();
      if (param === BARS_INDEX) {
        proposal[row + param] = current + logStep;
      } else {
        // The walk is symmetric in log space, not in theta: acceptMoves adds this Jacobian.
        proposal[row + param] = current * Math.exp(logStep);
        logJacobian[i] = logJacobian[i]! + logStep;
      }
    }
    for (let param = HOME_OFFSET; param < PARAM_COUNT; param++) {
      const logStep = homeRng ? step[param]! * homeRng.normal() : 0;
      proposal[row + param] = theta[row + param]! * Math.exp(logStep);
      logJacobian[i] = logJacobian[i]! + logStep;
    }
  }
  return { proposal, logJacobian };
}

function acceptMoves(
  chain: Chain,
  proposed: Belief,
  proposedUtil: UtilityMatrix,
  proposedLogLik: Float64Array,
  logJacobian: Float64Array,
  rng: Rng,
  density: Density,
): void {
  const { theta } = chain.belief;
  const areaCount = proposedUtil.nAreas;
  for (let i = 0; i < proposed.n; i++) {
    const proposedLogPrior = density(proposed, i);
    const logAcceptance =
      proposedLogLik[i]! +
      proposedLogPrior -
      chain.logLik[i]! -
      chain.logPrior[i]! +
      logJacobian[i]!;
    const accepted = Math.log(rng.next()) < logAcceptance;
    if (!accepted) continue;
    const thetaRow = proposed.theta.subarray(i * PARAM_COUNT, (i + 1) * PARAM_COUNT);
    theta.set(thetaRow, i * PARAM_COUNT);
    chain.u.set(proposedUtil.u.subarray(i * areaCount, (i + 1) * areaCount), i * areaCount);
    chain.logLik[i] = proposedLogLik[i]!;
    chain.logPrior[i] = proposedLogPrior;
  }
}
