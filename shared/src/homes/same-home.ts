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
  layout: string | null;
  sizeSqm: number | null;
  floor: number | null;
  builtYear: number | null;
  rentYen: number | null;
  photoHashes: readonly string[];
}

const SAME_PLACE_M = 50;
const SAME_SIZE_SQM = 0.05;
// Adverts of one flat ask rents a few percent apart. More than this is another flat.
const NEAR_RENT = 0.1;
// These sites give each flat a title of their own where others print the building's name.
const OWN_TITLES = new Set(["r-store"]);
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

// The building's name and the room's number, wherever the site puts them. A title of the site's own
// is not a building's name, and some shops write the number after the name: "グレース目白(302)".
export function placeNames(
  siteId: string,
  name: string | null,
  label: string | null,
): Pick<HomeIdentity, "buildingName" | "roomNumber"> {
  const isTitle = OWN_TITLES.has(siteId) || (label !== null && label === name);
  const inName = /[(（](\d{3,4})(?:号室)?[)）]\s*$/.exec(name ?? "")?.[1] ?? null;
  return {
    buildingName: isTitle ? null : name,
    roomNumber: roomNumberKey(label) === null ? (inName ?? label) : label,
  };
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

// Room 903 is on the ninth floor, for the sites that give only the number.
function floorOf({ floor, roomNumber }: HomeIdentity): number | null {
  const byNumber = /^[a-z]?(\d{1,2})\d{2}$/.exec(roomNumberKey(roomNumber) ?? "")?.[1];
  return floor ?? (byNumber ? Number(byNumber) : null);
}

function layoutKey(layout: string | null): string | null {
  const key = layout
    ?.normalize("NFKC")
    .toUpperCase()
    .replace(/\(.*$|\s+/g, "");
  return key?.includes("ワンルーム") ? "1R" : key || null;
}

// Two decimals, rounded either way. Neighbours in one building can be 0.05 m² apart.
const sameSizeExactly = (a: HomeIdentity, b: HomeIdentity): boolean =>
  known(a.sizeSqm, b.sizeSqm) && Math.abs(a.sizeSqm! - b.sizeSqm!) < 0.015;

const sameLayout = (a: HomeIdentity, b: HomeIdentity): boolean =>
  agree(layoutKey(a.layout), layoutKey(b.layout));

const nearRent = (a: HomeIdentity, b: HomeIdentity): boolean =>
  known(a.rentYen, b.rentYen) &&
  Math.abs(a.rentYen! - b.rentYen!) <= NEAR_RENT * Math.max(a.rentYen!, b.rentYen!);

// Something both adverts state about the room, and state differently.
function roomsConflict(a: HomeIdentity, b: HomeIdentity): boolean {
  if (placesConflict(a, b) || differ(a.floor, b.floor)) return true;
  if (sameRoomNumber(a, b)) return false;
  return (
    differ(roomNumberKey(a.roomNumber), roomNumberKey(b.roomNumber)) ||
    differ(floorOf(a), floorOf(b))
  );
}

const namesDiffer = (a: HomeIdentity, b: HomeIdentity): boolean =>
  differ(nameKey(a.buildingName), nameKey(b.buildingName));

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

// Without the building's name on both, everything else has to agree.
function sameWithoutName(a: HomeIdentity, b: HomeIdentity): boolean {
  if (!sameRoomNumber(a, b) || !sameSize(a, b)) return false;
  if (differ(layoutKey(a.layout), layoutKey(b.layout))) return false;
  if (!agree(a.wardCode, b.wardCode) && !shareStation(a, b)) return false;
  if (yearsApart(a, b) !== null) return nearRent(a, b);
  return shareStation(a, b) && sameLayout(a, b) && agree(a.rentYen, b.rentYen);
}

// Tying two homes into one hides a home, so a doubt always means two.
export function sameHome(a: HomeIdentity, b: HomeIdentity): boolean {
  if (roomsConflict(a, b)) return false;
  if (namesDiffer(a, b)) return spelledTwoWays(a, b);
  if (!sameBuilding(a, b)) return sameWithoutName(a, b);

  const sameNumber = sameRoomNumber(a, b);
  const sized = sameSize(a, b);
  const hashes = new Set(a.photoHashes);
  const signs = [
    sameNumber,
    sized && agree(a.rentYen, b.rentYen),
    new Set(b.photoHashes.filter((hash) => hashes.has(hash))).size >= 2,
  ];
  // The rent may differ between adverts of one room, and that difference is worth showing.
  return signs.filter(Boolean).length >= 2 || (sameNumber && sized);
}

// Two sites' adverts that agree on all they state, though no room number proves it. A building can
// hold several flats alike, so this counts only where neither site has a second one that fits.
export function mayBeSameHome(a: HomeIdentity, b: HomeIdentity): boolean {
  if (a.siteId === b.siteId || roomsConflict(a, b) || namesDiffer(a, b)) return false;
  if (!agree(floorOf(a), floorOf(b)) || !sameSizeExactly(a, b) || !sameLayout(a, b)) return false;
  const sameAddress = isExactBlock(a.addressBlock) && agree(a.addressBlock, b.addressBlock);
  // A different rent with no number to prove the match is usually the flat next door.
  if (!agree(a.rentYen, b.rentYen)) return false;
  return sameBuilding(a, b) || sameAddress || (shareStation(a, b) && yearsApart(a, b) === 0);
}
