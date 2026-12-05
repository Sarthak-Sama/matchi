import type { Config } from "./config.js";

/** Production on a direct (non-pooler) Neon host with more than the 2 connections it allows each instance. */
export function poolWarning(config: Config): string | null {
  if (config.NODE_ENV !== "production" || config.DATABASE_POOL_MAX <= 2) return null;
  if (config.DATABASE_URL.includes("-pooler")) return null;
  return `DATABASE_POOL_MAX is ${String(config.DATABASE_POOL_MAX)} but the database host is not a "-pooler" host; use the pooler URL or set DATABASE_POOL_MAX=2`;
}
