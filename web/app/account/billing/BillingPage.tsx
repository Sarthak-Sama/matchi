"use client";

import type { MeView } from "@tokyo/shared";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useEffect, useState } from "react";

import { accountMessage, manageSubscription, me } from "../../../lib/account";
import { tokyoDay } from "../../../lib/charges";
import { AccountFrame } from "../../agent/components/account/AccountFrame";
import { useAccount } from "../../agent/components/account/AccountProvider";
import { LoadFailed, Section } from "../../agent/components/account/Section";
import { useLoaded } from "../../agent/components/account/useLoaded";
import { btn, btnPrimary } from "../../agent/components/ui";
import { Uses } from "../../plans/Uses";

const ASK_AGAIN_MS = 2_500;
const MOST_ASKS = 12;

type Return = "done" | "cancelled" | null;

function returnFrom(search: string): Return {
  const value = new URLSearchParams(search).get("checkout");
  return value === "done" || value === "cancelled" ? value : null;
}

const isPaidFor = ({ subscription }: MeView): boolean =>
  subscription?.state === "active" || subscription?.state === "ending";

// Until when home search is open. Null: closed, or no end is set.
function openUntil({ plan, entitlements }: MeView): string | null {
  const ends = entitlements.filter(({ feature }) => feature === "homes").map(({ until }) => until);
  if (!plan.homeSearch || ends.length === 0 || ends.includes(null)) return null;
  return tokyoDay(ends.map((end) => end!).sort((a, b) => Date.parse(b) - Date.parse(a))[0]!);
}

function standing(view: MeView): { title: string; lines: string[] } {
  const { subscription, plan } = view;
  const { homeSearch } = plan;
  const open = openUntil(view);
  const paidUntil = subscription?.paidUntil ?? null;
  const paid = paidUntil === null ? null : tokyoDay(paidUntil);
  const stillOpen = open === null ? [] : [`Home search stays open until ${open}.`];
  switch (subscription?.state) {
    case "active": {
      if (paidUntil !== null && Date.parse(paidUntil) <= Date.now()) {
        return {
          title: "Your plan is on",
          lines: [`Paid until ${paid}. The next payment is being taken now.`],
        };
      }
      return {
        title: "Your plan is on",
        lines: [
          `Paid until ${paid}.`,
          "It renews by itself then. To avoid the next payment, cancel before that day.",
        ],
      };
    }
    case "ending":
      return {
        title: "Your plan is cancelled",
        lines: [`Paid until ${paid}. Home search stays open until then, and nothing renews.`],
      };
    case "payment_failed":
      return {
        title: "Your last payment didn’t go through",
        lines: [
          ...(homeSearch ? stillOpen : ["Home search is closed until a payment goes through."]),
          "Check or change your card on Stripe’s page.",
        ],
      };
    case "ended":
      return { title: "Your plan has ended", lines: ["You won’t be charged again.", ...stillOpen] };
    default:
      return {
        title: "You have no plan",
        lines: [
          homeSearch
            ? "Home search is open to you without one."
            : "Finding and comparing neighborhoods needs none.",
        ],
      };
  }
}

function ManageButton({ hasEnded }: { hasEnded: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const label = hasEnded ? "See receipts" : "Change or cancel";
  async function open() {
    setBusy(true);
    setProblem("");
    try {
      await manageSubscription();
    } catch (err) {
      setProblem(accountMessage(err));
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void open()}
        className={`${btnPrimary} mt-4`}
      >
        {busy ? "Opening Stripe’s page…" : label}
      </button>
      <p className="mt-2 text-sm text-ink-muted">
        Opens Stripe, the payment company.
        {!hasEnded && " You can change your card, see receipts or cancel there."}
      </p>
      <p role="alert" className="mt-2 text-sm font-semibold empty:hidden">
        {problem}
      </p>
    </>
  );
}

const forgetReturn = (): void =>
  window.history.replaceState(window.history.state, "", window.location.pathname);

function Billing({ isOn }: { isOn: boolean }) {
  const { data, error, reload } = useLoaded(me);
  const [came, setCame] = useState<Return>(null);
  const [asks, setAsks] = useState(0);
  const isConfirmed = data !== null && isPaidFor(data);
  // Stripe tells Matchi about the payment on its own, which can take longer than coming back.
  const isWaiting = came === "done" && !isConfirmed;
  const isAsking = isWaiting && asks < MOST_ASKS;

  useEffect(() => {
    const found = returnFrom(window.location.search);
    setCame(found);
    if (found === "cancelled") forgetReturn();
  }, []);
  useEffect(() => {
    // Kept in the address until then, so that reloading goes on waiting.
    if (came === "done" && isConfirmed) forgetReturn();
  }, [came, isConfirmed]);
  useEffect(() => {
    if (!isAsking) return;
    const timer = setTimeout(() => {
      void reload().then(() => setAsks((count) => count + 1));
    }, ASK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [isAsking, asks, reload]);

  if (!isOn && data !== null && data.subscription === null) notFound();

  let note = "";
  if (came === "cancelled" && !isConfirmed) {
    note = "You came back without paying. Nothing was charged.";
  } else if (came === "done" && isConfirmed) {
    note = "Thank you. Your payment went through, and home search is open.";
  } else if (isAsking) {
    note = "Thank you. Waiting for Stripe to confirm your payment…";
  } else if (isWaiting) {
    note =
      "Stripe hasn’t confirmed your payment yet. This can take a few minutes. Please don’t pay again.";
  }
  const view = data === null || isWaiting ? null : standing(data);
  const mayBuy =
    isOn && (data?.subscription === null || data?.subscription.state === "ended") && !isWaiting;

  return (
    <>
      <p
        role="status"
        className="mt-4 rounded-2xl bg-sage p-4 text-sm leading-relaxed empty:hidden"
      >
        {note}
      </p>
      {isWaiting && !isAsking && (
        <button type="button" className={`${btn} mt-3`} onClick={() => setAsks(0)}>
          Check again
        </button>
      )}
      {error && !isAsking && <LoadFailed message={error} onRetry={() => void reload()} />}
      {!data && !error && !came && <p className="mt-4 text-sm text-ink-muted">Loading…</p>}
      {data && view && (
        <Section id="plan" title={view.title}>
          {view.lines.map((line) => (
            <p key={line} className="mt-2 leading-relaxed">
              {line}
            </p>
          ))}
          {data.subscription !== null && (
            <ManageButton hasEnded={data.subscription.state === "ended"} />
          )}
          {mayBuy && (
            <Link href="/plans" className={`${btn} mt-4`}>
              See the plan and its price
            </Link>
          )}
        </Section>
      )}
      {data && data.plan.uses.length > 0 && (
        <Section id="use" title="What you’ve used">
          <Uses
            uses={data.plan.uses.filter(({ kind }) => kind === "turn" || data.plan.homeSearch)}
            withUse
          />
        </Section>
      )}
      {data?.subscription && data.subscription.state !== "ended" && (
        <p className="mt-8 text-sm leading-relaxed text-ink-muted">
          Deleting your account also ends your plan, at once. Any days left end with it.
        </p>
      )}
    </>
  );
}

export function BillingPage({ isOn }: { isOn: boolean }) {
  const account = useAccount();
  // While billing is off this page is only for those who already pay, so they can still cancel.
  if (!isOn && account.status === "anonymous") notFound();
  return (
    <AccountFrame>
      <Link
        href="/account"
        className="inline-flex min-h-11 items-center text-sm text-ink-muted underline decoration-line-strong underline-offset-[3px] hover:text-ink"
      >
        Your account
      </Link>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Plan and payment</h1>
      {account.status === "signed_in" && (
        <>
          <p className="mt-2 text-sm break-words text-ink-muted">Signed in as {account.email}</p>
          <Billing isOn={isOn} />
        </>
      )}
      {account.status === "loading" && (
        <p role="status" className="mt-4 text-sm text-ink-muted">
          Loading…
        </p>
      )}
      {account.status === "anonymous" && (
        <>
          <p className="mt-4">Sign in to see your plan, then come back to this page.</p>
          <Link href="/sign-in" className={`${btnPrimary} mt-4`}>
            Sign in
          </Link>
        </>
      )}
      {account.status === "unknown" && (
        <LoadFailed
          message="I couldn’t reach Matchi to open your account."
          onRetry={() => window.location.reload()}
        />
      )}
    </AccountFrame>
  );
}
