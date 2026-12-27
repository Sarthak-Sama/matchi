// Stripe holds the card and decides what is paid. This file asks it, and keeps the answer.
import type { Db } from "@tokyo/shared/server";
import type { FastifyBaseLogger } from "fastify";
import type { Stripe } from "stripe";

import type { Config } from "../config.js";
import { rowsOf } from "../db.js";
import { ApiError } from "../errors.js";

export interface StripeSettings {
  secretKey: string;
  webhookSecret: string;
  priceId: string;
}

declare module "fastify" {
  interface FastifyInstance {
    // Undefined while no keys are set.
    stripe?: Stripe;
  }
}

export function stripeSettings(config: Config): StripeSettings | null {
  const {
    STRIPE_SECRET_KEY: secretKey,
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_PRICE_ID: priceId,
  } = config;
  if (!config.ACCOUNTS_ENABLED || !secretKey || !webhookSecret || !priceId) return null;
  return { secretKey, webhookSecret, priceId };
}

// Below the database's own ten seconds, since rows stay locked while Stripe is asked.
const STRIPE_TIMEOUT_MS = 4_000;

export async function createStripe(secretKey: string): Promise<Stripe> {
  const { default: Client } = await import("stripe");
  return new Client(secretKey, {
    timeout: STRIPE_TIMEOUT_MS,
    maxNetworkRetries: 1,
    telemetry: false,
  });
}

// Stripe's own errors carry the request and sometimes an email address, so only these are logged.
export async function askStripe<T>(
  log: FastifyBaseLogger,
  problem: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (err) {
    const { type, code, statusCode, requestId } = err as Partial<Stripe.errors.StripeError>;
    if (typeof type !== "string" || !type.startsWith("Stripe")) throw err;
    log.error({ type, code, statusCode, requestId }, "Stripe failed");
    throw new ApiError(502, "BILLING_UNAVAILABLE", problem);
  }
}

export type SubscriptionState = "active" | "ending" | "payment_failed" | "ended";

export interface Standing {
  subscriptionId: string;
  state: SubscriptionState;
  paidUntil: Date | null;
  // When home search stops. Null: it gives none.
  accessUntil: Date | null;
}

// How long home search goes on after the last paid day while Stripe tries the card again. It also
// covers the hour or so Stripe takes to charge a renewal.
export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

const OVER = new Set<string>(["canceled", "incomplete_expired"]);
const GOING = new Set<string>(["active", "trialing", "past_due"]);

const isPaid = ({ latest_invoice: invoice }: Stripe.Subscription): boolean =>
  invoice !== null && typeof invoice === "object" && invoice.status === "paid";

function stateOf(subscription: Stripe.Subscription, isEnding: boolean): SubscriptionState {
  const { status } = subscription;
  if (OVER.has(status)) return "ended";
  if (status !== "active" && status !== "trialing") return "payment_failed";
  return isEnding ? "ending" : "active";
}

export function standingOf(subscription: Stripe.Subscription): Standing {
  const { id, status, cancel_at: cancelAt, cancellation_details: why } = subscription;
  const [item] = subscription.items.data;
  if (item === undefined) {
    return { subscriptionId: id, state: "ended", paidUntil: null, accessUntil: null };
  }
  const { current_period_start: start, current_period_end: end } = item;
  // Stripe begins the next period before it is paid.
  const paid = isPaid(subscription);
  const paidUntil = new Date((paid ? end : start) * 1000);
  const isEnding = subscription.cancel_at_period_end || (cancelAt !== null && cancelAt <= end);
  const withGrace = new Date(paidUntil.getTime() + GRACE_DAYS * DAY_MS);

  let accessUntil: Date | null = null;
  if (GOING.has(status)) accessUntil = isEnding && paid ? paidUntil : withGrace;
  // Ended early by choice: the days already paid for stay theirs. Not after a disputed payment.
  else if (status === "canceled" && paid && why?.reason !== "payment_disputed") {
    accessUntil = paidUntil;
  }
  return { subscriptionId: id, state: stateOf(subscription, isEnding), paidUntil, accessUntil };
}

const subscriptionsOf = async (stripe: Stripe, customer: string): Promise<Stripe.Subscription[]> =>
  (
    await stripe.subscriptions.list({
      customer,
      status: "all",
      limit: 100,
      expand: ["data.latest_invoice"],
    })
  ).data;

// The page a person agrees to names one price. Stripe's must be the same, monthly and with tax in it.
export async function isAdvertisedPrice(
  stripe: Stripe,
  priceId: string,
  yen: number,
): Promise<boolean> {
  const price = await stripe.prices.retrieve(priceId);
  return (
    price.active &&
    price.currency === "jpy" &&
    price.unit_amount === yen &&
    price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === "licensed" &&
    price.tax_behavior !== "exclusive"
  );
}

// Locks the account's subscription until the transaction ends. The account's own row comes first
// everywhere, as when it is deleted, so two of these never wait for each other.
export async function lockSubscription(
  db: Db,
  accountId: string,
): Promise<{ customerId: string | null; state: SubscriptionState | null } | null> {
  await db.query("SELECT 1 FROM auth.users WHERE id = $1::uuid FOR KEY SHARE", [accountId]);
  const [row] = await rowsOf<{ customerId: string | null; state: SubscriptionState | null }>(
    db,
    `SELECT customer_id AS "customerId", state FROM public.subscriptions
     WHERE account_id = $1::uuid FOR UPDATE`,
    [accountId],
  );
  return row ?? null;
}

// Call with the subscription locked: Stripe is asked after the lock, so whoever writes last also
// asked last, and an older answer never replaces a newer one.
export async function storeStanding(
  db: Db,
  stripe: Stripe,
  accountId: string,
  customerId: string,
): Promise<void> {
  const standings = (await subscriptionsOf(stripe, customerId)).map(standingOf);
  // Stripe lists the newest first, which wins when none gives access any more.
  const now = Date.now();
  const left = ({ accessUntil }: Standing): number => Math.max(accessUntil?.getTime() ?? 0, now);
  const [best] = standings.sort((a, b) => left(b) - left(a));
  if (best === undefined) return;
  await db.query(
    `UPDATE public.subscriptions
     SET subscription_id = $2, state = $3, paid_until = $4, updated_at = now()
     WHERE account_id = $1::uuid`,
    [accountId, best.subscriptionId, best.state, best.paidUntil],
  );
  if (best.accessUntil === null) {
    await db.query(
      `DELETE FROM public.entitlements
       WHERE account_id = $1::uuid AND feature = 'homes' AND source = 'subscription'`,
      [accountId],
    );
    return;
  }
  await db.query(
    `INSERT INTO public.entitlements (account_id, feature, source, until)
     VALUES ($1::uuid, 'homes', 'subscription', $2)
     ON CONFLICT (account_id, feature, source) DO UPDATE SET until = EXCLUDED.until`,
    [accountId, best.accessUntil],
  );
}

async function closeOpenCheckouts(stripe: Stripe, customer: string): Promise<void> {
  const open = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
  await Promise.all(open.data.map(({ id }) => stripe.checkout.sessions.expire(id)));
}

// The address of Stripe's own page. Null when the account already has a subscription, so nobody
// pays twice.
export async function openCheckout(
  db: Db,
  stripe: Stripe,
  account: { id: string; email: string },
  { priceId, returnTo }: { priceId: string; returnTo: string },
): Promise<string | null> {
  await db.query("SELECT 1 FROM auth.users WHERE id = $1::uuid FOR KEY SHARE", [account.id]);
  await db.query(
    "INSERT INTO public.subscriptions (account_id) VALUES ($1::uuid) ON CONFLICT DO NOTHING",
    [account.id],
  );
  let customer = (await lockSubscription(db, account.id))?.customerId ?? null;
  if (customer === null) {
    const made = await stripe.customers.create(
      { email: account.email, metadata: { account_id: account.id } },
      { idempotencyKey: `customer:${account.id}` },
    );
    customer = made.id;
    await db.query("UPDATE public.subscriptions SET customer_id = $2 WHERE account_id = $1::uuid", [
      account.id,
      customer,
    ]);
  }
  // Closed first: a page left open in another tab could still be paid after the check below.
  await closeOpenCheckouts(stripe, customer);
  const owned = await subscriptionsOf(stripe, customer);
  if (owned.some(({ status }) => !OVER.has(status))) return null;
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${returnTo}?checkout=done`,
    cancel_url: `${returnTo}?checkout=cancelled`,
  });
  if (session.url === null) throw new Error("Stripe gave a checkout page without an address");
  return session.url;
}

const STILL_PAYING =
  "Your subscription couldn't be ended, so your account was not deleted. Try again in a few minutes.";

// For deleting an account: ends what it pays for and removes it from Stripe, or throws, which
// stops the deletion.
export async function endSubscription(
  db: Db,
  stripe: Stripe | undefined,
  accountId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  const row = await lockSubscription(db, accountId);
  if (row === null || row.customerId === null) return;
  const { customerId, state } = row;
  if (stripe === undefined) {
    if (state === "ended") return;
    log.error("an account with a Stripe customer can't be deleted without the Stripe keys");
    throw new ApiError(502, "BILLING_UNAVAILABLE", STILL_PAYING);
  }
  await askStripe(log, STILL_PAYING, async () => {
    // Asked first, because Stripe also says "no such customer" for a key of the wrong account.
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return;
    await closeOpenCheckouts(stripe, customerId);
    // Stripe ends every subscription of a customer it deletes, at once.
    await stripe.customers.del(customerId);
  });
}
