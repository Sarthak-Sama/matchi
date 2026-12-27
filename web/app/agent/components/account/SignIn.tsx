"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  accountMessage,
  askForLink,
  canUsePasskeys,
  continueWithGoogle,
  isPasskeyCancelled,
  signInWithPasskey,
} from "../../../../lib/account";
import { btn, btnPrimary, field, linkBtn } from "../ui";
import { AccountFrame } from "./AccountFrame";
import { useAccount } from "./AccountProvider";

const OLD_LINK = "That link was already used or is too old. Ask for a new one below.";

function arrivalNote(search: string): string {
  const query = new URLSearchParams(search);
  const after = query.get("after");
  if (after === "signed-out")
    return "You’re signed out. Nothing from your account is left in this browser.";
  if (after === "deleted")
    return "Your account is deleted. Nothing from it is left in this browser.";
  const error = query.get("error");
  if (!error) return "";
  return error === "INVALID_TOKEN" ? OLD_LINK : "Signing in didn’t work. Try again below.";
}

function LinkSent({ email, onBack }: { email: string; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className="mt-8 text-2xl font-semibold outline-none">
        Check your email
      </h2>
      <p className="mt-2 leading-relaxed">
        The link we sent to <b className="break-words">{email}</b> works once, for 15 minutes. Open
        it in this browser to take the conversation you began here with you.
      </p>
      <p className="mt-2 text-sm text-ink-muted">
        Nothing there? Look in spam. After several tries in an hour, no more emails are sent for a
        while.
      </p>
      <button type="button" className={`${btn} mt-5`} onClick={onBack}>
        Send again or change the address
      </button>
    </>
  );
}

function SignInForm({ google }: { google: boolean }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [passkey, setPasskey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setPasskey(canUsePasskeys()), []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (!isPasskeyCancelled(err)) setError(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await askForLink(email.trim());
      setSent(true);
    });
  }

  if (sent) return <LinkSent email={email.trim()} onBack={() => setSent(false)} />;
  return (
    <>
      <p className="mt-4 leading-relaxed">
        Keep your conversations, open them on another phone or computer, and let new ones start with
        what you already told Matchi. You can use Matchi without an account too.
      </p>
      <form onSubmit={submit} className="mt-6">
        <label htmlFor="email" className="font-semibold">
          Email address
        </label>
        <input
          id="email"
          type="email"
          name="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-describedby={error ? "sign-in-error" : undefined}
          className={field}
        />
        <button type="submit" disabled={busy} className={`${btnPrimary} mt-3 w-full sm:w-auto`}>
          Email me a sign-in link
        </button>
      </form>
      {(passkey || google) && (
        <div className="mt-6 flex flex-col gap-2 border-t border-line pt-6 sm:flex-row">
          {passkey && (
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() => void run(signInWithPasskey)}
            >
              Use a passkey
            </button>
          )}
          {google && (
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() => void run(continueWithGoogle)}
            >
              Continue with Google
            </button>
          )}
        </div>
      )}
      <p id="sign-in-error" role="alert" className="mt-4 text-sm font-semibold empty:hidden">
        {error}
      </p>
    </>
  );
}

export function SignIn() {
  const account = useAccount();
  const [note, setNote] = useState("");
  useEffect(() => {
    const arrived = arrivalNote(window.location.search);
    if (!arrived) return;
    setNote(arrived);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  return (
    <AccountFrame>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Sign in</h1>
      <p role="status" className="mt-4 rounded-2xl bg-sage p-4 text-sm empty:hidden">
        {note}
      </p>
      {account.status === "signed_in" ? (
        <p className="mt-4 break-words">
          You’re signed in as {account.email}.{" "}
          <Link href="/account" className={`${linkBtn} inline-flex min-h-11 items-center`}>
            Open your account
          </Link>
        </p>
      ) : (
        <SignInForm google={account.google} />
      )}
    </AccountFrame>
  );
}
