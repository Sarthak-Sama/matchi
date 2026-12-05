import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isZip, writeFileAtomically } from "./lib/download.js";

export interface CatalogEntry {
  readonly id: string;
  readonly dataset:
    | "N03"
    | "N02"
    | "L01"
    | "A55"
    | "ESTAT_BOUNDARY"
    | "JP_POST_ROME"
    | "TMG_QUAKE_RISK"
    | "A31A"
    | "MPD_CRIME";
  readonly release: string;
  readonly url: string;
  readonly archive: string;
  readonly sourceDate: string;
  readonly sha256: string;
}

interface Catalog {
  readonly version: number;
  readonly datasets: readonly CatalogEntry[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_DIR = path.join(root, "data");
export const CATALOG_PATH = path.join(DATA_DIR, "catalog.json");
export const RAW_MLIT_DIR = path.join(DATA_DIR, "raw", "mlit");
export const RAW_ESTAT_BOUNDARY_DIR = path.join(DATA_DIR, "raw", "estat-boundaries");
export const RAW_JP_POST_DIR = path.join(DATA_DIR, "raw", "japanpost");
export const RAW_SAFETY_DIR = path.join(DATA_DIR, "raw", "safety");

const RAW_DIR_BY_DATASET: Readonly<Record<CatalogEntry["dataset"], string>> = {
  N03: RAW_MLIT_DIR,
  N02: RAW_MLIT_DIR,
  L01: RAW_MLIT_DIR,
  A55: RAW_MLIT_DIR,
  ESTAT_BOUNDARY: RAW_ESTAT_BOUNDARY_DIR,
  JP_POST_ROME: RAW_JP_POST_DIR,
  TMG_QUAKE_RISK: RAW_SAFETY_DIR,
  A31A: RAW_SAFETY_DIR,
  MPD_CRIME: RAW_SAFETY_DIR,
};

export async function loadDataCatalog(): Promise<readonly CatalogEntry[]> {
  const raw = await readFile(CATALOG_PATH, "utf8");
  const catalog = JSON.parse(raw) as Catalog;
  if (catalog.version !== 1 || !Array.isArray(catalog.datasets)) {
    throw new Error("data/catalog.json: unsupported catalog format");
  }
  const seen = new Set<string>();
  for (const entry of catalog.datasets) {
    if (
      !entry.id ||
      !entry.url.startsWith("https://") ||
      !entry.archive ||
      !entry.sourceDate ||
      !entry.sha256
    ) {
      throw new Error(`data/catalog.json: invalid entry ${entry.id || "(missing id)"}`);
    }
    if (seen.has(entry.id)) throw new Error(`data/catalog.json: duplicate id ${entry.id}`);
    seen.add(entry.id);
  }
  return catalog.datasets;
}

export function isVerifiedChecksum(value: string): boolean {
  return /^[a-f0-9]{64}$/i.test(value);
}

export async function sha256File(file: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

export function catalogEntry(entries: readonly CatalogEntry[], id: string): CatalogEntry {
  const entry = entries.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`catalog is missing ${id}`);
  return entry;
}

async function verifyZip(file: string): Promise<void> {
  if (!isZip(await readFile(file))) {
    throw new Error(`${file}: downloaded file is not a ZIP archive`);
  }
}

export async function prepareArchives(entries: readonly CatalogEntry[]): Promise<void> {
  for (const dir of new Set(Object.values(RAW_DIR_BY_DATASET))) {
    await mkdir(dir, { recursive: true });
  }
  for (const entry of entries) {
    if (!isVerifiedChecksum(entry.sha256)) {
      throw new Error(
        `catalog entry ${entry.id} has no verified SHA-256; update data/catalog.json before downloading`,
      );
    }
    const target = path.join(RAW_DIR_BY_DATASET[entry.dataset], entry.archive);
    try {
      await stat(target);
    } catch {
      const response = await fetch(entry.url);
      if (!response.ok)
        throw new Error(`${entry.id}: download failed (${response.status} ${response.statusText})`);
      await writeFileAtomically(target, Buffer.from(await response.arrayBuffer()));
    }
    if (entry.archive.endsWith(".zip")) await verifyZip(target);
    const actual = await sha256File(target);
    if (actual !== entry.sha256.toLowerCase()) {
      throw new Error(
        `${entry.id}: SHA-256 mismatch for ${target}; expected ${entry.sha256}, got ${actual}`,
      );
    }
  }
}
