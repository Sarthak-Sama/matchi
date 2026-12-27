import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sha1 } from "../lib/hash.js";

export const repoPath = (relative: string): string =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

export const evalPath = (relative: string): string => repoPath(`scripts/src/eval/${relative}`);

// Private files are kept only in the main checkout, which every worktree shares.
export function privatePath(relative: string): string {
  const git = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return join(dirname(git.toString().trim()), "data/private", relative);
}

export function gitSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoPath("."),
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

export const catalogHash = (): string => sha1(readFileSync(repoPath("data/catalog.json")));
