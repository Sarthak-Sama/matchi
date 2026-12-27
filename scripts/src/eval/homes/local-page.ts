// A page on this computer that asks one question after another, with photos to look at.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname } from "node:path";

import { evalPath } from "../repo.js";

const MAX_BODY_CHARS = 2000;

export interface Asked {
  id: string;
  title: string;
  // The photos are choices themselves when `pick` is set, one for each photo.
  photos: { id: string; url: string; alt: string }[];
  pick: boolean;
  choices: { key: string; label: string; value: string }[];
}

export interface Progress {
  done: number;
  needed: number;
  notice: string | null;
  // Null when there is nothing left to ask.
  question: Asked | null;
}

export interface Questions {
  next(): Promise<Progress>;
  // `value` is a choice's value, or the id of the picked photo.
  answer(id: string, value: string): Promise<void>;
  photoFailed(photoId: string): Promise<void>;
  // Forgets the last answer, so that it is asked again.
  undo(): Promise<void>;
  score(): Promise<string>;
}

export function readPrivate<T>(file: string, empty: T): T {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : empty;
}

// Written beside the file and then renamed, so a stopped process never leaves half a file.
export function writePrivate(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
}

const isLocal = (host: string | undefined): boolean =>
  /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? "");

// Blocks other sites open in the same browser from reading or writing answers.
const isLocalRequest = ({ headers }: IncomingMessage): boolean =>
  isLocal(headers.host) &&
  (headers.origin === undefined || isLocal(headers.origin.replace(/^http:\/\//, "")));

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > MAX_BODY_CHARS) throw new Error("Too much was sent");
  }
  return JSON.parse(body) as Record<string, unknown>;
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; img-src https: http://127.0.0.1:* http://localhost:*; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
};

const textOf = (value: unknown): string => {
  if (typeof value !== "string") throw new Error("That answer could not be read");
  return value;
};

async function respond(
  questions: Questions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!isLocalRequest(request)) return void response.writeHead(403).end("This computer only");
  const json = (value: unknown): void =>
    void response
      .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(value));
  switch (`${String(request.method)} ${String(request.url)}`) {
    case "GET /":
      return void response
        .writeHead(200, PAGE_HEADERS)
        .end(readFileSync(evalPath("homes/pairs.html"), "utf8"));
    case "GET /api/next":
      return json(await questions.next());
    case "POST /api/answer": {
      const { id, value } = await readBody(request);
      await questions.answer(textOf(id), textOf(value));
      return json(await questions.next());
    }
    case "POST /api/photo-failed": {
      await questions.photoFailed(textOf((await readBody(request))["id"]));
      return json(await questions.next());
    }
    case "POST /api/undo":
      await questions.undo();
      return json(await questions.next());
    case "POST /api/score":
      return json({ text: await questions.score() });
    default:
      return void response.writeHead(404).end("Not found");
  }
}

// Runs until Ctrl-C.
export async function servePage(questions: Questions, port: number): Promise<void> {
  // One at a time, so two quick answers can't both be written over the same file.
  let last: Promise<void> = Promise.resolve();
  const server = createServer((request, response) => {
    last = last
      .then(() => respond(questions, request, response))
      .catch((error: unknown) => {
        response.writeHead(400).end(error instanceof Error ? error.message : "Something failed");
      });
  });
  server.listen(port, "127.0.0.1", () =>
    console.log(
      `Open http://127.0.0.1:${String(port)} in your browser.\nEvery answer is saved at once. Press Ctrl-C here to stop, and come back at any time.`,
    ),
  );
  await new Promise((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
    server.once("error", (error) => {
      console.error(error.message);
      process.exitCode = 1;
      resolve(null);
    });
  });
  server.close();
  server.closeAllConnections();
}
