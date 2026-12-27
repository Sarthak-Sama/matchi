"use client";

import type { MeView } from "@tokyo/shared";
import Link from "next/link";
import { useState } from "react";

import { accountMessage, goToPayment, me } from "../../lib/account";
import { useAccount } from "../agent/components/account/AccountProvider";
import { LoadFailed } from "../agent/components/account/Section";
import { useLoaded } from "../agent/components/account/useLoaded";
import { btn, btnPrimary } from "../agent/components/ui";
import { Uses } from "./Uses";

interface Terms {
  price: string;
  first: string;
  second: string;
}

// Why this person can't or needn't buy. Null when they can.
function reasonNotToBuy({ plan, subscription, entitlements }: MeView): string | null {
  if (subscription !== null && subscription.state !== "ended") return "You already have this plan.";
  if (entitlements.some(({ feature, source }) => feature === "homes" && source === "grant")) {
    return "Home search is already open to you without a plan, so there is nothing to buy.";
  }
  // The API counts uses only while it sells plans.
  return plan.uses.length === 0 ? "This plan isn’t on sale yet." : null;
}

function Buy({ price, first, second }: Terms) {
  const { data, error, reload } = useLoaded(me);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function pay() {
    setBusy(true);
    setProblem("");
    try {
      await goToPayment();
    } catch (err) {
      setProblem(accountMessage(err));
      setBusy(false);
    }
  }

  if (error) return <LoadFailed message={error} onRetry={() => void reload()} />;
  if (!data) return <p className="mt-3 text-sm text-ink-muted">Loading…</p>;
  const reason = reasonNotToBuy(data);
  if (reason !== null) {
    return (
      <>
        <p className="mt-4 font-semibold">{reason}</p>
        {data.subscription !== null && (
          <Link href="/account/billing" className={`${btn} mt-3`}>
            Open plan and payment
          </Link>
        )}
      </>
    );
  }
  return (
    <>
      <p className="mt-6 font-semibold">Your limits with this plan</p>
      <Uses uses={data.plan.uses} withUse={false} />
      <div className="tnum mt-6 rounded-2xl border border-line-strong bg-paper-soft p-4 leading-relaxed">
        <p>
          <b>{price}</b> today, {first}. Then <b>{price}</b> every month from {second}, by itself,
          until you cancel. Tax included.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void pay()}
          className={`${btnPrimary} mt-4 w-full sm:w-auto`}
        >
          {busy ? "Opening Stripe’s page…" : "Go to payment"}
        </button>
        <p className="mt-2 text-sm text-ink-muted">You pay on the next page, at Stripe.</p>
        <p role="alert" className="mt-2 text-sm font-semibold empty:hidden">
          {problem}
        </p>
      </div>
    </>
  );
}

export function Purchase(terms: Terms) {
  const { status } = useAccount();
  if (status === "signed_in") return <Buy {...terms} />;
  if (status === "loading") return <p className="mt-3 text-sm text-ink-muted">Loading…</p>;
  if (status === "unknown") {
    return (
      <LoadFailed
        message="I couldn’t reach Matchi to see whether you’re signed in."
        onRetry={() => window.location.reload()}
      />
    );
  }
  return (
    <>
      <p className="mt-4 leading-relaxed">
        The plan belongs to an account. Sign in first, then come back to this page.
      </p>
      <Link href="/sign-in" className={`${btnPrimary} mt-3`}>
        Sign in
      </Link>
    </>
  );
}
