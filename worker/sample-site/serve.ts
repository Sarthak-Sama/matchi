// An invented operator's website, for trying the crawl on something we control.
//
//   node worker/sample-site/serve.ts [--data copy-of-homes.json] [--port 4611]
//
// The data file is read again for every request, so editing it changes the site at once:
// - open or close a room: its "state" is "open", "soon" (with "opensOn") or "full", or take it out
// - corrupt a figure: change "rentYen" and leave "totalYen", so the page no longer adds up
// - "depositYen" left out means the page does not say
// - set the house's "changedAt" too: the sitemap prints it, and an unchanged home is not read again
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { crc32, deflateSync } from "node:zlib";

interface Room {
  no: string;
  state: "open" | "soon" | "full";
  opensOn?: string;
  rentYen: number;
  feeYen: number;
  totalYen: number;
  depositYen?: number;
  sqm: number;
}
interface House {
  id: string;
  kind: "share_house" | "apartment";
  name: string;
  address: string;
  stops: [name: string, walkMinutes: number][];
  builtYear: number;
  changedAt: string;
  photos: number;
  rooms: Room[];
}

const { values } = parseArgs({
  options: {
    data: { type: "string", default: fileURLToPath(new URL("homes.json", import.meta.url)) },
    port: { type: "string", default: "4611" },
  },
});
const origin = `http://127.0.0.1:${values.port}`;
const houses = (): House[] =>
  (JSON.parse(readFileSync(values.data, "utf8")) as { houses: House[] }).houses;

const yen = (amount: number): string => `${amount.toLocaleString("en")}円`;
const PHOTO_LABELS = ["居室", "キッチン", "リビング", "浴室"];

function deposit({ depositYen }: Room): string {
  if (depositYen === undefined) return "お問い合わせください";
  return depositYen === 0 ? "なし" : yen(depositYen);
}

function state(room: Room): string {
  if (room.state === "full") return "満室";
  return room.state === "open" ? "空室" : `空室予定 ${room.opensOn!.replaceAll("-", "/")}`;
}

const pathOf = (house: House): string =>
  `/${house.kind === "apartment" ? "apartment" : "house"}/${house.id}`;

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head>
<body><main>${body}</main></body></html>`;

function housePage(house: House): string {
  const free = house.rooms.filter((room) => room.state !== "full").length;
  const rows = house.rooms.map(
    (room) => `<tr class="room"><td>${room.no}号室</td><td>${state(room)}</td>
<td>賃料 ${yen(room.rentYen)}</td><td>共益費 ${yen(room.feeYen)}</td>
<td>合計 ${yen(room.totalYen)}</td><td>敷金 ${deposit(room)}</td><td>${room.sqm}㎡</td></tr>`,
  );
  const photos = Array.from(
    { length: house.photos },
    (_, i) => `<img src="/photo/${house.id}-${i}.png" alt="${PHOTO_LABELS[i % 4]}">`,
  );
  const stops = house.stops.map(([name, walk]) => `<li>${name}駅 徒歩${walk}分</li>`);
  return page(
    house.name,
    `<h1>${house.name}</h1><p>住所：${house.address}</p><ul>${stops.join("")}</ul>
<p>築年：${house.builtYear}年</p><div class="photos">${photos.join("")}</div>
<p>空室数：${free}</p><table class="rooms"><tbody>${rows.join("\n")}</tbody></table>`,
  );
}

function sitemap(): string {
  const urls = houses().map(
    (house) =>
      `<url><loc>${origin}${pathOf(house)}</loc><lastmod>${house.changedAt}</lastmod></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("\n")}</urlset>`;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

// A plain wall and floor. Enough to be opened and turned into numbers.
function photo(name: string): Buffer {
  const [width, height] = [320, 240];
  const tone = [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 97, 7);
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (1 + width * 3) + 1 + x * 3;
      const isFloor = y > 160;
      rows[at] = (isFloor ? 130 : 200) + ((tone + x) % 40);
      rows[at + 1] = (isFloor ? 90 : 195) + (tone % 40);
      rows[at + 2] = (isFloor ? 50 : 180) + ((tone + y) % 30);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function answer(path: string): { type: string; body: string | Buffer } | null {
  const html = "text/html; charset=utf-8";
  if (path === "/robots.txt")
    return { type: "text/plain", body: "User-agent: *\nDisallow: /admin" };
  if (path === "/sitemap.xml") return { type: "application/xml", body: sitemap() };
  if (path.startsWith("/photo/")) return { type: "image/png", body: photo(path) };
  if (path === "/") {
    const links = houses().map((house) => `<li><a href="${pathOf(house)}">${house.name}</a></li>`);
    return { type: html, body: page("見本の家", `<h1>見本の家</h1><ul>${links.join("")}</ul>`) };
  }
  const house = houses().find((one) => pathOf(one) === path);
  return house ? { type: html, body: housePage(house) } : null;
}

createServer((request, response) => {
  const path = new URL(request.url ?? "/", origin).pathname;
  const found = answer(path);
  console.log(`${new Date().toISOString()} ${found ? 200 : 404} ${path}`);
  response.writeHead(found ? 200 : 404, { "content-type": found?.type ?? "text/plain" });
  response.end(found?.body ?? "Not found");
}).listen(Number(values.port), "127.0.0.1", () => console.log(`Sample site on ${origin}`));
