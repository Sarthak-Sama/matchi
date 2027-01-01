import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { HomeActionsSchema, HomeScreensSchema } from "@tokyo/shared";
import type {
  AnchorTimes,
  Evidence,
  FitSession,
  FittedPriors,
  HomeFitSession,
  Profile,
} from "@tokyo/shared";
import type { Pool } from "pg";

import { loadLocalFeatureStore } from "./eval/api-modules.js";
import { fitHomeWeights, type FitOptions, type HomeFitReport } from "./fit-priors/em.js";
import {
  FIT_SAMPLES,
  fitFromSessions,
  homeChoices,
  homePosteriorsFor,
  readPriorsFile,
} from "./fit-priors/sessions.js";
import { parseFlagValue, runIfMain } from "./lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "./lib/db.js";

interface OutcomeRow {
  profile: Profile;
  evidence: Evidence[];
  shortlist: string[];
  final_pick: string | null;
  anchor_times: Record<string, (number | null)[]>;
  data_release: string | null;
  home_shown: unknown;
  home_actions: unknown;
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

const HOME_RESULTS: Record<HomeFitReport["result"], (report: HomeFitReport) => string> = {
  too_few_sessions: ({ sessions, needed }) =>
    `Homes: ${sessions} sessions with a usable choice, ${needed} needed. The weights stay as they are.`,
  predicts_no_better: () =>
    "Homes: refused. The new weights don't clearly predict held-out choices better than the current ones.",
  nothing_identified: () => "Homes: the choices don't pin down any weight. They stay as they are.",
  learned: ({ heldOut }) =>
    `Homes: learned. ${heldOut!.sessions} held-out sessions are ${Math.exp(heldOut!.gain).toFixed(2)} times as likely, on average.`,
};

function toHomeSession(row: OutcomeRow): HomeFitSession | null {
  const screens = HomeScreensSchema.safeParse(row.home_shown);
  const actions = HomeActionsSchema.safeParse(row.home_actions);
  if (!screens.success || !actions.success) return null;
  const choices = homeChoices(screens.data, actions.data, row.final_pick);
  if (choices.length === 0) return null;
  return { profile: row.profile, evidence: row.evidence, choices };
}

interface Loaded {
  areaSessions: FitSession[];
  homeSessions: HomeFitSession[];
}

async function loadSessions(pool: Pool, release: string | null): Promise<Loaded> {
  const { rows } = await pool.query<OutcomeRow>(
    `SELECT profile, evidence, shortlist, final_pick, anchor_times, data_release, home_shown,
       home_actions
     FROM public.session_outcomes WHERE consent ORDER BY session_id`,
  );
  const current = rows.filter((row) => row.data_release === release);
  console.log(
    `${rows.length} consented outcomes, ${current.length} from the current data release (${rows.length - current.length} skipped: other release).`,
  );
  // A home's numbers are kept with the choice, so homes need no particular release.
  return {
    areaSessions: current.map(toFitSession),
    homeSessions: rows.flatMap((row) => toHomeSession(row) ?? []),
  };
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

// What the API uses today, unless another file is named.
function currentPriors(argv: readonly string[]): FittedPriors | undefined {
  const path = parseFlagValue(argv, "--base") ?? process.env["FITTED_PRIORS_PATH"];
  return path ? readPriorsFile(path) : undefined;
}

async function main(argv: readonly string[]): Promise<void> {
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  const now = new Date();
  const basePath = parseFlagValue(argv, "--base");
  const options: Partial<FitOptions> = {
    ...numberOptions(argv),
    ...(basePath ? { base: readPriorsFile(basePath) } : {}),
    version: now.toISOString().slice(0, 16).replace(":", ""),
  };
  const current = currentPriors(argv);
  const samples = Number(parseFlagValue(argv, "--samples") ?? FIT_SAMPLES);

  const { areas, homes } = await withPool(async (pool) => {
    const store = await loadLocalFeatureStore(pool);
    const { areaSessions, homeSessions } = await loadSessions(pool, store.release);
    const homeOptions = { ...options, ...(current ? { base: current } : {}) };
    const sample = homePosteriorsFor(store.params, homeSessions, current);
    return {
      areas: fitFromSessions(store.areas, store.params, areaSessions, options, samples),
      homes: fitHomeWeights(sample.proposals, sample.posteriors, homeOptions),
    };
  });

  const { mix, scaleShift } = areas.priors.fitted ? areas.priors : (current ?? areas.priors);
  const homeShift = homes.homeShift ?? current?.homeShift;
  const priors: FittedPriors = {
    ...areas.priors,
    mix,
    scaleShift,
    ...(homeShift ? { homeShift } : {}),
    version: options.version!,
    fitted: areas.priors.fitted || homes.homeShift !== null,
    source: "session-fit",
    fittedAt: now.toISOString(),
    info: { ...areas.priors.info, homes: homes.report },
  };

  console.log(
    JSON.stringify(
      {
        fitted: priors.fitted,
        version: priors.version,
        report: areas.report,
        mix,
        scaleShift,
        homes: homes.report,
        homeShift: homeShift ?? null,
      },
      null,
      2,
    ),
  );
  console.log(HOME_RESULTS[homes.report.result](homes.report));
  if (!areas.priors.fitted) console.log("Areas: below the sample gate, so they stay as they are.");
  if (!priors.fitted) {
    console.log("Nothing was learned, so no file is written and nothing changes.");
    return;
  }
  if (argv.includes("--dry-run")) return;
  const out = resolve(parseFlagValue(argv, "--out") ?? `data/fitted-priors-${priors.version}.json`);
  mkdirSync(dirname(out), { recursive: true });
  // Never over an earlier set: going back means naming its file again.
  writeFileSync(out, JSON.stringify(priors, null, 2) + "\n", { flag: "wx" });
  console.log(
    `Wrote ${out}. Set FITTED_PRIORS_PATH to it to use it, or to an earlier file to go back.`,
  );
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
