import type { LastTrainRow } from "./last-train/common.js";
import { fetchKeio } from "./last-train/keio.js";
import { fetchOdakyu } from "./last-train/odakyu.js";
import { fetchSeibu } from "./last-train/seibu.js";
import { fetchTokyu } from "./last-train/tokyu.js";

export async function fetchPrivateRailways(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const rows: LastTrainRow[] = [];
  for (const [name, fetcher] of [
    ["Keio", fetchKeio],
    ["Odakyu", fetchOdakyu],
    ["Seibu", fetchSeibu],
    ["Tokyu", fetchTokyu],
  ] as const) {
    const part = await fetcher(wanted);
    console.log(`fetch:last-train — ${name}: ${String(part.length)} station line directions`);
    rows.push(...part);
  }
  return rows;
}
