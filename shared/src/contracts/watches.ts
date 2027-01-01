// A conversation with a watch is kept until the watch ends, or this many days without a visit.
export const WATCH_KEEP_DAYS = 60;
export const MAX_WATCHED_HOUSES = 20;
export const MAX_ALERTS_A_DAY = 3;

export interface WatchedHouse {
  // Null once its site no longer shows it.
  houseId: string | null;
  // What to pass to stop the watch.
  watchId: string;
  // Null where Matchi may only keep the link.
  name: string | null;
  url: string;
}

export interface WatchNews {
  id: string;
  houseId: string | null;
  name: string | null;
  url: string;
  // The rent and the monthly fees the advert states.
  monthlyYen: number | null;
  at: string;
  // Null when Matchi no longer holds the room.
  stillOpen: boolean | null;
}

export interface WatchesView {
  houses: WatchedHouse[];
  // Anything that would enter the person's top 3.
  top3: boolean;
  // Null when alerts are not available here. A public key, safe to show.
  alertKey: string | null;
  lastLookedAt: string | null;
  news: WatchNews[];
}
