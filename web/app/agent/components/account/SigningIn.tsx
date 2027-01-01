import { useState } from "react";

import { accountMessage, signOut, signOutElsewhere } from "../../../../lib/account";
import { btn } from "../ui";
import { Passkeys } from "./Passkeys";

export function SigningIn() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setNote("");
    try {
      await action();
      setNote(done);
    } catch (err) {
      setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Passkeys />
      <h3 className="mt-6 text-base font-semibold">Sign out</h3>
      <p className="mt-1 text-sm text-ink-muted">
        Signing out keeps your conversations in your account and leaves nothing of them in this
        browser. Alerts to this browser stop too.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => void run(signOut, "Signed out.")}
        >
          Sign out
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => void run(signOutElsewhere, "Signed out everywhere else.")}
        >
          Sign out everywhere else
        </button>
      </div>
      <p role="status" className="mt-2 text-sm font-semibold empty:hidden">
        {note}
      </p>
    </>
  );
}
