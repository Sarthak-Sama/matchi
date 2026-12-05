import type { AgentStreamEvent } from "@tokyo/shared";
import type { FastifyReply } from "fastify";
import { PassThrough } from "node:stream";

function formatSse(event: AgentStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** Starts the event-stream response; `emit` writes nothing once the stream has ended. */
export function openSse(reply: FastifyReply): { emit(event: AgentStreamEvent): void; end(): void } {
  const stream = new PassThrough();
  reply
    .status(200)
    .header("content-type", "text/event-stream; charset=utf-8")
    .header("cache-control", "no-cache, no-transform")
    .header("x-accel-buffering", "no")
    .send(stream);
  return {
    emit(event) {
      if (!stream.writableEnded) stream.write(formatSse(event));
    },
    end() {
      stream.end();
    },
  };
}
