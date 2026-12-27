import { inTransaction } from "@tokyo/shared/server";
import type { FastifyInstance } from "fastify";
import type { Stripe } from "stripe";

import { requireAccount } from "../auth/current-account.js";
import {
  askStripe,
  isAdvertisedPrice,
  openCheckout,
  type StripeSettings,
} from "../billing/stripe.js";
import { applyEvent, readEvent } from "../billing/webhook.js";
import type { Config } from "../config.js";
import { homeDb, rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";

export interface BillingDeps {
  pool: DbPool;
  stripe: Stripe;
  settings: StripeSettings;
  config: Pick<Config, "BILLING_ENABLED" | "CORS_ORIGIN" | "PLAN_PRICE_YEN">;
}

const RATE_LIMIT = { max: 10, timeWindow: "1 minute" };
// Stripe sends many at once from few addresses, and tries again for days when refused.
const WEBHOOK_RATE_LIMIT = { max: 2_000, timeWindow: "1 minute" };
const NO_ANSWER = "The billing page didn't answer. Try again in a minute.";

// Only buying needs both locks. While the keys are set, somebody who already pays can always
// cancel, and what Stripe reports is always kept.
export function registerBillingRoute(app: FastifyInstance, deps: BillingDeps): void {
  const { pool, stripe, settings, config } = deps;
  const page = `${config.CORS_ORIGIN}/account/billing`;

  const isSelling = async (): Promise<boolean> =>
    config.BILLING_ENABLED &&
    (await rowsOf(pool, "SELECT 1 FROM public.legal_clearances WHERE feature = 'billing'")).length >
      0;

  app.post("/v1/billing/checkout", { config: { rateLimit: RATE_LIMIT } }, async (request) => {
    const account = await requireAccount(request);
    if (!(await isSelling())) {
      throw new ApiError(403, "BILLING_DISABLED", "Plans are not on sale yet.");
    }
    const isRightPrice = await askStripe(request.log, NO_ANSWER, () =>
      isAdvertisedPrice(stripe, settings.priceId, Number(config.PLAN_PRICE_YEN)),
    );
    if (!isRightPrice) {
      request.log.error("Stripe's price is not the one in PLAN_PRICE_YEN, monthly with tax in it");
      throw new ApiError(403, "BILLING_DISABLED", "Plans are not on sale yet.");
    }
    const url = await askStripe(request.log, NO_ANSWER, () =>
      inTransaction(homeDb(pool), (db) =>
        openCheckout(db, stripe, account, { priceId: settings.priceId, returnTo: page }),
      ),
    );
    if (url === null) {
      throw new ApiError(409, "ALREADY_SUBSCRIBED", "You already have a subscription.");
    }
    return { url };
  });

  app.post("/v1/billing/portal", { config: { rateLimit: RATE_LIMIT } }, async (request) => {
    const { id } = await requireAccount(request);
    const [row] = await rowsOf<{ customer: string }>(
      pool,
      `SELECT customer_id AS customer FROM public.subscriptions
       WHERE account_id = $1::uuid AND subscription_id IS NOT NULL`,
      [id],
    );
    if (row === undefined) {
      throw new ApiError(404, "NO_SUBSCRIPTION", "You don't have a subscription.");
    }
    const { url } = await askStripe(request.log, NO_ANSWER, () =>
      stripe.billingPortal.sessions.create({ customer: row.customer, return_url: page }),
    );
    return { url };
  });

  void app.register((instance, _opts, done) => {
    // The signature covers the bytes as sent, so they are not read as JSON first.
    instance.removeAllContentTypeParsers();
    instance.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, next) =>
      next(null, body),
    );
    instance.post(
      "/v1/billing/webhook",
      { config: { rateLimit: WEBHOOK_RATE_LIMIT } },
      async (request) => {
        const signature = request.headers["stripe-signature"];
        const event = readEvent(stripe, request.body, signature, settings.webhookSecret);
        await askStripe(request.log, "Stripe didn't answer", () =>
          applyEvent(pool, stripe, event, request.log),
        );
        return { received: true };
      },
    );
    done();
  });
}
