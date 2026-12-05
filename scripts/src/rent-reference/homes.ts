// Parses LIFULL HOME'S 家賃相場 pages (https://www.homes.co.jp/chintai/tokyo/<ward>-city/price/)
// into the rows of data/rent-reference.csv. The page's table gives the average
// asking rent in 万円 per layout (walking distance to the station 10 min or less,
// all building types and ages, management fee excluded), refreshed weekly.
import type { LayoutId } from "@tokyo/shared";

export const HOMES_BASE = "https://www.homes.co.jp/chintai/tokyo";

/** Ward code -> HOME'S URL slug, in code order 13101..13123. */
export const WARD_SLUGS: readonly (readonly [string, string])[] = [
  ["13101", "chiyoda"],
  ["13102", "chuo"],
  ["13103", "minato"],
  ["13104", "shinjuku"],
  ["13105", "bunkyo"],
  ["13106", "taito"],
  ["13107", "sumida"],
  ["13108", "koto"],
  ["13109", "shinagawa"],
  ["13110", "meguro"],
  ["13111", "ota"],
  ["13112", "setagaya"],
  ["13113", "shibuya"],
  ["13114", "nakano"],
  ["13115", "suginami"],
  ["13116", "toshima"],
  ["13117", "kita"],
  ["13118", "arakawa"],
  ["13119", "itabashi"],
  ["13120", "nerima"],
  ["13121", "adachi"],
  ["13122", "katsushika"],
  ["13123", "edogawa"],
];

export function wardUrl(slug: string): string {
  return `${HOMES_BASE}/${slug}-city/price/`;
}

export interface WardRentTable {
  /** Page label (ワンルーム, 1K, ...) to average rent in yen; a label the page shows as "-" is absent. */
  readonly byLabel: ReadonlyMap<string, number>;
}

const LABELS = ["ワンルーム", "1K", "1DK", "1LDK", "2K", "2DK", "2LDK", "3K", "3DK", "3LDK", "4K", "4DK"];

/** Reads the 間取り / 家賃相場 table out of a page's HTML. Throws when the table is missing. */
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
    if (v !== undefined) rows.push({ wardCode, layout, medianRentYen: v, note: note(`${label} average`) });
  }
  const k = table.byLabel.get("2K");
  const dk = table.byLabel.get("2DK");
  const both = [k, dk].filter((v): v is number => v !== undefined);
  if (both.length > 0) {
    const mean = Math.round(both.reduce((a, b) => a + b, 0) / both.length);
    rows.push({
      wardCode,
      layout: "2K_2DK",
      medianRentYen: mean,
      note: note(`${both.length === 2 ? "2K/2DK mean" : k !== undefined ? "2K" : "2DK"} average`),
    });
  }
  return rows;
}

export const CSV_HEADER = "ward_code,layout,median_rent_yen,source_note,collected_on";

export function csvLine(row: ReferenceRow, collectedOn: string): string {
  return [row.wardCode, row.layout, String(row.medianRentYen), `"${row.note}"`, collectedOn].join(",");
}
