import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { repoPath } from "./api-modules.js";

export const sha1 = (content: string | Buffer): string =>
  createHash("sha1").update(content).digest("hex");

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

/** sha1 of data/catalog.json, the pinned source releases. */
export function dataRelease(): string {
  return sha1(readFileSync(repoPath("data/catalog.json")));
}
