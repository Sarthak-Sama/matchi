import { haversineMeters } from "../domain/geo.js";

export interface HomeIdentity {
  siteId: string;
  buildingName: string | null;
  stations: readonly string[];
  wardCode: string | null;
  addressBlock: string | null;
  // Only a place the site itself gave. A point borrowed from the station is not one.
  lat: number | null;
  lon: number | null;
  roomNumber: string | null;
  sizeSqm: number | null;
  floor: number | null;
  builtYear: number | null;
  rentYen: number | null;
  photoHashes: readonly string[];
}

const SAME_PLACE_M = 50;
const SAME_SIZE_SQM = 0.05;
const JUST_A_KIND = /^(?:賃貸)?(?:アパ-ト|マンション|コ-ポ|ハイツ|一戸建て?|戸建て?|テラスハウス)$/;

export function nameKey(name: string | null): string | null {
  if (!name) return null;
  const key = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^)]*\)|【[^】]*】|\[[^\]]*\]/g, "")
    .replace(/[\u2010-\u2015\u2212\u2500\u30fc\uff70]/g, "-")
    .replace(/[\s・·.,'’]+/g, "");
  if (!/[\p{L}\p{N}]/u.test(key) || /[*＊●○〇]{2}/.test(key) || JUST_A_KIND.test(key)) return null;
  return key;
}

// Null for a hidden number (＊＊＊号室) or a label that is not a number at all.
export function roomNumberKey(label: string | null): string | null {
  if (!label) return null;
  const key = label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^(?:room|no\.?|#|部屋番号:?)+/, "")
    .replace(/(?:号室|号|室)$/, "")
    .replace(/[\u2010-\u2015\u2212\u30fc_]/g, "-");
  const match = /^([a-z]{0,2})-?0*(\d{1,4})(?:-?([a-z]|\d{1,2}))?$/.exec(key);
  return match ? `${match[1]}${match[2]}${match[3] ? `-${match[3]}` : ""}` : null;
}

const KANJI_DIGITS = "〇一二三四五六七八九";
function kanjiNumber(text: string): string {
  const [tens, ones] = text.includes("十") ? text.split("十") : ["", text];
  const ten = text.includes("十") ? (tens ? KANJI_DIGITS.indexOf(tens) : 1) * 10 : 0;
  return String(ten + (ones ? KANJI_DIGITS.indexOf(ones) : 0));
}

// "恵比寿一丁目2番3号 201" to "恵比寿1-2-3". Null when no number is given.
export function addressBlock(address: string | null): string | null {
  if (!address) return null;
  const text = address
    .normalize("NFKC")
    .replace(/^.*?区/, "")
    .replace(/\s+/g, "")
    .replace(/[\u2010-\u2015\u2212\u30fc](?=\d)/g, "-")
    .replace(
      /([一二三四五六七八九十]{1,3})丁目/g,
      (_, number: string) => `${kanjiNumber(number)}丁目`,
    )
    .replace(/(\d)(?:丁目|番地?の?|号)(?=\d)/g, "$1-");
  const match = /^([^\d]{1,20}?)(\d+(?:-\d+){0,2})/.exec(text);
  return match ? `${match[1]}${match[2]}` : null;
}

const known = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null;
const agree = <T>(a: T | null, b: T | null): boolean => known(a, b) && a === b;
const differ = <T>(a: T | null, b: T | null): boolean => known(a, b) && a !== b;

// One advert may give the street and the other the house number too.
function blocksDiffer(a: string | null, b: string | null): boolean {
  if (!known(a, b)) return false;
  return !`${a}-`.startsWith(`${b}-`) && !`${b}-`.startsWith(`${a}-`);
}

const isExactBlock = (block: string | null): boolean => /\d+-\d+/.test(block ?? "");

const metersApart = (a: HomeIdentity, b: HomeIdentity): number | null => {
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return null;
  return haversineMeters(a.lat, a.lon, b.lat, b.lon);
};

const shareStation = (a: HomeIdentity, b: HomeIdentity): boolean =>
  a.stations.some((station) => b.stations.includes(station));

const sameSize = (a: HomeIdentity, b: HomeIdentity): boolean =>
  known(a.sizeSqm, b.sizeSqm) && Math.abs(a.sizeSqm! - b.sizeSqm!) <= SAME_SIZE_SQM + 1e-6;

const yearsApart = (a: HomeIdentity, b: HomeIdentity): number | null =>
  known(a.builtYear, b.builtYear) ? Math.abs(a.builtYear! - b.builtYear!) : null;

// Something both adverts state about the building, and state differently.
function placesConflict(a: HomeIdentity, b: HomeIdentity): boolean {
  if (differ(a.wardCode, b.wardCode) || blocksDiffer(a.addressBlock, b.addressBlock)) return true;
  if ((yearsApart(a, b) ?? 0) > 1 || (metersApart(a, b) ?? 0) > SAME_PLACE_M * 4) return true;
  return a.stations.length > 0 && b.stations.length > 0 && !shareStation(a, b);
}

export function buildingsDiffer(a: HomeIdentity, b: HomeIdentity): boolean {
  return differ(nameKey(a.buildingName), nameKey(b.buildingName)) || placesConflict(a, b);
}

export function sameBuilding(a: HomeIdentity, b: HomeIdentity): boolean {
  if (!agree(nameKey(a.buildingName), nameKey(b.buildingName)) || placesConflict(a, b))
    return false;
  const meters = metersApart(a, b);
  return meters === null ? shareStation(a, b) : meters <= SAME_PLACE_M || shareStation(a, b);
}

function sameRoomNumber(a: HomeIdentity, b: HomeIdentity): boolean {
  return agree(roomNumberKey(a.roomNumber), roomNumberKey(b.roomNumber));
}

function spelledTwoWays(a: HomeIdentity, b: HomeIdentity): boolean {
  return (
    a.siteId === b.siteId &&
    sameRoomNumber(a, b) &&
    sameSize(a, b) &&
    agree(a.floor, b.floor) &&
    isExactBlock(a.addressBlock) &&
    agree(a.addressBlock, b.addressBlock)
  );
}

// Tying two homes into one hides a home, so a doubt always means two.
export function sameHome(a: HomeIdentity, b: HomeIdentity): boolean {
  if (placesConflict(a, b) || differ(a.floor, b.floor)) return false;
  if (differ(roomNumberKey(a.roomNumber), roomNumberKey(b.roomNumber))) return false;
  if (differ(nameKey(a.buildingName), nameKey(b.buildingName))) return spelledTwoWays(a, b);

  const sameNumber = sameRoomNumber(a, b);
  const sized = sameSize(a, b);
  if (sameBuilding(a, b)) {
    const hashes = new Set(a.photoHashes);
    const signs = [
      sameNumber,
      sized && agree(a.rentYen, b.rentYen),
      new Set(b.photoHashes.filter((hash) => hashes.has(hash))).size >= 2,
    ];
    // The rent may differ between adverts of one room, and that difference is worth showing.
    return signs.filter(Boolean).length >= 2 || (sameNumber && sized);
  }
  const years = yearsApart(a, b);
  return agree(a.wardCode, b.wardCode) && sameNumber && sized && years !== null && years <= 1;
}
