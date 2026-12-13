import { readFile } from "node:fs/promises";

export function isFileNotFound(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

export async function readUserFile(
  filePath: string,
  command: string,
  howToCreate: string,
): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if (isFileNotFound(err)) {
      throw new Error(`${command} — ${filePath} does not exist. ${howToCreate}`, { cause: err });
    }
    throw err;
  }
}

export async function readIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if (isFileNotFound(err)) return undefined;
    throw err;
  }
}
