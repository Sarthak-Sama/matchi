import type { FeePrior } from "@tokyo/shared";
import { inTransaction } from "@tokyo/shared/server";
import type { Pool } from "pg";

// A kind of home keeps its guesses until this many of its rooms state the fee.
const MIN_ROOMS = 200;
// Every site counts at most once towards its kind, however many rooms it has, and the guess counts
// as much as two sites. One big operator's habits are not the market's.
const GUESS_WEIGHT = 2;
// How many rooms a site needs before its own fees count as much as those of its kind.
const SITE_ROOMS = 20;
const MIN_SITE_ROOMS = 10;
const SIGMA_RANGE = [0.05, 1] as const;

export type Guess = Pick<FeePrior, "pZero" | "medianYen" | "medianRentMonths" | "sigma">;
type Key = Pick<FeePrior, "homeType" | "fee">;

// What the rooms of one site state about one fee.
export interface StatedFee extends Key {
  sourceId: string;
  rentYen: number;
  // Zero is "no such fee". A fee nobody stated is not here at all.
  yen: number;
}

export type SitePrior = FeePrior & { sourceId: string };

interface Shape {
  pZero: number;
  // Of the yen, or of the months of rent, whichever the guess is given in.
  logMedian: number;
  sigma: number;
}

interface Weighed extends Shape {
  weight: number;
  // Rooms that charge the fee say how much it is; the others only that it may be nothing.
  sizeWeight: number;
}

const shapeOf = (guess: Guess): Shape => ({
  pZero: guess.pZero,
  logMedian: Math.log(guess.medianYen ?? guess.medianRentMonths!),
  sigma: guess.sigma,
});

function priorFrom(key: Key, guess: Guess, shape: Shape, n: number): FeePrior {
  const size = Math.exp(shape.logMedian);
  return {
    homeType: key.homeType,
    fee: key.fee,
    pZero: shape.pZero,
    medianYen: guess.medianYen === null ? null : Math.round(size),
    medianRentMonths: guess.medianYen === null ? size : null,
    sigma: Math.min(SIGMA_RANGE[1], Math.max(SIGMA_RANGE[0], shape.sigma)),
    n,
  };
}

const share = (rooms: number): number => rooms / (rooms + SITE_ROOMS);

function statedShape(stated: readonly StatedFee[], guess: Guess): Weighed {
  const logs = stated
    .filter(({ yen }) => yen > 0)
    .map(({ yen, rentYen }) => Math.log(guess.medianYen === null ? yen / rentYen : yen));
  // The middle of the logs, not the middle fee: many small fees below a round one would otherwise
  // make the expected cost too high.
  const logMedian = logs.reduce((sum, log) => sum + log, 0) / Math.max(1, logs.length);
  const squares = logs.reduce((sum, log) => sum + (log - logMedian) ** 2, 0);
  return {
    pZero: 1 - logs.length / stated.length,
    logMedian,
    sigma: logs.length > 0 ? Math.sqrt(squares / logs.length) : 0,
    weight: share(stated.length),
    sizeWeight: share(logs.length),
  };
}

function blended(parts: readonly Weighed[]): Shape {
  const mean = (weightOf: (part: Weighed) => number, valueOf: (part: Weighed) => number): number =>
    parts.reduce((sum, part) => sum + weightOf(part) * valueOf(part), 0) /
    parts.reduce((sum, part) => sum + weightOf(part), 0);
  const size = (part: Weighed): number => part.sizeWeight;
  const logMedian = mean(size, (part) => part.logMedian);
  return {
    pZero: mean(
      (part) => part.weight,
      (part) => part.pZero,
    ),
    logMedian,
    sigma: Math.sqrt(mean(size, (part) => part.sigma ** 2 + (part.logMedian - logMedian) ** 2)),
  };
}

const weighed = (shape: Shape, weight: number): Weighed => ({
  ...shape,
  weight,
  sizeWeight: weight,
});

const siteShape = (own: Shape, rooms: number, kind: Shape): Shape =>
  blended([
    weighed(kind, 1),
    {
      ...own,
      weight: rooms / SITE_ROOMS,
      sizeWeight: (rooms * (1 - own.pZero)) / SITE_ROOMS,
    },
  ]);

// Whether half of a site's rooms foretell the fees of the other half better than its kind does.
// Where one site has several customs, such as no deposit or two months, they may not.
function foretells(stated: readonly StatedFee[], guess: Guess, kind: Shape): boolean {
  const halves = [0, 1].map((half) => stated.filter((_, i) => i % 2 === half));
  const missBy = (shape: Shape, fees: readonly StatedFee[]): number => {
    const usual = (1 - shape.pZero) * Math.exp(shape.logMedian + shape.sigma ** 2 / 2);
    return fees.reduce(
      (sum, { yen, rentYen }) =>
        sum + Math.abs(yen - usual * (guess.medianYen === null ? rentYen : 1)),
      0,
    );
  };
  const own = halves.reduce(
    (sum, half, i) =>
      sum + missBy(siteShape(statedShape(half, guess), half.length, kind), halves[1 - i]!),
    0,
  );
  return own < missBy(kind, stated);
}

export function learnFee(
  key: Key,
  guess: Guess,
  stated: readonly StatedFee[],
): { ofKind: FeePrior | null; ofSites: SitePrior[] } {
  const bySite = new Map<string, StatedFee[]>();
  for (const fee of stated) bySite.set(fee.sourceId, [...(bySite.get(fee.sourceId) ?? []), fee]);
  const sites = [...bySite].map(([sourceId, fees]) => ({
    sourceId,
    rooms: fees.length,
    shape: statedShape(fees, guess),
  }));
  const isLearned = stated.length >= MIN_ROOMS;
  const start = shapeOf(guess);
  const kind = isLearned
    ? blended([weighed(start, GUESS_WEIGHT), ...sites.map((site) => site.shape)])
    : start;
  return {
    ofKind: isLearned ? priorFrom(key, guess, kind, stated.length) : null,
    ofSites: sites
      .filter(({ rooms }) => rooms >= MIN_SITE_ROOMS)
      .filter(({ sourceId }) => foretells(bySite.get(sourceId)!, guess, kind))
      .map(({ sourceId, rooms, shape }) => ({
        ...priorFrom(key, guess, siteShape(shape, rooms, kind), rooms),
        sourceId,
      })),
  };
}

const GUESSES_SQL = `
  SELECT home_type AS "homeType", fee,
    coalesce(guess, jsonb_build_object('pZero', p_zero, 'medianYen', median_yen,
      'medianRentMonths', median_rent_months, 'sigma', sigma)) AS guess
  FROM public.fee_priors WHERE guess IS NOT NULL OR n = 0`;

const STATED_SQL = `
  SELECT h.source_id AS "sourceId", h.home_type AS "homeType", f.key AS fee,
    r.rent_yen AS "rentYen", coalesce((f.value->>'yen')::int, 0) AS yen
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id), jsonb_each(r.fees) f
  WHERE s.enabled AND s.kind <> 'sample' AND r.rent_yen > 0 AND r.twin_of IS NULL
    AND f.value->>'state' IN ('known', 'zero')
  ORDER BY r.room_id`;

const COLUMNS = `"homeType" text, fee text, "pZero" real, "medianYen" int,
  "medianRentMonths" real, sigma real, n int`;

export async function statedFees(
  db: Pool,
): Promise<{ guesses: (Key & { guess: Guess })[]; stated: Map<string, StatedFee[]> }> {
  const [guesses, fees] = await Promise.all([
    db.query<Key & { guess: Guess }>(GUESSES_SQL),
    db.query<StatedFee>(STATED_SQL),
  ]);
  const stated = new Map<string, StatedFee[]>();
  for (const fee of fees.rows) {
    const key = `${fee.homeType}|${fee.fee}`;
    const group = stated.get(key);
    if (group) group.push(fee);
    else stated.set(key, [fee]);
  }
  return { guesses: guesses.rows, stated };
}

export async function learnFeePriors(db: Pool): Promise<{ kinds: number; sites: number }> {
  const { guesses, stated } = await statedFees(db);
  const learned = guesses.map(({ homeType, fee, guess }) => ({
    guess,
    ...learnFee({ homeType, fee }, guess, stated.get(`${homeType}|${fee}`) ?? []),
  }));
  const kinds = learned.flatMap(({ ofKind, guess }) => (ofKind ? [{ ...ofKind, guess }] : []));
  const sites = learned.flatMap(({ ofSites }) => ofSites);
  await inTransaction(db, async (client) => {
    await client.query(
      `UPDATE public.fee_priors f SET p_zero = x."pZero", median_yen = x."medianYen",
         median_rent_months = x."medianRentMonths", sigma = x.sigma, n = x.n, guess = x.guess
       FROM jsonb_to_recordset($1::jsonb) AS x(${COLUMNS}, guess jsonb)
       WHERE f.home_type = x."homeType" AND f.fee = x.fee`,
      [JSON.stringify(kinds)],
    );
    await client.query("DELETE FROM public.source_fee_priors");
    await client.query(
      `INSERT INTO public.source_fee_priors
         (source_id, home_type, fee, p_zero, median_yen, median_rent_months, sigma, n)
       SELECT "sourceId", "homeType", fee, "pZero", "medianYen", "medianRentMonths", sigma, n
       FROM jsonb_to_recordset($1::jsonb) AS x("sourceId" text, ${COLUMNS})`,
      [JSON.stringify(sites)],
    );
  });
  return { kinds: kinds.length, sites: sites.length };
}
