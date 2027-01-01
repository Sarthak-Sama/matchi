// Reads the photos cut off a person's screen. Not a queued job: a job's row would hold the
// pictures, and nothing may. The API sends them here, they are read in memory, and numbers go back.
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { SCREEN_CROPS } from "@tokyo/shared";
import type { Pool } from "pg";
import { z } from "zod";

import { readScreenPhotos } from "./understand/house-style.js";

const MAX_BODY_BYTES = SCREEN_CROPS.perHome * SCREEN_CROPS.bytes * 2;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const LookSchema = z.object({
  shareHouse: z.boolean(),
  yearBuilt: z.number().int().nullable(),
  crops: z.array(z.string()).min(1).max(SCREEN_CROPS.perHome),
});

export type ScreenLooks = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

// A web page in a browser always names its origin, so none can reach this through the person's own
// machine. Without a shared secret only this computer may ask.
function mayAsk(request: IncomingMessage, secret: string | undefined): boolean {
  if (request.headers.origin !== undefined) return false;
  if (!secret) return LOOPBACK.has(request.socket.remoteAddress ?? "");
  const given = Buffer.from(request.headers.authorization ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function screenLooks(db: Pool, secret?: string): ScreenLooks {
  // The photo model takes much memory, so one look at a time.
  let queue: Promise<unknown> = Promise.resolve();
  return async (request, response) => {
    const refuse = (status: number): void => void response.writeHead(status).end();
    try {
      if (request.method !== "POST" || !mayAsk(request, secret)) return refuse(403);
      const body = await bodyOf(request);
      if (body === null) return refuse(413);
      const { crops, ...home } = LookSchema.parse(JSON.parse(body));
      const look = queue.then(() =>
        readScreenPhotos(
          db,
          home,
          crops.map((crop) => Buffer.from(crop, "base64")),
        ),
      );
      queue = look.catch(() => undefined);
      const reading = await look;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ reading }));
    } catch (error) {
      // The name only: a message could quote what was sent.
      console.warn(`look at screen failed: ${error instanceof Error ? error.name : "error"}`);
      refuse(error instanceof z.ZodError || error instanceof SyntaxError ? 400 : 500);
    }
  };
}
