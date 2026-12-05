import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const repoPath = (relative: string): string => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

export const evalPath = (relative: string): string => repoPath(`scripts/src/eval/${relative}`);

export const sha1 = (content: string | Buffer): string => createHash('sha1').update(content).digest('hex');

export function gitSha(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoPath('.'), encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/** sha1 of data/catalog.json, the pinned source releases. Throws when the catalog is missing. */
export const catalogHash = (): string => sha1(readFileSync(repoPath('data/catalog.json')));
