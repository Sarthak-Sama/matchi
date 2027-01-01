export * from "./config/lifestyle-axes.js";
export * from "./config/scoring.js";
export * from "./contracts/index.js";
export * from "./domain/area-names.js";
export * from "./domain/area-profile.js";
export * from "./domain/geo.js";
export * from "./domain/layout.js";
export * from "./domain/resident-wishes.js";
export * from "./domain/rent.js";
export * from "./domain/stats.js";
export * from "./domain/text-key.js";
export * from "./domain/transit/graph.js";
export * from "./domain/transit/dijkstra.js";
export * from "./config/access.js";
export * from "./engine/types.js";
export * from "./engine/priors.js";
export { createRng } from "./engine/rng.js";
export { createEngine } from "./engine/index.js";
export { DEFAULTS } from "./engine/defaults.js";
export { buildAreaContext } from "./engine/features.js";
export { withAnchors } from "./engine/firm-limits.js";
export { noisyUtilities } from "./engine/utility.js";
export {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./engine/synthetic-fixtures.js";
export {
  HOME_WEIGHT_SHARE,
  HOME_WEIGHT_SIGMA,
  SAVING_MEAN,
  SAVING_MEAN_CHEAP,
} from "./engine/home-priors.js";
export { homeValue } from "./engine/home-kernels.js";
export { AFFLUENCE_SIGMA, APPETITE_SIGMA, C_T_SIGMA, samplePrior } from "./engine/prior.js";
export {
  homeProposal,
  homeSessionPosterior,
  moveProposal,
  proposalStats,
  sessionPosterior,
  simulateExactSession,
  simulateHomeChoices,
} from "./engine/fit.js";
export type {
  FitSession,
  HomeChoice,
  HomeFitSession,
  HomeProposal,
  MovedProposal,
  ProposalStats,
  SessionPosterior,
} from "./engine/fit.js";
export * from "./domain/stay-cost.js";
export { buildCatalog, patchCatalog, type CatalogInput } from "./engine/homes/inventory.js";
export { isRoomGone } from "./engine/homes/screen.js";
export { fitRent, predictedLog, type RentFit } from "./engine/homes/rent-fit.js";
export {
  taughtScore,
  taughtWordAccuracy,
  teachWord,
  type TaughtWord,
} from "./engine/homes/taste.js";
export * from "./homes/index.js";
