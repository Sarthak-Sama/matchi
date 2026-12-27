import type { HomeCard } from "../engine/contract/home.js";

// The rooms a saved home stands for: one room, or every room of a watched house.
export interface SavedState {
  open: number;
  // The cheapest of them. Null when none is free or no rent is stated.
  rentYen: number | null;
}

export interface SavedHome {
  sessionId: string;
  // What its conversation is called. Null while there is nothing to name it by.
  conversation: string | null;
  houseId: string | null;
  // Set when it is watched: what to pass to stop.
  watchId: string | null;
  // The answers that said "I'd ask about this".
  choiceIds: string[];
  name: string | null;
  url: string | null;
  // Null when Matchi can't look the home up any more, so only its link is left.
  card: HomeCard | null;
  // Null when nobody noted when it was saved. Then what changed is not known either.
  since: string | null;
  was: SavedState | null;
  now: SavedState | null;
}

export interface SavedHomesView {
  // The newest first.
  homes: SavedHome[];
  // Chosen homes from sites whose adverts may only be kept for a day: nothing is left to show.
  forgotten: number;
}
