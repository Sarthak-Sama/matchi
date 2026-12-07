import type { AreaProfile } from "../lib/types";
import type { AreaProfileState } from "../lib/useAreaProfile";
import { transitSentences } from "../lib/transit";
import { JaText } from "./JaText";

const pct = (share: number) => `${Math.round(share * 100)}%`;
const num = (n: number) => n.toLocaleString("en-US");

/** The place counts that exist, in plain words. Missing figures are left out, never shown as 0. */
export function dailyLifeParts(p: AreaProfile): string[] {
  const d = p.dailyLife;
  const parts: [string, number | undefined][] = [
    ["Daycare", d.daycare],
    ["Primary schools", d.schoolPrimary],
    ["Secondary schools", d.schoolSecondary],
    ["Hospitals", d.hospital],
    ["Library", d.library],
    ["Gyms", d.gym],
  ];
  return parts.flatMap(([label, n]) => (n === undefined ? [] : [`${label} ${String(n)}`]));
}

export function residentParts(p: AreaProfile): string[] {
  const r = p.residents;
  return [
    r.densityPerKm2 !== undefined ? `${num(r.densityPerKm2)} people per km²` : null,
    r.personsPerHousehold !== undefined ? `${r.personsPerHousehold.toFixed(1)} people per household` : null,
    r.shareUnder15 !== undefined ? `${pct(r.shareUnder15)} under 15` : null,
    r.share65Plus !== undefined ? `${pct(r.share65Plus)} aged 65+` : null,
    r.shareForeign !== undefined ? `${pct(r.shareForeign)} foreign nationals` : null,
  ].filter((x): x is string => x !== null);
}

const HILLINESS_WORDS = {
  flat: "Flat",
  gentle: "Gently sloping",
  hilly: "Hilly",
  steep: "Steep",
} as const;

/** One plain sentence on how hilly the area is; empty when the slope is not imported. */
export function terrainSentence(p: AreaProfile): string | null {
  const t = p.terrain;
  if (t.slopeMedianPct === undefined || t.hilliness === undefined) return null;
  const rise = t.slopeMedianPct.toFixed(1);
  const steepest =
    (t.hilliness === "hilly" || t.hilliness === "steep") && t.slopeP90Pct !== undefined
      ? `; the steepest tenth reaches about ${String(Math.round(t.slopeP90Pct))}%`
      : "";
  return `${HILLINESS_WORDS[t.hilliness]}: the ground typically rises about ${rise} m for every 100 m${steepest}.`;
}

/** Home age sentence; the figure is for the whole ward, and says so. */
export function buildingSentence(p: AreaProfile): string | null {
  const b = p.buildings;
  if (b.medianYearBuilt === undefined) return null;
  const old = b.shareBefore1981 !== undefined ? `, ${pct(b.shareBefore1981)} before 1981` : "";
  return `A typical home in this ward was built around ${String(b.medianYearBuilt)}${old}.`;
}

/** Spans in the order they are preferred: five years is long enough to see a trend and recent enough to matter. */
const SPAN_PREFERENCE = [5, 10, 1] as const;

function plural(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? "" : "s"}`;
}

function describeMove(change: number): string {
  const size = Math.round(Math.abs(change));
  if (size === 0) return "about flat";
  const direction = change > 0 ? "up" : "down";
  return `${direction} ${String(size)}%`;
}

/** Land-price change over the preferred span that is known, in plain words; empty when no survey point is close enough. */
export function landTrendSentence(p: AreaProfile): string | null {
  const t = p.landTrend;
  if (t === undefined) return null;
  const changes = { 1: t.change1yPct, 5: t.change5yPct, 10: t.change10yPct };
  for (const years of SPAN_PREFERENCE) {
    const change = changes[years];
    if (change === undefined) continue;
    const points = plural(t.pointCount, "survey point");
    const where = t.fromNearbyPoints ? "nearby" : "in this area";
    return `Land prices: ${describeMove(change)} over ${plural(years, "year")} (median of ${points} ${where}).`;
  }
  return null;
}

const HILLS_NOTES = {
  terrain: "Slope of the land from the GSI 5 m elevation model, not of one street.",
  buildings: "Home age is for the whole ward (2023 housing survey); it is not known for single areas.",
  land: "Land prices are the official survey (地価公示) for residential land, not rents; they say where prices are heading, not what you would pay.",
};

/** The sentences for "Hills and buildings" that have data, each with its note. */
function hillFacts(p: AreaProfile): { text: string; note: string }[] {
  const facts = [
    { text: terrainSentence(p), note: HILLS_NOTES.terrain },
    { text: buildingSentence(p), note: HILLS_NOTES.buildings },
    { text: landTrendSentence(p), note: HILLS_NOTES.land },
  ];
  return facts.flatMap(({ text, note }) => (text === null ? [] : [{ text, note }]));
}

/** "Daily life nearby" and "Residents" for the area sheet. Loading and failure show a quiet line, never an error. */
export function AreaLife({ state }: { state: AreaProfileState }) {
  if (state.status === "idle") return null;
  if (state.status === "loading") {
    return <p className="text-xs text-ink-muted" aria-live="polite">Loading daily-life details…</p>;
  }
  if (state.status === "error") {
    return <p className="text-xs text-ink-muted">Daily-life details aren’t available right now.</p>;
  }
  const life = dailyLifeParts(state.profile);
  const residents = residentParts(state.profile);
  const hills = hillFacts(state.profile);
  const transit = transitSentences(state.profile);
  const t = state.profile.transit;
  const getting = transit.crowding !== null || transit.lastTrain !== null;
  if (life.length === 0 && residents.length === 0 && !getting && hills.length === 0) return null;
  const { walkMinutes } = state.profile.catchment;
  return (
    <section className="border-t border-line pt-4">
      {life.length > 0 && (
        <>
          <h3 className="font-serif text-xl">Daily life nearby</h3>
          <p className="mt-2 text-sm leading-relaxed">{life.join(" · ")}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Places within about a {walkMinutes}-minute walk of typical spots in the area, from
            OpenStreetMap. Map coverage varies, so treat these as a guide.
          </p>
        </>
      )}
      {residents.length > 0 && (
        <>
          <h3 className={`font-serif text-xl ${life.length > 0 ? "mt-4" : ""}`}>Residents</h3>
          <p className="mt-2 text-sm leading-relaxed">{residents.join(" · ")}</p>
          <p className="mt-1 text-xs text-ink-muted">2020 census.</p>
        </>
      )}
      {getting && (
        <>
          <h3 className={`font-serif text-xl ${life.length > 0 || residents.length > 0 ? "mt-4" : ""}`}>Trains</h3>
          {transit.crowding !== null && t?.peakCrowding && (
            <p className="mt-2 text-sm leading-relaxed">
              {transit.crowding} (<JaText text={`${t.peakCrowding.operatorJa} ${t.peakCrowding.lineJa}`} />)
            </p>
          )}
          {transit.lastTrain !== null && t?.lastTrain && (
            <p className="mt-2 text-sm leading-relaxed">
              {transit.lastTrain} (<JaText text={t.lastTrain.stationJa} />, {t.lastTrain.walkMinutes} min walk)
            </p>
          )}
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            {transit.crowding !== null && "Crowding is from the Ministry of Land, Infrastructure, Transport and Tourism (fiscal 2025): 100% is a seat or strap for everyone, 150% is shoulder to shoulder, and your part of the line may be quieter. "}
            {transit.lastTrain !== null && "The last train is the latest departure in any direction, which away from the centre is usually the last train home. Only Toei and JR East timetables are checked; no time shown means unknown, not no late train."}
          </p>
        </>
      )}
      {hills.length > 0 && (
        <>
          <h3 className={`font-serif text-xl ${life.length > 0 || residents.length > 0 || getting ? "mt-4" : ""}`}>Hills and buildings</h3>
          {hills.map(({ text }) => (
            <p key={text} className="mt-2 text-sm leading-relaxed">{text}</p>
          ))}
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            {hills.map(({ note }) => note).join(" ")}
          </p>
        </>
      )}
    </section>
  );
}
