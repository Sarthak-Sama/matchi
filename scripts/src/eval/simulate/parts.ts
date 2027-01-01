import { fork } from "node:child_process";
import { availableParallelism } from "node:os";

const MAX_PARTS = 4;
const PART_ENV = "EVAL_PART";

export interface Part {
  index: number;
  count: number;
}

export function currentPart(): Part | null {
  const raw = process.env[PART_ENV];
  if (raw === undefined) return null;
  const [index, count] = raw.split("/").map(Number);
  return { index: index!, count: count! };
}

export const inPart = (part: Part, unit: number): boolean => unit % part.count === part.index;

export function sendPart(results: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    process.send!(results, undefined, undefined, (error) => (error ? reject(error) : resolve()));
  });
}

function runPart<T>(index: number, count: number): Promise<T[]> {
  return new Promise((resolve, reject) => {
    let results: T[] | null = null;
    const child = fork(process.argv[1]!, process.argv.slice(2), {
      env: { ...process.env, [PART_ENV]: `${index}/${count}` },
      serialization: "advanced",
    });
    child.on("message", (message) => (results = message as T[]));
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0 && results !== null) resolve(results);
      else reject(new Error(`Part ${index + 1} of ${count} stopped with code ${code}`));
    });
  });
}

// Runs this same script once per part and puts the units back in their usual order.
export async function runInParts<T>(most = MAX_PARTS): Promise<T[]> {
  const count = Math.max(1, Math.min(most, Math.floor(availableParallelism() / 2)));
  const parts = await Promise.all(
    Array.from({ length: count }, (_, index) => runPart<T>(index, count)),
  );
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  return Array.from(
    { length: total },
    (_, unit) => parts[unit % count]![Math.floor(unit / count)]!,
  );
}
