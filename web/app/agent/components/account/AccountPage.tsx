"use client";

import Link from "next/link";

import { conversations, type Saved } from "../../../../lib/account";
import { btn, btnPrimary } from "../ui";
import { AccountFrame } from "./AccountFrame";
import { useAccount } from "./AccountProvider";
import { Conversations } from "./Conversations";
import { Memories, MEMORIES_ID } from "./Memories";
import { EmailAlerts } from "./EmailAlerts";
import { MailDoor } from "./MailDoor";
import { LoadFailed, Section } from "./Section";
import { SigningIn } from "./SigningIn";
import { useLoaded } from "./useLoaded";
import { YourData } from "./YourData";

const SAVED_LINES: Record<Saved, string> = {
  none: "",
  saved: "The conversation you began in this browser is now in your account.",
  failed:
    "The conversation you began in this browser isn’t in your account yet. It is still safe here. Reload this page to try again.",
};

interface AccountProps {
  email: string;
  saved: Saved;
  hasPlans: boolean;
}

function Account({ email, saved, hasPlans }: AccountProps) {
  const { data, error, reload } = useLoaded(conversations);
  return (
    <>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Your account</h1>
      <p className="mt-2 text-sm break-words text-ink-muted">Signed in as {email}</p>
      {saved !== "none" && (
        <p role="status" className="mt-4 rounded-2xl bg-sage p-4 text-sm">
          {SAVED_LINES[saved]}
        </p>
      )}
      <Section id="conversations" title="Conversations">
        {error && <LoadFailed message={error} onRetry={() => void reload()} />}
        {!data && !error && <p className="mt-3 text-sm text-ink-muted">Loading…</p>}
        {data && <Conversations list={data} />}
      </Section>
      <Section id="saved-homes" title="Saved homes">
        <p className="mt-2 text-sm">
          Homes you’re watching or would ask about, and what changed since.
        </p>
        <Link href="/saved" className={`${btn} mt-3`}>
          See your saved homes
        </Link>
      </Section>
      {hasPlans && (
        <Section id="plan" title="Plan and payment">
          <Link href="/account/billing" className={`${btn} mt-3`}>
            See your plan
          </Link>
        </Section>
      )}
      <Section id="email-alerts" title="Email alerts">
        <EmailAlerts />
      </Section>
      <MailDoor />
      <Section id={MEMORIES_ID} title="What Matchi remembers">
        <Memories list={data} />
      </Section>
      <Section id="signing-in" title="Signing in">
        <SigningIn />
      </Section>
      <Section id="your-data" title="Your data">
        <YourData />
      </Section>
    </>
  );
}

export function AccountPage({ hasPlans }: { hasPlans: boolean }) {
  const account = useAccount();
  return (
    <AccountFrame>
      {account.status === "signed_in" ? (
        <Account email={account.email} saved={account.saved} hasPlans={hasPlans} />
      ) : (
        <>
          <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Your account</h1>
          {account.status === "loading" && (
            <p role="status" className="mt-4 text-sm text-ink-muted">
              Loading…
            </p>
          )}
          {account.status === "anonymous" && (
            <>
              <p className="mt-4">You’re not signed in.</p>
              <Link href="/sign-in" className={`${btnPrimary} mt-4`}>
                Sign in
              </Link>
            </>
          )}
          {account.status === "unknown" && (
            <>
              <p className="mt-4">I couldn’t reach Matchi to open your account.</p>
              <button
                type="button"
                className={`${btn} mt-4`}
                onClick={() => window.location.reload()}
              >
                Try again
              </button>
            </>
          )}
        </>
      )}
    </AccountFrame>
  );
}
