import type { AreaProfile } from "./types";

/** "HH:MM" as a plain time; 00:xx to 03:xx are after midnight and say so. */
export function lastTrainTime(hhmm: string): string {
  const hour = Number(hhmm.slice(0, 2));
  return hour < 4 ? `${hhmm} (after midnight)` : hhmm;
}

/** Peak crowding and the last train, in plain words; each is null when unknown. */
export function transitSentences(p: AreaProfile): { crowding: string | null; lastTrain: string | null } {
  const t = p.transit;
  return {
    crowding: t?.peakCrowding ? `Morning rush hour: the busiest nearby line is at about ${String(Math.round(t.peakCrowding.percent))}% of capacity on its most crowded stretch.` : null,
    lastTrain: t?.lastTrain
      ? `The latest train from the nearest station with timetable data leaves at ${lastTrainTime(t.lastTrain.latest)} on weekdays.`
      : null,
  };
}
