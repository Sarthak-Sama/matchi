import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import type { ReadRoom } from "../../contracts/hunt.js";
import { pageTreeFromHtml } from "../../server/from-html.js";
import { read } from "../reader/index.js";
import { siteFor } from "./index.js";

const NOW = new Date("2026-12-26T03:00:00Z");

const fees = (room: ReadRoom): string =>
  Object.entries(room.fees ?? {})
    .flatMap(([key, fee]) => {
      if (fee.state === "unknown") return [];
      return `${key}=${fee.state === "known" ? fee.yen : 0}`;
    })
    .sort()
    .join(" ");

const summary = (room: ReadRoom) => [
  room.label,
  room.rentYen,
  room.sizeSqm,
  room.status,
  room.availableFrom,
  fees(room),
];

const CASES = [
  {
    site: "oakhouse",
    fixture: "oakhouse-house",
    url: "https://www.oakhouse.jp/house/1",
    expect: {
      rooms: [
        [
          "1F-11",
          61000,
          9.5,
          "full",
          null,
          "agency=0 common=16000 contract=50000 deposit=0 key_money=0",
        ],
        [
          "2F-21",
          72000,
          13.2,
          "soon",
          "2030-06-11",
          "agency=0 common=16000 contract=50000 deposit=0 key_money=0",
        ],
      ],
      facts: {
        women_only: true,
        foreigners_ok: true,
        two_people_ok: true,
        monthly_ok: true,
        corner: true,
        south_facing: true,
        walk_minutes: 6,
      },
    },
  },
  {
    site: "oakhouse",
    fixture: "oakhouse-apartment",
    url: "https://www.oakhouse.jp/apartment/1",
    expect: {
      rooms: [
        [
          "302",
          120000,
          22.5,
          "soon",
          "2030-07-21",
          "agency=132000 cleaning=44000 common=9000 contract=22000 deposit=0 key_money=120000",
        ],
      ],
      facts: { aircon: true, floor: 3 },
    },
  },
  {
    site: "couri",
    fixture: "couri-house",
    url: "https://couri-s.com/house/couri-900/",
    expect: {
      // The full room has no price, and is left for the store to close.
      rooms: [
        [
          "201",
          64000,
          9.4,
          "soon",
          "2030-06-01",
          "cleaning=30000 common=15000 contract=64000 renewal=32000",
        ],
      ],
      facts: {
        women_only: true,
        two_people_ok: true,
        foreigners_ok: true,
        japanese_needed: true,
        max_age: 39,
        walk_minutes: 7,
      },
    },
  },
  {
    site: "goodroom",
    fixture: "goodroom-search",
    url: "https://www.goodrooms.jp/search?type=rental&pref=8113",
    expect: {
      rooms: [["0301", 118000, 31.5, null, null, "deposit=118000 key_money=0"]],
      facts: { walk_minutes: 8 },
    },
  },
  {
    site: "goodroom",
    fixture: "goodroom-room",
    url: "https://www.goodrooms.jp/tokyo/detail/001/9000000001/",
    expect: {
      rooms: [
        [
          "301",
          118000,
          31.5,
          "soon",
          "2030-06-21",
          "agency=59000 cleaning=44000 common=8000 contract=19800 deposit=118000 key_money=0 renewal=177000",
        ],
      ],
      facts: {
        separate_bath_toilet: true,
        pets_ok: true,
        south_facing: true,
        fixed_term: true,
        built_year: 2019,
      },
    },
  },
];

test.each(CASES)("$fixture gives its rooms", ({ site, fixture, url, expect: wanted }) => {
  const html = readFileSync(new URL(`./fixtures/${fixture}.html`, import.meta.url), "utf8");
  const found = siteFor(url)!;
  const result = read(pageTreeFromHtml(html), url, found, NOW);

  expect(found.id).toBe(site);
  expect(result.rejected).toEqual([]);
  expect(result.rooms.map(summary)).toEqual(wanted.rooms);
  expect(result.rooms.at(-1)!.facts).toMatchObject(wanted.facts);
});
