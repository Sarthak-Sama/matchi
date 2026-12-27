import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { requireAccount } from "../auth/current-account.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { deleteUpload, findUpload, type StoredUpload } from "../homes/uploads.js";
import { parseOrThrow } from "./lib/validation.js";

const ParamsSchema = z.object({ id: z.uuid() });

const uploadNotFound = (): ApiError =>
  new ApiError(404, "UPLOAD_NOT_FOUND", "I can’t find that picture.");

// One's own pictures can be seen to and deleted whatever the plan. Adding one is task 3.2.
export function registerTasteRoute(app: FastifyInstance, { pool }: { pool: DbPool }): void {
  const path = "/v1/taste/uploads/:id";

  app.get(path, async (request): Promise<StoredUpload> => {
    const account = await requireAccount(request);
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const upload = await findUpload(pool, account.id, id);
    if (upload === null) throw uploadNotFound();
    return upload;
  });

  app.delete(path, async (request, reply) => {
    const account = await requireAccount(request);
    const { id } = parseOrThrow(ParamsSchema, request.params);
    if (!(await deleteUpload(pool, account.id, id))) throw uploadNotFound();
    return reply.status(204).send();
  });
}
