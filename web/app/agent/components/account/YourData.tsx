import { SESSION_TTL_DAYS, WATCH_KEEP_DAYS } from "@tokyo/shared";
import { useState } from "react";

import { accountMessage, deleteAccount, downloadExport } from "../../../../lib/account";
import { btn } from "../ui";
import { Confirm } from "./Confirm";

export function YourData() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function download() {
    setBusy(true);
    setNote("Preparing your file…");
    try {
      await downloadExport();
      setNote("Your file is ready. Look in your downloads.");
    } catch (err) {
      setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Leaves the page when it works.
  async function remove() {
    setBusy(true);
    setNote("");
    try {
      await deleteAccount();
    } catch (err) {
      setNote(accountMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mt-2 text-sm text-ink-muted">
        The file holds your conversations, what Matchi remembers and your account details.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={busy} onClick={() => void download()}>
          Download your data
        </button>
        {!asking && (
          <button
            type="button"
            className={`${btn} !text-brick`}
            disabled={busy}
            onClick={() => setAsking(true)}
          >
            Delete your account
          </button>
        )}
      </div>
      {asking && (
        <Confirm
          question="Delete your account?"
          action="Delete my account"
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setAsking(false)}
        >
          <p className="mt-2">
            <b>What goes, now and for good:</b> your email address and passkeys, every conversation
            in your account with its shortlist and watched homes, any answers you shared to help
            improve Matchi, and everything Matchi remembers. A paid plan ends at once too, with any
            days left.
          </p>
          <p className="mt-2">
            <b>What stays:</b> copies you made with Share, because anyone with the link can use
            them. They hold your limits and answers, some in your own words, but not the chat. They
            go {SESSION_TTL_DAYS} days after they were last used, or up to {WATCH_KEEP_DAYS} days if
            someone watches homes in them.
          </p>
        </Confirm>
      )}
      <p role="status" className="mt-3 text-sm font-semibold empty:hidden">
        {note}
      </p>
    </>
  );
}
