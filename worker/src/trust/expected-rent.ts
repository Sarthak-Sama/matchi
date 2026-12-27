import { fitRent, predictedLog, type HomeKind, type RentFit } from "@tokyo/shared";

// Fewer than this and a kind of home has no usual price yet.
const MIN_ROOMS = 200;
const ROUNDS = 3;
// How many rooms a place or a site needs before its own level counts as much as what is around it.
const WARD_ROOMS = 10;
const LOCALITY_ROOMS = 5;
const BUILDING_ROOMS = 2;
const SOURCE_ROOMS = 50;

export interface PricedRoom {
  roomId: string;
  kind: HomeKind;
  sourceId: string;
  buildingId: string;
  ward: string | null;
  locality: string | null;
  monthlyYen: number;
  sizeSqm: number | null;
  // What else explains a price. NaN is not stated.
  facts: readonly number[];
}

export interface UsualRent {
  usualYen: number;
  // How far below the usual price it is, in spreads. Negative when it asks more.
  spreadsBelow: number;
}

interface Level {
  sum: number;
  count: number;
}

// The usual level of a group without the room itself, so that a room never explains its own price.
class Levels {
  private readonly byKey = new Map<string, Level>();

  constructor(
    rooms: readonly PricedRoom[],
    private readonly keyOf: (room: PricedRoom) => string | null,
    private readonly left: Float64Array,
    private readonly enough: number,
  ) {
    rooms.forEach((room, i) => {
      const key = keyOf(room);
      if (key === null) return;
      const level = this.byKey.get(key) ?? { sum: 0, count: 0 };
      this.byKey.set(key, { sum: level.sum + left[i]!, count: level.count + 1 });
    });
  }

  without(room: PricedRoom, i: number, around: number): number {
    const key = this.keyOf(room);
    const level = key === null ? undefined : this.byKey.get(key);
    if (!level) return around;
    const sum = level.sum - this.left[i]!;
    return (sum + this.enough * around) / (level.count - 1 + this.enough);
  }
}

const factsOf = (room: PricedRoom): number[] => [Math.log(room.sizeSqm!), ...room.facts];

// What each home's facts, its place and the habits of its site explain of the monthly price.
function usualOfKind(rooms: readonly PricedRoom[]): Map<string, UsualRent> {
  const prices = rooms.map((room) => Math.log(room.monthlyYen));
  const facts = rooms.map(factsOf);
  const place = new Float64Array(rooms.length);
  const site = new Float64Array(rooms.length);
  let fit: RentFit = { weights: [], means: [], sd: 0 };
  let explained: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    fit = fitRent(
      facts,
      prices.map((price, i) => price - place[i]! - site[i]!),
    );
    explained = facts.map((row) => predictedLog(fit, row));
    const forPlace = Float64Array.from(prices, (price, i) => price - explained[i]! - site[i]!);
    const wards = new Levels(rooms, (room) => room.ward, forPlace, WARD_ROOMS);
    const localities = new Levels(rooms, (room) => room.locality, forPlace, LOCALITY_ROOMS);
    // Neighbours at the same price make it the building's price, not a bargain that hides something.
    const buildings = new Levels(rooms, (room) => room.buildingId, forPlace, BUILDING_ROOMS);
    rooms.forEach((room, i) => {
      const around = localities.without(room, i, wards.without(room, i, 0));
      place[i] = buildings.without(room, i, around);
    });
    const forSite = Float64Array.from(prices, (price, i) => price - explained[i]! - place[i]!);
    const sites = new Levels(rooms, (room) => room.sourceId, forSite, SOURCE_ROOMS);
    rooms.forEach((room, i) => {
      site[i] = sites.without(room, i, 0);
    });
  }
  const gaps = prices.map((price, i) => explained[i]! + place[i]! + site[i]! - price);
  const squares = Float64Array.from(gaps, (gap) => gap * gap);
  const usual = squares.reduce((sum, square) => sum + square, 0) / gaps.length;
  // A site that leaves out the year or the floor explains less, so its prices spread wider.
  const spreads = new Levels(rooms, (room) => room.sourceId, squares, SOURCE_ROOMS);
  return new Map(
    rooms.map((room, i) => {
      const usualYen = Math.round(room.monthlyYen * Math.exp(gaps[i]!));
      const spread = Math.sqrt(spreads.without(room, i, usual));
      return [room.roomId, { usualYen, spreadsBelow: gaps[i]! / spread }];
    }),
  );
}

// The usual monthly price of each room that has a price and a size, one fit for each kind of home.
export function usualRents(rooms: readonly PricedRoom[]): Map<string, UsualRent> {
  const usual = new Map<string, UsualRent>();
  const kinds = new Set(rooms.map((room) => room.kind));
  for (const kind of kinds) {
    const ofKind = rooms.filter((room) => room.kind === kind && room.sizeSqm !== null);
    if (ofKind.length < MIN_ROOMS) continue;
    for (const [roomId, one] of usualOfKind(ofKind)) usual.set(roomId, one);
  }
  return usual;
}
