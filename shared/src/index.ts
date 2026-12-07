export * from "./config/lifestyle-axes.js";
export * from "./config/scoring.js";
export * from "./contracts/index.js";
export * from "./domain/geo.js";
export * from "./domain/rent.js";
export * from "./domain/stats.js";
export * from "./domain/text-key.js";
export * from "./domain/transit/graph.js";
export * from "./domain/transit/dijkstra.js";
export * from "./config/access.js";
export * from "./engine/types.js";
export { createRng } from "./engine/rng.js";
export { createEngine, DEFAULTS } from "./engine/index.js";
// The simulation values areas for a hidden person with the engine's own area model, rent and travel-time noise included.
export { buildAreaContext } from "./engine/features.js";
// The API drops refused anchors with the same rule the engine uses.
export { withAnchors } from "./engine/features.js";
export { noisyUtilities } from "./engine/recommend.js";
// SYNTHETIC test fixtures (seeded, not real data), shared by the engine tests and the simulation.
export {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./engine/synthetic-fixtures.js";
// R15: priors fitted from labelled sessions (schema, the hand-set values they shrink toward, and the posterior the fit reads).
export * from "./engine/priors.js";
export {
  HAND_SET_PRIORS,
  ARCHETYPE_PRIOR_BY_LAYOUT,
  AFFLUENCE_SIGMA,
  APPETITE_SIGMA,
  C_T_SIGMA,
  samplePrior,
} from "./engine/belief.js";
export { proposalStats, sessionPosterior, simulateExactSession } from "./engine/fit.js";
export type { FitSession, ProposalStats, SessionPosterior } from "./engine/fit.js";
