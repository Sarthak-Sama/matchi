// Fits the engine's archetype mix and scale priors from consented session outcomes
// (public.session_outcomes) and writes a priors file. The fit shrinks toward the hand-set priors,
// or toward the public-statistics file given by --base. Below --min-sessions the file holds the
// base priors with fitted: false, which the API ignores.
// Local database only; run it from the repo root with `npx tsx scripts/src/fit-priors.ts`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type { AnchorTimes, Evidence, FitSession, Profile } from "@tokyo/shared";
import type { Pool } from "pg";

import { loadLocalFeatureStore } from "./eval/api-modules.js";
import type { FitOptions } from "./fit-priors/em.js";
import { FIT_SAMPLES, fitFromSessions, readPriorsFile } from "./fit-priors/sessions.js";
import { parseFlagValue, runIfMain } from "./lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "./lib/db.js";

interface OutcomeRow {
  profile: Profile;
  evidence: Evidence[];
  shortlist: string[];
  final_pick: string | null;
  anchor_times: Record<string, (number | null)[]>;
  data_release: string | null;
}

const decodeTimes = (raw: Record<string, (number | null)[]>): AnchorTimes =>
  Object.fromEntries(
    Object.entries(raw).map(([id, minutes]) => [id, minutes.map((x) => (x === null ? NaN : x))]),
  );

function toFitSession(row: OutcomeRow): FitSession {
  const { final_pick: finalPick } = row;
  const hasPick = finalPick !== null && row.shortlist.length >= 2;
  return {
    profile: row.profile,
    evidence: row.evidence,
    anchorTimes: decodeTimes(row.anchor_times),
    ...(hasPick ? { shortlist: row.shortlist, finalPick } : {}),
  };
}

async function loadSessions(pool: Pool, release: string | null): Promise<FitSession[]> {
  const { rows } = await pool.query<OutcomeRow>(
    `SELECT profile, evidence, shortlist, final_pick, anchor_times, data_release FROM public.session_outcomes WHERE consent`,
  );
  const current = rows.filter((row) => row.data_release === release);
  console.log(
    `${rows.length} consented outcomes, ${current.length} from the current data release (${rows.length - current.length} skipped: other release).`,
  );
  return current.map(toFitSession);
}

function numberFlag(argv: readonly string[], flag: string): number | undefined {
  const raw = parseFlagValue(argv, flag);
  return raw === undefined ? undefined : Number(raw);
}

function numberOptions(argv: readonly string[]): Partial<FitOptions> {
  const options: Partial<FitOptions> = {};
  const minSessions = numberFlag(argv, "--min-sessions");
  if (minSessions !== undefined) options.minSessions = minSessions;
  const mixPseudoCount = numberFlag(argv, "--mix-pseudo");
  if (mixPseudoCount !== undefined) options.mixPseudoCount = mixPseudoCount;
  const shiftPseudoCount = numberFlag(argv, "--shift-pseudo");
  if (shiftPseudoCount !== undefined) options.shiftPseudoCount = shiftPseudoCount;
  return options;
}

async function main(argv: readonly string[]): Promise<void> {
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  const now = new Date();
  const basePath = parseFlagValue(argv, "--base");
  const options: Partial<FitOptions> = {
    ...numberOptions(argv),
    ...(basePath ? { base: readPriorsFile(basePath) } : {}),
    version: now.toISOString().slice(0, 10),
  };
  const samples = Number(parseFlagValue(argv, "--samples") ?? FIT_SAMPLES);

  const fit = await withPool(async (pool) => {
    const store = await loadLocalFeatureStore(pool);
    const sessions = await loadSessions(pool, store.release);
    return fitFromSessions(store.areas, store.params, sessions, options, samples);
  });
  const priors = { ...fit.priors, fittedAt: now.toISOString() };

  console.log(
    JSON.stringify(
      {
        fitted: priors.fitted,
        version: priors.version,
        report: fit.report,
        mix: priors.mix,
        scaleShift: priors.scaleShift,
      },
      null,
      2,
    ),
  );
  if (!priors.fitted) {
    console.log(
      "Below the sample gate: the file holds the hand-set priors and the API ignores it.",
    );
  }
  if (!argv.includes("--dry-run")) {
    const out = resolve(parseFlagValue(argv, "--out") ?? "data/fitted-priors.json");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(priors, null, 2) + "\n");
    console.log(`Wrote ${out}`);
  }
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
