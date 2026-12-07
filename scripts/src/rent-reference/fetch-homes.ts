// Builds data/rent-reference.csv for `pnpm import:rent-reference` from LIFULL HOME'S published 家賃相場
// pages, one per ward (23 pages, 15 s apart, backing off when the site rate-limits). Raw pages are kept
// in data/raw/rent-reference/ so the numbers can be audited; with --cached nothing is fetched.
// --collected-on DATE stamps the rows (default today).
//
// The figures are asking-rent averages of current listings (walk <= 10 min to a station,
// management fee excluded), not medians and not signed leases.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { DATA_DIR } from "../data-catalog.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { CSV_HEADER, WARDS, csvLine, parseWardPage, referenceRows, wardUrl } from "./homes.js";

const RAW_DIR = path.join(DATA_DIR, "raw/rent-reference");
const OUT_CSV = path.join(DATA_DIR, "rent-reference.csv");
const DELAY_MS = 15_000;
const BACKOFF_MS = 60_000;
const MAX_ATTEMPTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; rent-reference research script)";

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
    console.warn(
      `${url}: HTTP ${String(res.status)}, ${String(html.length)} bytes (attempt ${String(attempt)})`,
    );
    await sleep(BACKOFF_MS * attempt);
  }
  throw new Error(`${url}: no usable page after ${String(MAX_ATTEMPTS)} attempts`);
}

async function main(argv: readonly string[]): Promise<void> {
  const cached = argv.includes("--cached");
  const collectedOn =
    parseFlagValue(argv, "--collected-on") ?? new Date().toISOString().slice(0, 10);
  await mkdir(RAW_DIR, { recursive: true });
  const lines: string[] = [];
  let count = 0;
  for (const { code, slug } of WARDS) {
    const html = await pageHtml(slug, cached);
    const rows = referenceRows(code, parseWardPage(html), wardUrl(slug));
    for (const row of rows) lines.push(csvLine(row, collectedOn));
    count += rows.length;
    console.log(`${code} ${slug}: ${String(rows.length)} layouts`);
  }
  await writeFile(OUT_CSV, `${CSV_HEADER}\n${lines.join("\n")}\n`);
  console.log(`wrote ${String(count)} rows to ${OUT_CSV}`);
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
