// pnpm check:private
// Fails when a word from data/private/words.txt is in a tracked file. Only the
// first characters of a word are printed, so the log gives nothing away.
// A line "!path/start" skips public data that holds such a word for its own reasons.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runIfMain } from "../lib/cli.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SHOWN = 3;

const tidy = (text: string): string => text.normalize("NFKC").toLowerCase();

export function findWords(text: string, words: readonly string[]) {
  const wanted = words.map((word) => [word, tidy(word)] as const);
  return text.split("\n").flatMap((line, i) => {
    const haystack = tidy(line);
    return wanted
      .filter(([, needle]) => haystack.includes(needle))
      .map(([word]) => ({ line: i + 1, word }));
  });
}

function trackedText(path: string): string | null {
  const file = `${ROOT}${path}`;
  // A tracked file may be deleted in the working tree, and a submodule is a folder.
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  const content = readFileSync(file);
  return content.includes(0) ? null : content.toString("utf8");
}

function main(): void {
  const list = `${ROOT}data/private/words.txt`;
  if (!existsSync(list)) {
    console.log("check:private skipped: data/private/words.txt is not here.");
    return;
  }
  const lines = readFileSync(list, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const words = lines.filter((line) => !line.startsWith("!"));
  const skipped = lines.filter((line) => line.startsWith("!")).map((line) => line.slice(1));
  const paths = execFileSync("git", ["ls-files", "-z"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((path) => path !== "" && !skipped.some((start) => path.startsWith(start)));
  let found = 0;
  for (const path of paths) {
    const text = trackedText(path);
    // A file name can give a word away too.
    const hits = [
      ...findWords(path, words).map((hit) => ({ ...hit, line: 0 })),
      ...(text === null ? [] : findWords(text, words)),
    ];
    for (const { line, word } of hits) {
      found++;
      let shownPath = path;
      for (const hidden of words) shownPath = shownPath.replaceAll(hidden, "…");
      console.error(`${shownPath}:${String(line)}: ${[...word].slice(0, SHOWN).join("")}…`);
    }
  }
  if (found > 0) {
    console.error(`check:private failed: ${String(found)} private words in tracked files.`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `check:private passed: ${String(words.length)} words, ${String(paths.length)} files.`,
  );
}

runIfMain(import.meta.url, main);
