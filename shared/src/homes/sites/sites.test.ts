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
  {
    // A whole-building lease among the rooms is not a room.
    site: "begood",
    fixture: "begood-rooms",
    url: "https://bgj.co.jp/houses/rooms-information/?building_id=a1",
    expect: {
      rooms: [
        ["101", 51000, 8.2, "full", null, "common=14000"],
        ["102", 52000, 9.3, "soon", "2030-07-01", "common=14000"],
        ["103", 53000, 7.5, "open", "2026-12-26", "common=14000"],
      ],
      facts: { size_sqm: 7.5 },
    },
  },
  {
    // "Please ask" says neither yes nor no, and a date with no year is the next one.
    site: "april-moon",
    fixture: "april-moon-rooms",
    url: "https://aprilmoon.tokyo/sharehouse/a1/?viewer=rooms",
    expect: {
      rooms: [
        ["201", 61000, 7.5, "open", "2026-12-26", "common=13000 deposit=30000"],
        ["202", 64000, 8.2, "soon", "2027-01-20", "common=13000 deposit=30000"],
      ],
      facts: { women_only: true, two_people_ok: false, aircon: true },
    },
  },
  {
    // A campaign's 0円 is not the key money, and 0円 utilities is only the operator's own charge.
    site: "social-apartment",
    fixture: "social-apartment-room",
    url: "https://www.social-apartment.com/builds/tokyo/nerima-ku/view/room/1/1B",
    expect: {
      rooms: [
        ["1B", 63000, 21.5, "soon", "2027-02-11", "common=9000 deposit=71000 key_money=63000"],
      ],
      facts: { furnished: true, south_facing: true, built_year: 1998, walk_minutes: 9 },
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

const yen = (room: ReadRoom, key: "common" | "deposit" | "key_money" | "agency") => {
  const fee = room.fees?.[key];
  return fee?.state === "known" ? fee.yen : (fee?.state ?? null);
};

// One room a row: path, rent, monthly fee, deposit, key money, layout, size, status.
const rowOf = (room: ReadRoom) => [
  room.url?.replace(/^https:\/\/[^/]+/, ""),
  room.rentYen,
  yen(room, "common"),
  yen(room, "deposit"),
  yen(room, "key_money"),
  room.layout,
  room.sizeSqm,
  room.status,
];

const LIST_CASES: {
  site: string;
  fixture: string;
  url: string;
  expect: ReturnType<typeof rowOf>[];
}[] = [
  {
    // Two shops' adverts of one flat are one; one shop's two alike rows are two flats.
    site: "able",
    fixture: "able-list",
    url: "https://www.able.co.jp/list/?p=10&g=13101&i=1",
    expect: [
      ["/detail/Detail.do?bk=000000000000001", 98000, 5000, 98000, "zero", "2DK", 41.2, "open"],
      ["/detail/Detail.do?bk=000000000000003", 120000, 5000, 120000, "zero", "2DK", 41.2, "open"],
      ["/detail/Detail.do?bk=000000000000004", 120000, 5000, 120000, "zero", "2DK", 41.2, "open"],
    ],
  },
  {
    site: "able",
    fixture: "able-room",
    url: "https://www.able.co.jp/detail/Detail.do?bk=000000000000001",
    expect: [
      ["/detail/Detail.do?bk=000000000000001", 98000, 5000, 98000, "zero", "2DK", 41.2, "soon"],
    ],
  },
  {
    // Hidden room numbers: the other shop's row is the same room, the same shop's two are not.
    site: "housecom",
    fixture: "housecom-list",
    url: "https://www.housecom.jp/tokyo/chiyodaku-city/?sort=0",
    expect: [
      ["/room_11/", 98000, 5000, 98000, "zero", "2DK", 41.2, null],
      ["/room_21/", 80000, "zero", "zero", "zero", "1K", 22, null],
      ["/room_22/", 80000, "zero", "zero", "zero", "1K", 22, null],
    ],
  },
  {
    // One room listed once for each shop keeps its best terms; past rents are not rooms.
    site: "housecom",
    fixture: "housecom-building",
    url: "https://www.housecom.jp/build_1/",
    expect: [["/room_32/", 135000, 3000, 135000, 135000, "1LDK", 37.4, null]],
  },
  {
    site: "housecom",
    fixture: "housecom-room",
    url: "https://www.housecom.jp/room_11/",
    expect: [["/room_11/", 98000, "zero", 98000, "zero", "2DK", 41.2, "open"]],
  },
  {
    // The taken flat is left out.
    site: "r-store",
    fixture: "r-store-list",
    url: "https://www.r-store.jp/search/?page=1",
    expect: [
      ["/chintai/room/501", 182000, 8000, null, null, "1LDK", 44.5, null],
      ["/chintai/room/502", 98000, "unknown", null, null, "1R", 24, null],
    ],
  },
  {
    site: "r-store",
    fixture: "r-store-room",
    url: "https://www.r-store.jp/chintai/room/501",
    expect: [["/chintai/room/501", 182000, 8000, 182000, "zero", "1LDK", 44.5, null]],
  },
  {
    // A taken flat's page names other flats' rents; none of them is read, and nothing is free.
    site: "r-store",
    fixture: "r-store-taken",
    url: "https://www.r-store.jp/chintai/room/503",
    expect: [],
  },
];

test.each(LIST_CASES)("$site reads $fixture", ({ site, fixture, url, expect: rows }) => {
  const html = readFileSync(new URL(`./fixtures/${fixture}.html`, import.meta.url), "utf8");
  const found = siteFor(url);
  expect(found?.id).toBe(site);
  const result = read(pageTreeFromHtml(html), url, found!, NOW);
  expect(result.rejected).toEqual([]);
  expect(result.rooms.map(rowOf)).toEqual(rows);
});
