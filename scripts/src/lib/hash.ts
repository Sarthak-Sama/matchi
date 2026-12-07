import { createHash } from "node:crypto";

export const sha1 = (content: string | Buffer): string =>
  createHash("sha1").update(content).digest("hex");
