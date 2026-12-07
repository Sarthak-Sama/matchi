import { percent } from "./format";
import type { AreaProfile } from "./types";

export interface LifeSection {
  title: string;
  lines: string[];
  note: string;
}

const CROWDING_NOTE =
  "Crowding is from the Ministry of Land, Infrastructure, Transport and Tourism (fiscal 2025): 100% is a seat or strap for everyone, 150% is shoulder to shoulder, and your part of the line may be quieter.";

const LAST_TRAIN_NOTE =
  "The last train is the latest departure in any direction, which away from the centre is usually the last train home. No time shown means unknown, not no late train.";

const TERRAIN_NOTE = "Slope of the land from the GSI 5 m elevation model, not of one street.";

const BUILDINGS_NOTE =
  "Home age is for the whole ward (2023 housing survey); it is not known for single areas.";

const LAND_NOTE =
  "Land prices are the official survey (地価公示) for residential land, not rents; they say where prices are heading, not what you would pay.";

const HILLINESS_WORDS = {
  flat: "Flat",
  gentle: "Gently sloping",
  hilly: "Hilly",
  steep: "Steep",
} as const;

export function lastTrainTime(hhmm: string): string {
  const hour = Number(hhmm.slice(0, 2));
  return hour < 4 ? `${hhmm} (after midnight)` : hhmm;
}

function present(
  label: string,
  value: number | undefined,
  format: (n: number) => string,
): string[] {
  return value === undefined ? [] : [`${format(value)} ${label}`];
}

function dailyLifeLine(profile: AreaProfile): string {
  const d = profile.dailyLife;
  const counts: [string, number | undefined][] = [
    ["Daycare", d.daycare],
    ["Primary schools", d.schoolPrimary],
    ["Secondary schools", d.schoolSecondary],
    ["Hospitals", d.hospital],
    ["Library", d.library],
    ["Gyms", d.gym],
  ];
  return counts.flatMap(([label, n]) => (n === undefined ? [] : [`${label} ${n}`])).join(" · ");
}

function residentsLine(profile: AreaProfile): string {
  const r = profile.residents;
  return [
    ...present("people per km²", r.densityPerKm2, (n) => n.toLocaleString("en-US")),
    ...present("people per household", r.personsPerHousehold, (n) => n.toFixed(1)),
    ...present("under 15", r.shareUnder15, percent),
    ...present("aged 65+", r.share65Plus, percent),
    ...present("foreign nationals", r.shareForeign, percent),
  ].join(" · ");
}

function crowdingLine(profile: AreaProfile): string | null {
  const crowding = profile.transit?.peakCrowding;
  if (!crowding) return null;
  const busiest = `the busiest nearby line is at about ${Math.round(crowding.percent)}% of capacity on its most crowded stretch`;
  return `Morning rush hour: ${busiest}. (${crowding.operatorJa} ${crowding.lineJa})`;
}

function lastTrainLine(profile: AreaProfile): string | null {
  const last = profile.transit?.lastTrain;
  if (!last) return null;
  const leaves = `leaves at ${lastTrainTime(last.latest)} on weekdays`;
  return `The latest train from the nearest station with timetable data ${leaves}. (${last.stationJa}, ${last.walkMinutes} min walk)`;
}

function terrainLine(profile: AreaProfile): string | null {
  const t = profile.terrain;
  if (t.slopeMedianPct === undefined || t.hilliness === undefined) return null;
  const steepTenth =
    (t.hilliness === "hilly" || t.hilliness === "steep") && t.slopeP90Pct !== undefined
      ? `; the steepest tenth reaches about ${Math.round(t.slopeP90Pct)}%`
      : "";
  return `${HILLINESS_WORDS[t.hilliness]}: the ground typically rises about ${t.slopeMedianPct.toFixed(1)} m for every 100 m${steepTenth}.`;
}

function buildingLine(profile: AreaProfile): string | null {
  const b = profile.buildings;
  if (b.medianYearBuilt === undefined) return null;
  const old = b.shareBefore1981 !== undefined ? `, ${percent(b.shareBefore1981)} before 1981` : "";
  return `A typical home in this ward was built around ${b.medianYearBuilt}${old}.`;
}

/** Five years is long enough to see a trend and recent enough to matter. */
const LAND_TREND_SPANS = [5, 10, 1] as const;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function landMove(change: number): string {
  const size = Math.round(Math.abs(change));
  if (size === 0) return "about flat";
  return `${change > 0 ? "up" : "down"} ${size}%`;
}

function landTrendLine(profile: AreaProfile): string | null {
  const t = profile.landTrend;
  if (!t) return null;
  const changes = { 1: t.change1yPct, 5: t.change5yPct, 10: t.change10yPct };
  for (const years of LAND_TREND_SPANS) {
    const change = changes[years];
    if (change === undefined) continue;
    const points = plural(t.pointCount, "survey point");
    const where = t.fromNearbyPoints ? "nearby" : "in this area";
    return `Land prices: ${landMove(change)} over ${plural(years, "year")} (median of ${points} ${where}).`;
  }
  return null;
}

function section(title: string, lines: (string | null)[], notes: (string | null)[]): LifeSection[] {
  const kept = lines.filter((line): line is string => !!line);
  if (kept.length === 0) return [];
  return [{ title, lines: kept, note: notes.filter(Boolean).join(" ") }];
}

export function areaLifeSections(profile: AreaProfile): LifeSection[] {
  const crowding = crowdingLine(profile);
  const lastTrain = lastTrainLine(profile);
  const terrain = terrainLine(profile);
  const buildings = buildingLine(profile);
  const land = landTrendLine(profile);
  const walk = profile.catchment.walkMinutes;
  const dailyNote = `Places within about a ${walk}-minute walk of typical spots in the area, from OpenStreetMap. Map coverage varies, so treat these as a guide.`;
  return [
    ...section("Daily life nearby", [dailyLifeLine(profile)], [dailyNote]),
    ...section("Residents", [residentsLine(profile)], ["2020 census."]),
    ...section(
      "Trains",
      [crowding, lastTrain],
      [crowding && CROWDING_NOTE, lastTrain && LAST_TRAIN_NOTE],
    ),
    ...section(
      "Hills and buildings",
      [terrain, buildings, land],
      [terrain && TERRAIN_NOTE, buildings && BUILDINGS_NOTE, land && LAND_NOTE],
    ),
  ];
}
