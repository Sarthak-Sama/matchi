// Parses LIFULL HOME'S 家賃相場 pages (https://www.homes.co.jp/chintai/tokyo/<ward>-city/price/)
// into the rows of data/rent-reference.csv. The page's table gives the average
// asking rent in 万円 per layout (walking distance to the station 10 min or less,
// all building types and ages, management fee excluded), refreshed weekly.
import type { LayoutId } from "@tokyo/shared";

export const HOMES_BASE = "https://www.homes.co.jp/chintai/tokyo";

const FIRST_WARD_CODE = 13101;

/** HOME'S URL slug of each ward, in ward code order. */
const WARD_SLUGS = [
  "chiyoda",
  "chuo",
  "minato",
  "shinjuku",
  "bunkyo",
  "taito",
  "sumida",
  "koto",
  "shinagawa",
  "meguro",
  "ota",
  "setagaya",
  "shibuya",
  "nakano",
  "suginami",
  "toshima",
  "kita",
  "arakawa",
  "itabashi",
  "nerima",
  "adachi",
  "katsushika",
  "edogawa",
];

export const WARDS: readonly { code: string; slug: string }[] = WARD_SLUGS.map((slug, i) => ({
  code: String(FIRST_WARD_CODE + i),
  slug,
}));

export function wardUrl(slug: string): string {
  return `${HOMES_BASE}/${slug}-city/price/`;
}

export interface WardRentTable {
  /** Page label (ワンルーム, 1K, ...) to average rent in yen; a label the page shows as "-" is absent. */
  readonly byLabel: ReadonlyMap<string, number>;
}

const LABELS = [
  "ワンルーム",
  "1K",
  "1DK",
  "1LDK",
  "2K",
  "2DK",
  "2LDK",
  "3K",
  "3DK",
  "3LDK",
  "4K",
  "4DK",
];

export function parseWardPage(html: string): WardRentTable {
  const text = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, "|")
    .replace(/(\|\s*)+/g, "|");
  const start = text.indexOf("間取り|家賃相場|該当物件");
  if (start < 0) throw new Error("rent-reference: 家賃相場 table not found in page");
  const end = text.indexOf("※物件情報は常に更新", start);
  const table = text.slice(start, end < 0 ? start + 4000 : end);
  const byLabel = new Map<string, number>();
  for (const label of LABELS) {
    const m = new RegExp(`\\|${label}\\|([0-9.]+)\\|万円`).exec(table);
    if (m?.[1] !== undefined) byLabel.set(label, Math.round(Number(m[1]) * 10000));
  }
  if (byLabel.size === 0) throw new Error("rent-reference: no layout in the 家賃相場 table");
  return { byLabel };
}

export interface ReferenceRow {
  readonly wardCode: string;
  readonly layout: LayoutId;
  readonly medianRentYen: number;
  readonly note: string;
}

function twoRoomSource(twoK: number | undefined, twoDK: number | undefined): string {
  if (twoK !== undefined && twoDK !== undefined) return "2K/2DK mean";
  return twoK !== undefined ? "2K" : "2DK";
}

/**
 * Rows for the layouts the model knows. 2K and 2DK share the model's 2K_2DK
 * layout and enter as the mean of the two published figures.
 */
export function referenceRows(wardCode: string, table: WardRentTable, url: string): ReferenceRow[] {
  const note = (what: string) => `LIFULL HOME'S 家賃相場 ${what} ${url}`;
  const rows: ReferenceRow[] = [];
  const direct: readonly (readonly [string, LayoutId])[] = [
    ["ワンルーム", "1R"],
    ["1K", "1K"],
    ["1DK", "1DK"],
    ["1LDK", "1LDK"],
    ["2LDK", "2LDK"],
    ["3LDK", "3LDK"],
  ];
  for (const [label, layout] of direct) {
    const v = table.byLabel.get(label);
    if (v !== undefined)
      rows.push({ wardCode, layout, medianRentYen: v, note: note(`${label} average`) });
  }
  const twoK = table.byLabel.get("2K");
  const twoDK = table.byLabel.get("2DK");
  const published = [twoK, twoDK].filter((v): v is number => v !== undefined);
  if (published.length > 0) {
    const mean = Math.round(published.reduce((a, b) => a + b, 0) / published.length);
    rows.push({
      wardCode,
      layout: "2K_2DK",
      medianRentYen: mean,
      note: note(`${twoRoomSource(twoK, twoDK)} average`),
    });
  }
  return rows;
}

export const CSV_HEADER = "ward_code,layout,median_rent_yen,source_note,collected_on";

export function csvLine(row: ReferenceRow, collectedOn: string): string {
  return [row.wardCode, row.layout, String(row.medianRentYen), `"${row.note}"`, collectedOn].join(
    ",",
  );
}
