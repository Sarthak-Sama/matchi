export * from "./config/lifestyle-axes.js";
export * from "./config/scoring.js";
export * from "./contracts/index.js";
export * from "./domain/area-profile.js";
export * from "./domain/geo.js";
export * from "./domain/rent.js";
export * from "./domain/stats.js";
export * from "./domain/text-key.js";
export * from "./domain/transit/graph.js";
export * from "./domain/transit/dijkstra.js";
export * from "./config/access.js";
export * from "./engine/types.js";
export * from "./engine/priors.js";
export { createRng } from "./engine/rng.js";
export { createEngine, DEFAULTS } from "./engine/index.js";
export { buildAreaContext, withAnchors } from "./engine/features.js";
export { noisyUtilities } from "./engine/recommend.js";
export {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./engine/synthetic-fixtures.js";
export { AFFLUENCE_SIGMA, APPETITE_SIGMA, C_T_SIGMA, samplePrior } from "./engine/belief.js";
export { proposalStats, sessionPosterior, simulateExactSession } from "./engine/fit.js";
export type { FitSession, ProposalStats, SessionPosterior } from "./engine/fit.js";
