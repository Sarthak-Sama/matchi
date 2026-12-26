import { normalCdfAbramowitzStegun } from "../firm-limits.js";
import { createRng } from "../rng.js";
import { keySeed } from "../utility.js";

const TABLE_SIZE = 1 << 16;
const TABLE_MASK = TABLE_SIZE - 1;
const TABLE_SEED = 0x3c6ef372;

interface Tables {
  normals: Float32Array;
  uniforms: Float32Array;
}
let tables: Tables | null = null;

function noiseTables(): Tables {
  if (!tables) {
    const rng = createRng(TABLE_SEED);
    tables = {
      normals: Float32Array.from({ length: TABLE_SIZE }, () => rng.normal()),
      uniforms: Float32Array.from({ length: TABLE_SIZE }, () => rng.next()),
    };
  }
  return tables;
}

// One draw per particle for one uncertainty of one home. The key alone decides where the stream
// starts and how it steps, so other homes coming or going never change a draw.
export interface Stream {
  values: Float32Array;
  start: number;
  step: number;
}

export const drawAt = (stream: Stream, i: number): number =>
  stream.values[(stream.start + i * stream.step) & TABLE_MASK]!;

function streamOf(values: Float32Array, seed: number, salt: number, key: string): Stream {
  return {
    values,
    start: keySeed(seed, salt, key) & TABLE_MASK,
    step: ((keySeed(seed, ~salt, key) >>> 8) & TABLE_MASK) | 1,
  };
}

export const normalStream = (seed: number, salt: number, key: string): Stream =>
  streamOf(noiseTables().normals, seed, salt, key);
export const uniformStream = (seed: number, salt: number, key: string): Stream =>
  streamOf(noiseTables().uniforms, seed, salt, key);

export const SALT = {
  fees: 0x51ab7e01,
  gone: 0x51ab7e02,
  miss: 0x51ab7e03,
  taste: 0x51ab7e04,
  condition: 0x51ab7e05,
  commute: 0x51ab7e06,
  anchor: 0x51ab7e07,
  price: 0x51ab7e08,
} as const;

const CDF_LIMIT = 6;
const CDF_STEPS = 256;
const cdfTable = Float64Array.from({ length: 2 * CDF_LIMIT * CDF_STEPS + 2 }, (_, i) =>
  normalCdfAbramowitzStegun(i / CDF_STEPS - CDF_LIMIT),
);

// Read from a table: it runs a few million times per answer. Off by less than 0.000003.
export function normalCdf(x: number): number {
  if (x <= -CDF_LIMIT) return 0;
  if (x >= CDF_LIMIT) return 1;
  const at = (x + CDF_LIMIT) * CDF_STEPS;
  const low = Math.floor(at);
  const from = cdfTable[low]!;
  return from + (at - low) * (cdfTable[low + 1]! - from);
}

// The log spread of a positive amount with this mean and variance.
export const logSpread = (mean: number, variance: number): number =>
  mean > 0 ? Math.sqrt(Math.log(1 + variance / (mean * mean))) : 0;

export function pAmountWithin(mean: number, variance: number, limit: number): number {
  if (!(mean > 0)) return limit >= 0 ? 1 : 0;
  if (!(limit > 0)) return 0;
  const s = logSpread(mean, variance);
  return s > 0 ? normalCdf((Math.log(limit / mean) + (s * s) / 2) / s) : Number(mean <= limit);
}

// How likely the home is no longer there, from how often its source is right and how old the news is.
export function pGone(stillFree: number, tauDays: number, daysSince: number): number {
  const kept = tauDays > 0 ? Math.exp(-Math.max(0, daysSince) / tauDays) : 1;
  return 1 - stillFree * kept;
}
