import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isZip, writeFileAtomically } from "./download.js";

describe("isZip", () => {
  it("recognises the ZIP local file header and nothing shorter or different", () => {
    expect(isZip(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(true);
    expect(isZip(Buffer.from("<html>"))).toBe(false);
    expect(isZip(Buffer.from([0x50, 0x4b]))).toBe(false);
  });
});

describe("writeFileAtomically", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "download-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("leaves only the target file behind", async () => {
    const target = path.join(dir, "feed.zip");
    await writeFileAtomically(target, Buffer.from("payload"));
    expect(await readFile(target, "utf8")).toBe("payload");
    expect(await readdir(dir)).toEqual(["feed.zip"]);
  });
});
