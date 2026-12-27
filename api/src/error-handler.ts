import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";

import { SessionOutdatedError } from "./agent/session.js";
import { ApiError } from "./errors.js";

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: Error, request, reply) => {
    if (err instanceof ZodError) {
      reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: err.flatten(),
        },
      });
      return;
    }

    if (err instanceof ApiError) {
      const body: { error: { code: string; message: string; details?: unknown } } = {
        error: { code: err.code, message: err.message },
      };
      if (err.details !== undefined) {
        body.error.details = err.details;
      }
      reply.status(err.statusCode).send(body);
      return;
    }

    if ("statusCode" in err && err.statusCode === 413) {
      reply.status(413).send({ error: { code: "TOO_LARGE", message: "That is too big to send." } });
      return;
    }

    if (err instanceof SessionOutdatedError) {
      reply.status(410).send({
        error: { code: "SESSION_OUTDATED", message: err.message, details: { reset: err.reset } },
      });
      return;
    }

    request.log.error({ err }, "unhandled error");
    reply.status(500).send({
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
    });
  });
}
