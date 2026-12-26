import { parse } from "parse5";
import { expect, test } from "vitest";

import type { ReadResult, ReadRoom } from "../../contracts/hunt.js";
import { pageTreeFromDom, read, type DomNode } from "./index.js";

interface ParsedNode {
  nodeName: string;
  value?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: ParsedNode[];
}

const NODE_TYPES: Record<string, number> = { "#text": 3, "#comment": 8, "#document": 9 };
const domOf = (node: ParsedNode): DomNode => ({
  nodeType: NODE_TYPES[node.nodeName] ?? 1,
  nodeName: node.nodeName,
  textContent: node.value ?? null,
  childNodes: (node.childNodes ?? []).map(domOf),
  getAttribute: (name) => node.attrs?.find((a) => a.name === name)?.value ?? null,
});

const NOW = new Date("2026-12-26T03:00:00Z");
const readHtml = (html: string): ReadResult =>
  read(
    pageTreeFromDom(domOf(parse(html) as ParsedNode)),
    "https://homes.example/list",
    undefined,
    NOW,
  );

const money = (room: ReadRoom): (number | string | null)[] => {
  const fee = (key: "common" | "deposit" | "key_money"): number | string | null => {
    const stated = room.fees?.[key];
    return stated?.state === "known" ? stated.yen : (stated?.state ?? null);
  };
  return [room.rentYen, fee("common"), fee("deposit"), fee("key_money")];
};

const card = (rent: string, fee: string, more = ""): string =>
  `<li class="card"><h3><a href="/r/${rent}">青葉ハイツ</a></h3><p>賃料 <b>${rent}円</b></p>
   <p>管理費 ${fee}円</p><p>敷金 1ヶ月 / 礼金 なし</p><p>1K 25.5m²</p>${more}</li>`;
const cards = (count: number, last: string): string =>
  Array.from({ length: count }, (_, i) => card(`${80 + i},000`, "5,000")).join("") + last;

const PAGES: {
  name: string;
  html: string;
  rooms?: (number | string | null)[][];
  houses?: [string, number | null, number | null][];
  rejected?: string[];
}[] = [
  {
    name: "a list of cards, with a list of other homes below",
    html: `<h1>渋谷区の賃貸</h1><ul>${card("93,000", "5,000")}${card("88,000", "3,000")}</ul>
      <h2>近隣の物件</h2><ul>${card("51,000", "1,000")}${card("52,000", "1,000")}${card("53,000", "1,000")}</ul>`,
    rooms: [
      [93000, 5000, 93000, "zero"],
      [88000, 3000, 88000, "zero"],
    ],
  },
  {
    name: "a table whose header row names the columns",
    html: `<table><tr><th>部屋番号</th><th>共益費</th><th>賃料</th><th>敷金/礼金</th><th>面積</th></tr>
      <tr><td>101</td><td>10,000円</td><td>62,000円</td><td>1ヶ月/-</td><td>9.5㎡</td></tr>
      <tr><td>102</td><td>10,000円</td><td>6.5万円</td><td>-/50,000円</td><td>10㎡</td></tr></table>`,
    rooms: [
      [62000, 10000, 62000, "zero"],
      [65000, 10000, "zero", 50000],
    ],
  },
  {
    name: "a page about one room",
    html: `<h1>若葉コーポ 203号室</h1><div><p class="price">12.3万円</p><table>
      <tr><th>賃 料</th><td>123,000円</td><th>管理費</th><td>７，０００円</td></tr>
      <tr><th>敷金</th><td>1.5ヶ月</td><th>礼金</th><td>0円</td></tr>
      <tr><th>専有面積</th><td>40.2㎡</td><th>駐車場</th><td>20,000円</td></tr></table></div>`,
    rooms: [[123000, 7000, 184500, "zero"]],
  },
  {
    name: "a list of houses with rent ranges",
    html: `<h1>Share houses</h1>
      <div class="house"><h3><a href="/h/1">Maple House</a></h3><p>Rent ¥48,000 ~ ¥61,000</p><p>Shibuya Station 6 min walk</p><p>2 rooms available</p></div>
      <div class="house"><h3><a href="/h/2">Cedar House</a></h3><p>Rent ¥55,000 ~ ¥55,500</p><p>Ueno Station 3 min walk</p><p>Full</p></div>`,
    houses: [
      ["Maple House", 48000, 61000],
      ["Cedar House", 55000, 55500],
    ],
  },
  {
    name: "the fee in brackets after the rent",
    html: `<div class="b"><p>1K 25㎡</p><p>15.8万円（12,000円）</p></div>
      <div class="b"><p>1DK 31㎡</p><p>157,000円 / 18,000円</p></div>`,
    rooms: [
      [158000, 12000, null, null],
      [157000, 18000, null, null],
    ],
  },
  {
    name: "a stated total that contradicts the row",
    html: `<ul>${cards(10, card("99,000", "4,000", "<p>合計 113,000円</p>"))}</ul>`,
    rooms: Array.from({ length: 10 }, (_, i) => [80000 + i * 1000, 5000, 80000 + i * 1000, "zero"]),
    rejected: ["rent and fee don't add up to the stated total"],
  },
  {
    name: "rent and fee swapped",
    html: `<ul>${cards(10, card("12,000", "99,000"))}</ul>`,
    rooms: Array.from({ length: 10 }, (_, i) => [80000 + i * 1000, 5000, 80000 + i * 1000, "zero"]),
    rejected: ["the monthly fee is too large for the rent"],
  },
  {
    name: "a lounge's size as a room's size, on too many rows to trust the rest",
    html: `<h1>シェアハウス若葉</h1><table><tr><th>部屋</th><th>賃料</th><th>共益費</th><th>面積</th></tr>
      <tr><td>1</td><td>50,000円</td><td>9,000円</td><td>42㎡</td></tr>
      <tr><td>2</td><td>51,000円</td><td>9,000円</td><td>9㎡</td></tr></table>`,
    rejected: ["the size is not a likely room size", "too many rows on this page failed"],
  },
  {
    name: "figures inside a discount offer",
    html: `<ul>${card("93,000", "5,000", "<p>キャンペーン：最初の3ヶ月は賃料 73,000円！</p>")}
      ${card("88,000", "3,000", "<p>初月賃料 10,000円引き</p>")}</ul>`,
    rooms: [
      [93000, 5000, 93000, "zero"],
      [88000, 3000, 88000, "zero"],
    ],
  },
  {
    name: "no class names, and two rooms that are the same",
    html: `<div>${["101", "102", "102"]
      .map(
        (n) =>
          `<div><div>${n}号室</div><div><span>賃料</span><span>70,000円</span></div><div>共益費 4,000円</div></div>`,
      )
      .join("")}</div>`,
    rooms: [
      [70000, 4000, null, null],
      [70000, 4000, null, null],
      [70000, 4000, null, null],
    ],
  },
];

test("reads rooms with the right money from pages it has never seen, and drops what it can't trust", () => {
  for (const { name, html, rooms = [], houses = [], rejected = [] } of PAGES) {
    const result = readHtml(html);
    expect(result.rooms.map(money), name).toEqual(rooms);
    expect(
      result.houses.map((h) => [h.name, h.rentFromYen, h.rentToYen]),
      name,
    ).toEqual(houses);
    expect(
      result.rejected.map((r) => r.why),
      name,
    ).toEqual(rejected);
  }
});
