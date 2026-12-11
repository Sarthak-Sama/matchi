import { readFile } from "node:fs/promises";

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === "ENOENT";
}

export async function readUserFile(
  filePath: string,
  command: string,
  howToCreate: string,
): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if (isMissing(err)) {
      throw new Error(`${command} — ${filePath} does not exist. ${howToCreate}`, { cause: err });
    }
    throw err;
  }
}

export async function readIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if (isMissing(err)) return undefined;
    throw err;
  }
}
