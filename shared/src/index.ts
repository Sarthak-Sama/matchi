export * from "./config/lifestyle-axes.js";
export * from "./config/scoring.js";
export * from "./contracts/index.js";
export * from "./domain/geo.js";
export * from "./domain/rent.js";
export * from "./domain/transit/graph.js";
export * from "./domain/transit/dijkstra.js";
export * from "./config/access.js";
export * from './engine/types.js';
export { createRng } from './engine/rng.js';
export { createEngine, DEFAULTS } from './engine/index.js';
// The simulation values areas for a hidden person with the engine's own area model, rent and travel-time noise included.
export { buildAreaContext, sizeFactor } from './engine/features.js';
// The API drops refused anchors with the same rule the engine uses.
export { withAnchors } from './engine/features.js';
export { noisyUtilities } from './engine/recommend.js';
// SYNTHETIC test fixtures (seeded, not real data), shared by the engine tests and the simulation.
export { SYNTHETIC_PARAMS, syntheticAreas, syntheticProfile, syntheticTimes } from './engine/synthetic-fixtures.js';
