import { inTransaction } from "@tokyo/shared/server";
import type { FastifyBaseLogger } from "fastify";
import type { Stripe } from "stripe";

import { homeDb, rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { lockSubscription, storeStanding } from "./stripe.js";

// Also the list to tick in Stripe's dashboard (.env.example).
const HANDLED = new Set<string>([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
]);

// Checks the signature against the exact bytes that arrived.
export function readEvent(
  stripe: Stripe,
  body: unknown,
  signature: string | string[] | undefined,
  secret: string,
): Stripe.Event {
  try {
    if (!Buffer.isBuffer(body) || typeof signature !== "string") throw new Error("unsigned");
    return stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    // The library's error holds the whole message, so it is not passed on.
    throw new ApiError(400, "BAD_SIGNATURE", "This message was not signed by Stripe");
  }
}

function customerIn(event: Stripe.Event): string | null {
  const { customer } = event.data.object as {
    customer?: string | { id: string } | null;
  };
  return (typeof customer === "object" ? customer?.id : customer) ?? null;
}

// An event only says that something changed. What is stored is Stripe's answer now, so events may
// come late, twice or in any order. When anything fails, the event is not kept and Stripe sends it
// again.
export async function applyEvent(
  pool: DbPool,
  stripe: Stripe,
  event: Stripe.Event,
  log: FastifyBaseLogger,
): Promise<void> {
  if (!HANDLED.has(event.type)) return;
  await inTransaction(homeDb(pool), async (db) => {
    const fresh = await rowsOf(
      db,
      `INSERT INTO public.billing_events (event_id, type) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [event.id, event.type],
    );
    if (fresh.length === 0) return;
    const customerId = customerIn(event);
    const [owner] = await rowsOf<{ accountId: string }>(
      db,
      `SELECT account_id AS "accountId" FROM public.subscriptions WHERE customer_id = $1`,
      [customerId],
    );
    if (customerId === null || owner === undefined) {
      log.info({ event: event.id, type: event.type }, "a Stripe event for no account here");
      return;
    }
    // Null when the account was deleted while this waited.
    if ((await lockSubscription(db, owner.accountId)) === null) return;
    await storeStanding(db, stripe, owner.accountId, customerId);
  });
}
