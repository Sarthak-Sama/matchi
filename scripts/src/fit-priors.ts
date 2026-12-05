// R15: fits the engine's archetype mix and scale priors from consented session
// outcomes (public.session_outcomes) and writes a versioned priors file.
// Shrinks toward the hand-set priors; with fewer than --min-sessions usable
// sessions the file holds the hand-set priors with fitted: false, which the API
// ignores. The API loads the file when FITTED_PRIORS_PATH names it.
//
// Usage (from the repo root; the LOCAL database only, never through a script that loads .env):
//   DATABASE_URL=<local tokyo db> npx tsx scripts/src/fit-priors.ts [--out data/fitted-priors.json]
//        [--min-sessions 500] [--samples 3000] [--mix-pseudo 40] [--shift-pseudo 100] [--base data/public-priors.json]
// --base PATH shrinks toward a public-statistics file (pnpm derive:public-priors) instead of the hand-set priors; below the gate the output is that file.
// Flags: --out PATH (default data/fitted-priors.json)   --dry-run (print, write nothing)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { proposalStats, sessionPosterior, usableFittedPriors } from '@tokyo/shared';
import type { AnchorTimes, AreaFeatures, Evidence, FitSession, FittedPriors, ModelParams, ProposalStats, Profile } from '@tokyo/shared';

import { assertLocalDatabaseUrl } from './eval/simulate.js';
import { fitPriors, type FitOptions, type FitReport, type SessionPosteriorInBlock } from './fit-priors/em.js';

export const FIT_SEED = 20261205;
export const FIT_SAMPLES = 3000;
/**
 * Sessions are replayed on FIT_BLOCKS independent sets of prior samples (a
 * session uses set index mod FIT_BLOCKS). One shared set would let the fit chase
 * the noise of that set: a reweighting of 3,000 fixed samples can favour the few
 * that happen to explain many sessions at once.
 */
export const FIT_BLOCKS = 40;

export const fitBlocks = (samples = FIT_SAMPLES): ProposalStats[] => Array.from({ length: FIT_BLOCKS }, (_, b) => proposalStats(samples, FIT_SEED + b));

/** Replays every session on its sample set. Null entries are sessions that cannot be replayed on these areas. */
export function posteriorsFor(areas: readonly AreaFeatures[], params: ModelParams, sessions: readonly FitSession[], samples = FIT_SAMPLES): (SessionPosteriorInBlock | null)[] {
  return sessions.map((s, i) => {
    const block = i % FIT_BLOCKS;
    const p = sessionPosterior(areas, params, s, samples, FIT_SEED + block);
    return p === null ? null : { ...p, block };
  });
}

/** Replays every session on the shared samples and fits. Sessions that cannot be replayed on these areas are counted, not fitted. */
export function fitFromSessions(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  sessions: readonly FitSession[],
  options: Partial<FitOptions> = {},
  samples = FIT_SAMPLES,
): { priors: FittedPriors; report: FitReport & { unreplayable: number } } {
  const all = posteriorsFor(areas, params, sessions, samples);
  const posteriors = all.filter((p): p is SessionPosteriorInBlock => p !== null);
  const unreplayable = all.length - posteriors.length;
  const { priors, report } = fitPriors(fitBlocks(samples), posteriors, options);
  priors.info = { ...priors.info, unreplayable };
  return { priors, report: { ...report, unreplayable } };
}

interface OutcomeRow {
  profile: Profile;
  evidence: Evidence[];
  shortlist: string[];
  final_pick: string | null;
  anchor_times: Record<string, (number | null)[]>;
  data_release: string | null;
}

const decodeTimes = (raw: Record<string, (number | null)[]>): AnchorTimes =>
  Object.fromEntries(Object.entries(raw).map(([id, v]) => [id, v.map((x) => (x === null ? NaN : x))]));

function arg(name: string, argv: readonly string[]): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv: readonly string[]): Promise<void> {
  const url = assertLocalDatabaseUrl(process.env['DATABASE_URL']);
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: url });
  const api = (file: string): string => fileURLToPath(new URL(`../../api/src/${file}`, import.meta.url));
  const { loadFeatureStore } = (await import(/* @vite-ignore */ api('agent/feature-store.ts'))) as {
    loadFeatureStore: (p: unknown) => Promise<{ areas: AreaFeatures[]; params: ModelParams; release: string | null }>;
  };
  try {
    const store = await loadFeatureStore(pool);
    const { rows } = await pool.query<OutcomeRow>(
      `SELECT profile, evidence, shortlist, final_pick, anchor_times, data_release FROM public.session_outcomes WHERE consent`,
    );
    const current = rows.filter((r) => r.data_release === store.release);
    const sessions: FitSession[] = current.map((r) => ({
      profile: r.profile,
      evidence: r.evidence,
      anchorTimes: decodeTimes(r.anchor_times),
      ...(r.final_pick !== null && r.shortlist.length >= 2 ? { shortlist: r.shortlist, finalPick: r.final_pick } : {}),
    }));
    console.log(`${rows.length} consented outcomes, ${current.length} from the current data release (${rows.length - current.length} skipped: other release).`);
    const options: Partial<FitOptions> = {
      ...(arg('--min-sessions', argv) ? { minSessions: Number(arg('--min-sessions', argv)) } : {}),
      ...(arg('--mix-pseudo', argv) ? { mixPseudoCount: Number(arg('--mix-pseudo', argv)) } : {}),
      ...(arg('--shift-pseudo', argv) ? { shiftPseudoCount: Number(arg('--shift-pseudo', argv)) } : {}),
    };
    const basePath = arg('--base', argv);
    if (basePath) {
      const base = usableFittedPriors(JSON.parse(readFileSync(resolve(basePath), 'utf8')));
      if (!base) throw new Error(`${basePath} is not a usable priors file`);
      options.base = base;
    }
    const { priors, report } = fitFromSessions(store.areas, store.params, sessions, { ...options, version: new Date().toISOString().slice(0, 10) }, Number(arg('--samples', argv) ?? FIT_SAMPLES));
    priors.fittedAt = new Date().toISOString();
    console.log(JSON.stringify({ fitted: priors.fitted, version: priors.version, report, mix: priors.mix, scaleShift: priors.scaleShift }, null, 2));
    if (!priors.fitted) console.log('Below the sample gate: the file holds the hand-set priors and the API ignores it.');
    if (!argv.includes('--dry-run')) {
      const out = resolve(arg('--out', argv) ?? 'data/fitted-priors.json');
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify(priors, null, 2) + '\n');
      console.log(`Wrote ${out}`);
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
