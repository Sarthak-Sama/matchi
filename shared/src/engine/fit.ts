import { ARCHETYPE_TIME_MULTIPLIER } from "./archetype-priors.js";
import { effectiveSampleSize, replay } from "./belief.js";
import { bindLikelihood, evidenceAreas } from "./evidence.js";
import { buildAreaContext, hasTimes, profileLayoutSqm } from "./features.js";
import { withAnchors } from "./firm-limits.js";
import { homeValue } from "./home-kernels.js";
import {
  HARDLY_MATTERS_PROB,
  HARDLY_MATTERS_SHARE,
  HOME_WEIGHT_SIGMA,
  SAVING_MEAN_CHEAP,
  savingMeanSaid,
  usualHomeWeight,
} from "./home-priors.js";
import { C_T_DIVISOR, categorical, samplePrior } from "./prior.js";
import { layoutClassOf, type FittedPriors, type LayoutClass } from "./priors.js";
import { createRng } from "./rng.js";
import {
  AFFLUENCE_INDEX,
  APPETITE_INDEX,
  ARCHETYPES,
  C_T_INDEX,
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  HOME_FEATURE_KEYS,
  HOME_OFFSET,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  ProfileSchema,
  RejectReasonSchema,
  SAVING_INDEX,
  SOURCE_EPSILON,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type Belief,
  type BoundLikelihood,
  type Evidence,
  type HomeVector,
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

export type HomeChoice = Extract<Evidence, { type: "choose_home" | "reject_home" }>;

export interface HomeFitSession {
  profile: Profile;
  // Everything they said, for how much saving matters to them.
  evidence: readonly Evidence[];
  // Each made from every home then on screen.
  choices: readonly HomeChoice[];
}

// People drawn with a budget of 1: every weight grows with the budget, so one draw serves them all.
export interface HomeProposal {
  n: number;
  // How far each one's home weights lie from the usual ones, as a log: n rows, a column a weight.
  offsets: Float64Array;
  // The same people, given how much saving is said to matter.
  people(savingMean?: number): Belief;
}

export function homeProposal(n: number, seed: number, base: FittedPriors): HomeProposal {
  const known = new Map<number | undefined, Belief>();
  const people = (savingMean?: number): Belief => {
    const drawn = known.get(savingMean) ?? samplePrior(1, seed, { n, fitted: base, savingMean });
    known.set(savingMean, drawn);
    return drawn;
  };
  const { theta } = people();
  const usual = HOME_FEATURE_KEYS.map((key) => usualHomeWeight(key, 1, base.homeShift));
  const width = usual.length;
  const offsets = new Float64Array(n * width);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < width; j++) {
      offsets[i * width + j] = Math.log(theta[i * PARAM_COUNT + HOME_OFFSET + j]! / usual[j]!);
    }
  }
  return { n, offsets, people };
}

// The engine's own noise of a choice (evidence.ts), as a share of the budget.
const BETA_SHARE = 0.04;
const SLIP = SOURCE_EPSILON.tap;
const VARIANCE = HOME_WEIGHT_SIGMA * HOME_WEIGHT_SIGMA;
const HARDLY_LOG = Math.log(HARDLY_MATTERS_SHARE);

const bump = (distance: number): number => Math.exp((-distance * distance) / (2 * VARIANCE));

export interface MovedProposal {
  // How much likelier each sampled person is once the usual weights have moved.
  density: Float64Array;
  // Where the centre of each of their weights then most likely is: n rows, a column a weight.
  centre: Float64Array;
}

export function moveProposal(
  { n, offsets }: HomeProposal,
  shift: readonly number[],
): MovedProposal {
  const width = shift.length;
  // Read once: these loops run hundreds of millions of times.
  const hardlyProb = HARDLY_MATTERS_PROB;
  const matterProb = 1 - hardlyProb;
  const density = new Float64Array(n).fill(1);
  const centre = new Float64Array(n * width);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < width; j++) {
      const offset = offsets[i * width + j]!;
      const matters = matterProb * bump(offset - shift[j]!);
      const hardly = hardlyProb * bump(offset - HARDLY_LOG - shift[j]!);
      const before = matterProb * bump(offset) + hardlyProb * bump(offset - HARDLY_LOG);
      density[i]! *= (matters + hardly) / before;
      centre[i * width + j] = offset - (hardly / (matters + hardly)) * HARDLY_LOG;
    }
  }
  return { density, centre };
}

function perBudget(home: HomeVector, budget: number): HomeVector {
  return {
    ...home,
    savedYen: home.savedYen / budget,
    overBudgetYen: home.overBudgetYen / budget,
    onceYen: home.onceYen / budget,
    oddYen: home.oddYen / budget,
  };
}

function choiceAtBudgetOne(choice: HomeChoice, budget: number): HomeChoice {
  const each = (homes: readonly HomeVector[]) => homes.map((home) => perBudget(home, budget));
  return choice.type === "choose_home"
    ? { ...choice, chosen: perBudget(choice.chosen, budget), over: each(choice.over) }
    : { ...choice, home: perBudget(choice.home, budget), set: each(choice.set) };
}

// chooseHome for whole screens and many people. homeValue is a sum of weight times number, so the
// numbers are laid out once.
function chooseFromScreen(
  { chosen, over }: Extract<HomeChoice, { type: "choose_home" }>,
  { n, theta }: Belief,
  beta: number,
  out: Float64Array,
): void {
  const homes = [chosen, ...over];
  const numbers = new Float64Array(homes.length * PARAM_COUNT);
  homes.forEach((home, h) => {
    const row = h * PARAM_COUNT;
    numbers[row + C_T_INDEX] = -home.hours;
    numbers[row + LAMBDA_B_INDEX] = -home.overBudgetYen;
    numbers[row + SAVING_INDEX] = home.savedYen;
    numbers[row + DISCOUNT_INDEX] = home.oddYen;
    FEATURE_KEYS.forEach((_, j) => (numbers[row + FEATURE_OFFSET + j] = home.sat[j]!));
    HOME_FEATURE_KEYS.forEach((_, j) => {
      numbers[row + HOME_OFFSET + j] = home.sat[FEATURE_KEYS.length + j]!;
    });
  });
  const [width, timeCost, capFactor] = [PARAM_COUNT, C_T_INDEX, GAMMA_INDEX];
  const once = Float64Array.from(homes, (home) => home.onceYen);
  const overCap = Float64Array.from(homes, (home) => home.overCapHours);
  const values = new Float64Array(homes.length);
  for (let i = 0; i < n; i++) {
    const person = i * width;
    const capCost = theta[person + timeCost]! * theta[person + capFactor]!;
    let max = -Infinity;
    for (let h = 0; h < values.length; h++) {
      const row = h * width;
      let value = -once[h]! - capCost * overCap[h]!;
      for (let p = 0; p < width; p++) value += theta[person + p]! * numbers[row + p]!;
      values[h] = value;
      if (value > max) max = value;
    }
    let sum = 0;
    for (let h = 0; h < values.length; h++) sum += Math.exp((values[h]! - max) / beta);
    out[i] = Math.exp((values[0]! - max) / beta) / sum;
  }
}

function answersTo(choice: Evidence): number {
  if (choice.type === "choose_home") return 1 + choice.over.length;
  const refuseOrNot = 2;
  const hasReason = choice.type === "reject_home" && choice.reason !== undefined;
  return hasReason ? refuseOrNot * RejectReasonSchema.options.length : refuseOrNot;
}

// Null without a budget, which every amount is read against, or without a choice.
export function homeSessionPosterior(
  params: ModelParams,
  session: HomeFitSession,
  proposal: HomeProposal,
): { weights: Float32Array; ess: number } | null {
  const parsed = ProfileSchema.safeParse(session.profile);
  if (!parsed.success || !parsed.data.budget || session.choices.length === 0) return null;
  const budget = parsed.data.budget.value;
  const profile = { ...parsed.data, anchors: [], budget: { value: 1, firm: false } };
  const people = proposal.people(
    profile.home?.asCheapAsPossible ? SAVING_MEAN_CHEAP : savingMeanSaid(session.evidence),
  );
  // The numbers of the homes already hold their areas, so none are needed here.
  const ctx = buildAreaContext([], handSetParams(params), profile, {});
  const kernel = bindLikelihood(noiseFreeUtilities(people, ctx, profile), ctx, profile);
  const beta = (params.betaShare ?? BETA_SHARE) * people.scale;
  const log = session.choices.map((choice, i) => ({
    ...choiceAtBudgetOne(choice, budget),
    id: `e${String(i + 1).padStart(4, "0")}`,
  }));
  // A slip can land on any answer, so its chance is shared between them. Counted whole for each of
  // twenty homes, as the engine may for a handful, it would drown the choice.
  const { weights } = replay(
    people,
    log,
    (item, belief, out) => {
      if (item.type === "choose_home") chooseFromScreen(item, belief, beta, out);
      else kernel(item, belief, out);
      const slip = SLIP / answersTo(item);
      for (let i = 0; i < belief.n; i++) out[i] = (1 - SLIP) * out[i]! + slip;
    },
    0,
  );
  return { weights: Float32Array.from(weights), ess: effectiveSampleSize(weights) };
}

// A person who takes the best home left on each screen, as the engine believes people do.
export function simulateHomeChoices(
  person: { theta: Float64Array; scale: number },
  screens: readonly (readonly HomeVector[])[],
  betaShare: number,
  seed: number,
): HomeChoice[] {
  const rng = createRng(seed);
  return screens.map((homes) => {
    const noisy = homes.map((home) => {
      const gumbel = -Math.log(-Math.log(rng.next()));
      return homeValue(person.theta, 0, home) + betaShare * person.scale * gumbel;
    });
    const slips = rng.next() < SLIP;
    const best = slips ? rng.int(homes.length) : noisy.indexOf(Math.max(...noisy));
    return {
      type: "choose_home",
      chosen: homes[best]!,
      over: homes.filter((_, i) => i !== best),
      strength: "normal",
      source: "tap",
    };
  });
}
