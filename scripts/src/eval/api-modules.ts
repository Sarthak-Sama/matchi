import { fileURLToPath } from "node:url";

import type { AreaFeatures, ModelParams } from "@tokyo/shared";
import type { Pool } from "pg";

export const repoPath = (relative: string): string =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

/** Loads a module of the API by file path: scripts must not depend on api, and a static import would leave this package's rootDir. */
export function importApiModule<Module>(file: string): Promise<Module> {
  return import(/* @vite-ignore */ repoPath(`api/src/${file}`)) as Promise<Module>;
}

export interface LocalFeatureStore {
  areas: AreaFeatures[];
  params: ModelParams;
  release: string | null;
}

export async function loadLocalFeatureStore(pool: Pool): Promise<LocalFeatureStore> {
  const { loadFeatureStore } = await importApiModule<{
    loadFeatureStore: (pool: Pool) => Promise<LocalFeatureStore>;
  }>("agent/feature-store.ts");
  return loadFeatureStore(pool);
}
