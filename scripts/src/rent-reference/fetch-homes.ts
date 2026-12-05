// Builds data/rent-reference.csv for `pnpm import:rent-reference` from LIFULL
// HOME'S published 家賃相場 pages, one per ward (23 pages, 15 s apart, backing off when the site rate-limits).
// Raw pages are kept in data/raw/rent-reference/ so a rerun with --cached
// needs no network and the numbers can be audited.
//
//   pnpm tsx scripts/src/rent-reference/fetch-homes.ts            # fetch, save raw, write CSV
//   pnpm tsx scripts/src/rent-reference/fetch-homes.ts --cached   # rebuild the CSV from saved pages
//   --collected-on 2026-12-05  (date stamped on the rows; default today)
//
// The figures are asking-rent averages of current listings (walk <= 10 min to a
// station, management fee excluded), not medians and not signed leases.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { CSV_HEADER, WARD_SLUGS, csvLine, parseWardPage, referenceRows, wardUrl } from "./homes.js";
import type { ReferenceRow } from "./homes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const RAW_DIR = path.join(ROOT, "data/raw/rent-reference");
const OUT_CSV = path.join(ROOT, "data/rent-reference.csv");
const DELAY_MS = 15000;
const MAX_ATTEMPTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; rent-reference research script)";

function flagValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function pageHtml(slug: string, cached: boolean): Promise<string> {
  const file = path.join(RAW_DIR, `${slug}.html`);
  if (existsSync(file)) return readFile(file, "utf8");
  if (cached) throw new Error(`--cached: ${file} is missing`);
  const url = wardUrl(slug);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    const html = res.ok ? await res.text() : "";
    // An occasional 200 comes back with an empty body (a rate-limit challenge); wait longer and ask again.
    if (html.includes("間取り") && html.includes("家賃相場")) {
      await writeFile(file, html);
      await sleep(DELAY_MS);
      return html;
    }
    console.warn(`${url}: HTTP ${String(res.status)}, ${String(html.length)} bytes (attempt ${String(attempt)})`);
    await sleep(60000 * attempt);
  }
  throw new Error(`${url}: no usable page after ${String(MAX_ATTEMPTS)} attempts`);
}

async function main(): Promise<void> {
  const cached = process.argv.includes("--cached");
  const collectedOn = flagValue("--collected-on") ?? new Date().toISOString().slice(0, 10);
  await mkdir(RAW_DIR, { recursive: true });
  const lines: string[] = [];
  let count = 0;
  for (const [code, slug] of WARD_SLUGS) {
    const html = await pageHtml(slug, cached);
    const rows: ReferenceRow[] = referenceRows(code, parseWardPage(html), wardUrl(slug));
    for (const row of rows) lines.push(csvLine(row, collectedOn));
    count += rows.length;
    console.log(`${code} ${slug}: ${String(rows.length)} layouts`);
  }
  await writeFile(OUT_CSV, `${CSV_HEADER}\n${lines.join("\n")}\n`);
  console.log(`wrote ${String(count)} rows to ${OUT_CSV}`);
}

await main();
