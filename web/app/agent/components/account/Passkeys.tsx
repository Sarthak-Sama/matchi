import { useEffect, useState } from "react";

import {
  accountMessage,
  addPasskey,
  canUsePasskeys,
  isPasskeyCancelled,
  passkeys,
  removePasskey,
} from "../../../../lib/account";
import { btn, linkBtn } from "../ui";
import { LoadFailed } from "./Section";
import { useLoaded } from "./useLoaded";
import { dayOf } from "./words";

export function Passkeys() {
  const { data, error, reload } = useLoaded(passkeys);
  const [canAdd, setCanAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => setCanAdd(canUsePasskeys()), []);

  async function change(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setNote("");
    try {
      await action();
      await reload();
      setNote(done);
    } catch (err) {
      if (!isPasskeyCancelled(err)) setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!canAdd && !data?.length) return null;
  return (
    <div className="mt-3">
      <h3 className="text-base font-semibold">Passkeys</h3>
      <p className="mt-1 text-sm text-ink-muted">
        Sign in with your fingerprint, face or screen lock instead of an email.
      </p>
      {error && <LoadFailed message={error} onRetry={() => void reload()} />}
      {data && data.length > 0 && (
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {data.map(({ id, createdAt }) => {
            const name = createdAt ? `Passkey added ${dayOf(createdAt)}` : "Passkey";
            return (
              <li key={id} className="flex items-center justify-between gap-3 text-sm">
                <span>{name}</span>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove: ${name}`}
                  className={`${linkBtn} min-h-11 px-2`}
                  onClick={() => void change(() => removePasskey(id), "Passkey removed.")}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (
        <button
          type="button"
          disabled={busy}
          className={`${btn} mt-3`}
          onClick={() => void change(addPasskey, "Passkey added.")}
        >
          Add a passkey
        </button>
      )}
      <p role="status" className="mt-2 text-sm font-semibold empty:hidden">
        {note}
      </p>
    </div>
  );
}
