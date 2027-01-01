import { useState } from "react";

import { accountMessage, emailAlerts, setEmailAlerts } from "../../../../lib/account";
import { LoadFailed } from "./Section";
import { useLoaded } from "./useLoaded";

export function EmailAlerts() {
  const { data, setData, error, reload } = useLoaded(emailAlerts);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function change(email: boolean) {
    setBusy(true);
    setNote("");
    try {
      setData(await setEmailAlerts(email));
      setNote(email ? "Email alerts are on." : "Email alerts are off.");
    } catch (err) {
      setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <LoadFailed message={error} onRetry={() => void reload()} />;
  if (!data) return <p className="mt-3 text-sm text-ink-muted">Loading…</p>;
  return (
    <>
      <label className="mt-2 flex min-h-11 cursor-pointer items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-moss"
          checked={data.email}
          onChange={(e) => {
            if (!busy) void change(e.target.checked);
          }}
        />
        <span>
          Email me when a home I’m watching has a room, or a new home joins a top 3 I watch. Nothing
          is sent between 22:00 and 07:00, Japan time.
        </span>
      </label>
      {!data.isSending && (
        <p className="mt-1 text-sm text-ink-muted">
          Matchi isn’t sending emails yet. Your choice is kept for when it does.
        </p>
      )}
      <p role="status" className="mt-1 text-sm">
        {note}
      </p>
    </>
  );
}
