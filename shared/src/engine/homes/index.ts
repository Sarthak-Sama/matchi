import {
  HOME_EXCLUSIONS,
  type HomeExclusion,
  type HomeNearMiss,
  type HomeRanked,
  type HomeRecommendation,
  type HomeSession,
  type HomeSort,
  type HomeVector,
  type HomeWhyNot,
} from "../types.js";
import { closestRoom, compareHomes, whyExcluded, whyLower } from "./explain.js";
import { matchesFilters, rowOf, sortedPlaces, type SortedPlaces } from "./list.js";
import { askOrStopHomes, missingFact } from "./questions.js";
import {
  PICKS,
  learnableRisk,
  rankHomes,
  shortlistOf,
  vectorOfPlace,
  type Place,
  type Ranking,
} from "./recommend.js";
import { nearMissesOf, relaxHomes } from "./relax.js";
import {
  BIT,
  firstReason,
  mustFacts,
  openSearch,
  screen,
  type HomeSearchInput,
  type Screened,
  type Search,
} from "./screen.js";
import { averageLikedShare, readTaste, tasteView } from "./taste.js";
import { rowAt } from "./units.js";
import { vectorFrom } from "./utility.js";
import { worthWaitingFor } from "./waiting.js";

export type { HomeSearchInput } from "./screen.js";

const noneExcluded = (): Record<HomeExclusion, number> =>
  Object.fromEntries(HOME_EXCLUSIONS.map((reason) => [reason, 0])) as Record<HomeExclusion, number>;

const unknownHome = (houseId: string): Error =>
  Object.assign(new Error(`No home with id ${houseId}`), { code: "unknown_home" });

export function createHomeSession(input: HomeSearchInput): HomeSession {
  const search = openSearch(input);
  return search ? new OpenHomes(search) : emptySession(input);
}

// No home to compare yet. What the person said about style still shows.
function emptySession(input: HomeSearchInput): HomeSession {
  const unknown = (houseId: string): HomeWhyNot => ({ kind: "unknown_home", houseId });
  const taste = readTaste(input.space, input.log, input.seed, 0);
  return {
    recommend: () => ({
      shortlist: [],
      total: 0,
      waiting: [],
      silent: {},
      openCount: 0,
      excluded: noneExcluded(),
      riskYen: 0,
      shouldStop: false,
      nextQuestion: null,
      taste: tasteView(taste, input.log),
    }),
    picks: () => [],
    list: () => ({ rows: [], total: 0 }),
    whyNot: unknown,
    compare: (a) => {
      throw unknownHome(a);
    },
    relax: () => [],
    nearMisses: () => [],
    vector: (houseId) => {
      throw unknownHome(houseId);
    },
  };
}

class OpenHomes implements HomeSession {
  private readonly screened: Screened;
  private cached: Ranking | null = null;
  private near: HomeNearMiss[] | null = null;
  private readonly sorted: SortedPlaces = new Map();
  private readonly answers = new Map<number, HomeRecommendation>();

  constructor(private readonly search: Search) {
    this.screened = screen(search);
  }

  recommend(k = PICKS): HomeRecommendation {
    const kept = this.answers.get(k);
    if (kept) return kept;
    const { search } = this;
    const ranking = this.ranking();
    const picks = shortlistOf(ranking, k);
    const riskYen = learnableRisk(ranking, picks);
    const next =
      ranking.order.length > 0
        ? askOrStopHomes(ranking, riskYen)
        : { shouldStop: false, nextQuestion: missingFact(null, search) };
    const answer: HomeRecommendation = {
      shortlist: picks.map((place) => rowOf(ranking, place)),
      total: ranking.order.length,
      waiting: worthWaitingFor(ranking, picks[0] ?? ranking.order[0]),
      ...this.leftOut(ranking),
      riskYen,
      ...next,
      taste: tasteView(ranking.scene.taste, search.log),
    };
    this.answers.set(k, answer);
    return answer;
  }

  picks(): HomeRanked[] {
    const ranking = this.ranking();
    return shortlistOf(ranking, PICKS).map((place) => rowOf(ranking, place));
  }

  list({ sort, only, from, count }: Parameters<HomeSession["list"]>[0]) {
    const ranking = this.ranking();
    const places = this.placesBy(sort);
    const shown = only.length === 0 ? places : places.filter(matchesFilters(ranking, only));
    return {
      rows: shown.slice(from, from + count).map((place) => rowOf(ranking, place)),
      total: shown.length,
    };
  }

  whyNot(houseId: string): HomeWhyNot {
    const building = this.buildingOf(houseId);
    if (building === undefined) return { kind: "unknown_home", houseId };
    const ranking = this.ranking();
    const place = ranking.placeOf.get(building);
    if (!place) return whyExcluded(this.search, this.screened, building, houseId);
    const picks = shortlistOf(ranking, PICKS);
    if (picks.includes(place)) return { kind: "is_pick", houseId, rank: place.rank };
    return whyLower(ranking, place, picks[0], houseId);
  }

  compare(a: string, b: string) {
    return compareHomes(this.ranking(), this.placeOf(a), this.placeOf(b));
  }

  relax() {
    return relaxHomes(this.ranking());
  }

  nearMisses(): HomeNearMiss[] {
    const ranking = this.ranking();
    this.near ??= nearMissesOf(ranking, shortlistOf(ranking, 1)[0] ?? ranking.order[0]);
    return this.near;
  }

  vector(houseId: string): HomeVector {
    const ranking = this.ranking();
    const building = this.buildingOf(houseId);
    const place = building === undefined ? undefined : ranking.placeOf.get(building);
    if (place) return vectorOfPlace(ranking, place);
    // Someone can still judge a home that no longer fits what they asked for.
    const p = building === undefined ? -1 : closestRoom(this.screened, building);
    if (p < 0 || !(this.screened.monthlyYen[p]! > 0)) throw unknownHome(houseId);
    const { scene } = ranking;
    const room = this.screened.rooms[p]!;
    const look = scene.lookOf(room);
    const liked = scene.taste && look ? averageLikedShare(scene.taste, look) : 0.5;
    return vectorFrom(scene, room, rowAt(scene, p), liked);
  }

  private ranking(): Ranking {
    this.cached ??= rankHomes(this.search, this.screened);
    return this.cached;
  }

  private placesBy(sort: HomeSort): readonly Place[] {
    return sortedPlaces(this.ranking(), sort, this.sorted);
  }

  private buildingOf(houseId: string): number | undefined {
    const house = this.search.catalog.houseIndex.get(houseId);
    return house === undefined ? undefined : this.search.buildings.ofHouse[house];
  }

  private placeOf(houseId: string): Place {
    const building = this.buildingOf(houseId);
    const place = building === undefined ? undefined : this.ranking().placeOf.get(building);
    if (!place) throw unknownHome(houseId);
    return place;
  }

  // Every open home that is not in the list, under the reason of its closest room.
  private leftOut(ranking: Ranking): Pick<HomeRecommendation, "excluded" | "silent" | "openCount"> {
    const { search, screened } = this;
    const { buildings } = search;
    const excluded = noneExcluded();
    const silent: HomeRecommendation["silent"] = {};
    let openCount = 0;
    for (let b = 0; b < buildings.count; b++) {
      if (buildings.start[b + 1] === buildings.start[b]) continue;
      if (screened.start[b + 1] === screened.start[b]) {
        excluded.closed++;
        continue;
      }
      openCount++;
      if (ranking.placeOf.has(b)) continue;
      const p = closestRoom(screened, b);
      const failed = screened.failed[p]!;
      const why = failed === 0 ? "not_enough_rooms" : firstReason(failed);
      excluded[why]++;
      const isSilence = failed === BIT.must && screened.failedMusts[p] === screened.silentMusts[p];
      if (!isSilence) continue;
      for (const fact of mustFacts(search, screened.silentMusts[p]!)) {
        silent[fact] = (silent[fact] ?? 0) + 1;
      }
    }
    return { excluded, silent, openCount };
  }
}
