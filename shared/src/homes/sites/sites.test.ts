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
    // A guarantee charged as a share of rent is left out; the column beside the house is not read.
    site: "tokyo-sharehouse",
    fixture: "tokyo-sharehouse-house",
    url: "https://tokyosharehouse.com/jpn/house/detail/9001/",
    expect: {
      rooms: [
        [
          "201",
          52000,
          8.1,
          "open",
          null,
          "cleaning=25000 common=14000 contract=10000 deposit=30000",
        ],
        ["302", 38000, 12, "open", null, "common=12000 contract=20000 deposit=30000"],
      ],
      facts: {
        women_only: true,
        foreigners_ok: true,
        two_people_ok: false,
        max_age: 39,
        walk_minutes: 7,
      },
    },
  },
  {
    // A share of the rent, as the agency fee is here, stays unknown.
    site: "chintai",
    fixture: "chintai-room",
    url: "https://www.chintai.net/detail/bk/C000000020000000000000000002/",
    expect: {
      rooms: [
        [
          null,
          124000,
          41.5,
          "soon",
          "2030-03-11",
          "cleaning=55000 common=6000 contract=11000 deposit=124000 key_money=0 renewal=124000",
        ],
      ],
      facts: {
        separate_bath_toilet: true,
        two_people_ok: true,
        south_facing: true,
        fixed_term: true,
        built_year: 2014,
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
  {
    // The usual entry fee, not the campaign's; a homes card below has its own rent.
    site: "cross-house",
    fixture: "cross-house-flat",
    url: "https://x-house.co.jp/sharehouse/tokyo/city/nakano/xross-9001/",
    expect: {
      rooms: [
        [
          "AP12",
          64000,
          15.4,
          "open",
          null,
          "agency=0 common=1200 contract=40000 deposit=0 renewal=15000",
        ],
      ],
      facts: { women_only: true, two_people_ok: true, furnished: true, max_age: 45 },
    },
  },
  {
    // A deposit given as a range says nothing about one room, and 0 m2 is no size.
    site: "jf-plaza",
    fixture: "jf-plaza-house",
    url: "https://jafplaza.com/share_item/sample/",
    expect: {
      rooms: [
        ["101", 65000, null, "full", null, "common=15000 contract=30000"],
        ["102", 75000, 12.5, "soon", "2027-01-20", "common=15000 contract=30000"],
      ],
      facts: { women_only: true, size_sqm: 12.5, walk_minutes: 4 },
    },
  },
  {
    // Two lines a room; a women's toilet says nothing about who may live there.
    site: "interwhao",
    fixture: "interwhao-house",
    url: "https://www.interwhao.co.jp/g_sample.html",
    expect: {
      rooms: [
        ["201", 61000, null, "open", "2026-12-26", "common=21000 contract=25000 utilities=0"],
        ["305", 67000, 12, "soon", "2027-02-01", "common=21000 contract=25000 utilities=0"],
      ],
      facts: { women_only: true, aircon: true, bicycle_parking: true, walk_minutes: 8 },
    },
  },
  {
    // Only free rooms are priced, each floor has its own rule, and one has no working air conditioner.
    site: "zestshare",
    fixture: "zestshare-house",
    url: "https://www.zestshare.jp/sample-house/",
    expect: {
      rooms: [
        ["101", 65000, null, "open", "2026-12-26", "common=15000"],
        ["201", 48000, null, "open", "2026-12-26", "common=15000"],
      ],
      facts: { women_only: true, aircon: true, walk_minutes: 6 },
    },
  },
  {
    // The deposit's kept part is the cleaning fee; the monthly fee holds the bills.
    site: "r-share",
    fixture: "r-share-house",
    url: "https://r-share-house.com/property_information/sample-bunko/",
    expect: {
      rooms: [
        [
          "イ(101)",
          55000,
          7.4,
          "open",
          "2026-12-26",
          "cleaning=20000 common=15000 contract=55000 deposit=30000 utilities=0",
        ],
        [
          "ロ(102)",
          62000,
          9,
          "soon",
          "2027-01-15",
          "cleaning=20000 common=15000 contract=55000 deposit=30000 utilities=0",
        ],
      ],
      facts: { women_only: true, max_age: 39, foreigners_ok: true, walk_minutes: 7 },
    },
  },
  {
    // Rooms are tabled twice. A note states what is kept from the deposit, or only what returns.
    site: "fineselect",
    fixture: "fineselect-house",
    url: "https://fineselect.jp/sys/properties/view/9",
    expect: {
      rooms: [
        ["101", 61000, null, "open", "2026-12-26", "cleaning=10000 common=16000 deposit=30000"],
        ["202", 54000, null, "open", "2026-12-26", "common=16000 deposit=30000"],
      ],
      facts: { women_only: true, free_internet: true, foreigners_ok: true, walk_minutes: 9 },
    },
  },
  {
    // Key money in months is that many rents, and a house's own letting has no agent to pay.
    site: "share-place",
    fixture: "share-place-house",
    url: "https://rooms.rebita.co.jp/property/sp-sample/",
    expect: {
      rooms: [
        [
          "101",
          70000,
          11.5,
          "open",
          null,
          "agency=0 cleaning=30000 common=18000 deposit=60000 key_money=70000 renewal=44000",
        ],
        [
          "202",
          73000,
          12,
          "open",
          null,
          "agency=0 cleaning=30000 common=18000 deposit=60000 key_money=73000 renewal=44000",
        ],
      ],
      facts: { women_only: false, walk_minutes: 7 },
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
  {
    // Two shops' adverts of one numbered flat are one, on the cheaper terms.
    site: "chintai",
    fixture: "chintai-list",
    url: "https://www.chintai.net/list/area/tokyo/13101/?cd=1",
    expect: [
      ["/detail/bk/C000000020000000000000000002/", 124000, 6000, 124000, "zero", "2DK", 41.5, null],
      ["/detail/bk/C000000020000000000000000003/", 130000, "zero", "zero", 130000, "2K", 33, null],
    ],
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

// Their area lists show houses, not rooms.
test("tokyo-sharehouse reads its area list as houses", () => {
  const url = "https://tokyosharehouse.com/jpn/area/search/2/";
  const html = readFileSync(
    new URL("./fixtures/tokyo-sharehouse-list.html", import.meta.url),
    "utf8",
  );
  const result = read(pageTreeFromHtml(html), url, siteFor(url)!, NOW);

  expect(result.rejected).toEqual([]);
  expect(
    result.houses.map((house) => [
      house.url.replace(/^https:\/\/[^/]+/, ""),
      house.status,
      house.rentFromYen,
      house.rentToYen,
      house.stops.map((stop) => `${stop.station} ${stop.walkMinutes}`),
      house.facts.women_only,
      house.facts.max_age,
    ]),
  ).toEqual([
    ["/jpn/house/detail/9001/", "open", 52000, 68000, ["試作町 7", "見本橋 12"], false, 39],
    ["/jpn/house/detail/9002/", "soon", 61000, 61000, ["見本橋 9"], true, 49],
    ["/jpn/house/detail/9003/", "full", null, null, ["例ヶ丘 3"], false, undefined],
  ]);
});
