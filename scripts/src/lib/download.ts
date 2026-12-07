import { rename, writeFile } from "node:fs/promises";

const ZIP_LOCAL_HEADER_MAGIC = 0x04034b50;

export function isZip(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes.readUInt32LE(0) === ZIP_LOCAL_HEADER_MAGIC;
}

export async function writeFileAtomically(target: string, bytes: Buffer): Promise<void> {
  const partial = `${target}.partial`;
  await writeFile(partial, bytes);
  await rename(partial, target);
}
