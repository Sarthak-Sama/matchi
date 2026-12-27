"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { InquiryProblem, InquiryReply, InquiryView, ReplyFact } from "@tokyo/shared";

import { ApiClientError } from "../../../../lib/api";
import { JaText } from "../../../components/JaText";
import { inquiriesApi } from "../../lib/client";
import { messageOf } from "../../lib/errors";
import { clockTime, costName, feeAmount, shortDate } from "../../lib/homes";
import { Confirm } from "../account/Confirm";
import { btn, btnPrimary, field } from "../ui";

const LETTER =
  "rounded-xl border border-line bg-paper-soft p-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere";
const SOON_MS = 5000;
const LATER_MS = 60_000;
const LASTING_MS = 3 * 60_000;

const PROBLEMS: Record<InquiryProblem, string> = {
  switched_off:
    "Sending was switched off before it went out. Read it again and approve it, or copy it and send it yourself.",
  approval_expired:
    "It waited more than a day, so your approval ran out. If you still want to send it, read it again and approve it.",
  changed:
    "The words were no longer the ones you had approved. Read what it says now, then approve it.",
  recipient_changed:
    "The operator’s site no longer gives the address you approved. Try to approve it again: if there is a new address, Matchi shows it to you first.",
  daily_limit:
    "Today’s limit was reached, for you or for messages to this operator. Approve it again tomorrow, or copy it and send it yourself.",
  mail_refused:
    "The mail service turned it down, so nothing went out. Matchi tries a few more times by itself. If this line is still here in an hour, approve it again, or copy it and send it yourself.",
};

const ERRORS: Record<string, string> = {
  INQUIRY_CHANGED:
    "Nothing was sent: the message or its address changed after you saw it. This is how it is now. Read it again, then approve it.",
  INQUIRY_GONE_OUT: "It’s too late to change this: it may already have gone out.",
  NO_RECIPIENT:
    "Nothing was sent: the operator’s own site no longer gives an address for this. Copy the message and use the form on the home’s page.",
  INQUIRY_LIMIT:
    "Nothing was sent: today’s limit is reached, for you or for messages to this operator. Approve it tomorrow, or copy it and send it yourself.",
  NETWORK_ERROR:
    "I couldn’t reach Matchi, so I don’t know if that worked. Check your connection, then load this page again.",
  TIMEOUT:
    "Matchi took too long to answer, so I don’t know if that worked. Load this page again in a minute.",
};

const codeOf = (err: unknown): string | null => (err instanceof ApiClientError ? err.code : null);

export const isSendingOff = (err: unknown): boolean => codeOf(err) === "INQUIRIES_OFF";

export const inquiryError = (err: unknown): string =>
  ERRORS[codeOf(err) ?? ""] ?? messageOf(err).replaceAll("'", "’");

const at = (iso: string): string => `${shortDate(iso)}, ${clockTime(iso)}`;

const isLasting = ({ approvedAt }: InquiryView, now: number): boolean =>
  approvedAt !== null && now - Date.parse(approvedAt) > LASTING_MS;

const isAnswered = ({ replies }: InquiryView): boolean =>
  replies.some((reply) => reply.fromOperator);

/** Where a message is, in a few words. */
export function inquiryStep(view: InquiryView): string {
  switch (view.state) {
    case "draft":
      return view.problem ? "It was not sent" : "Not sent yet";
    case "approved":
      return view.problem ? "Not sent so far" : "Approved, about to be sent";
    case "sending":
      return "Being sent";
    case "sent":
      return view.sentAt ? `Sent ${at(view.sentAt)}` : "Sent";
    case "replied":
      return isAnswered(view) ? "They answered" : "An answer came, perhaps not from them";
  }
}

function stepWords(view: InquiryView, now: number): string {
  if (view.problem) return PROBLEMS[view.problem];
  switch (view.state) {
    case "draft":
      return "Nothing goes out until you approve it.";
    case "approved":
      return isLasting(view, now)
        ? "This is taking longer than usual. It still goes out by itself within a day of your approval, or you can take it back."
        : "It usually goes out within a minute. Until then you can still take it back.";
    case "sending":
      return isLasting(view, now)
        ? "The mail service never confirmed it. It may have arrived, so Matchi won’t send it twice. If you hear nothing in a few days, write to them yourself and say you may have written before."
        : "It’s on its way. It can’t be changed or called back now.";
    case "sent":
      return "When they answer, you can read it here. Matchi doesn’t alert you to answers, so look again in a day or two.";
    case "replied":
      return isAnswered(view)
        ? "Matchi sends one message for a home. To write back, use your own email and the address their answer came from."
        : "Something reached this message’s private address. Read the warning on it first.";
  }
}

// Null when only the person can change anything.
function askAgainIn(view: InquiryView, now: number): number | null {
  if (view.state === "draft") return null;
  const isMoving = view.state === "approved" || view.state === "sending";
  return isMoving && !isLasting(view, now) ? SOON_MS : LATER_MS;
}

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="gap-x-4 py-2.5 sm:grid sm:grid-cols-[6.5rem_1fr]">
      <dt className="text-ink-muted">{name}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

const placeOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, "");

function Letter({ view }: { view: InquiryView }) {
  const { to, from, replyTo, subject, body } = view;
  return (
    <>
      <dl className="mt-3 divide-y divide-line border-y border-line text-sm leading-relaxed">
        <Line name="To">
          <b>{to.address}</b>
          <span className="block text-[13px] text-ink-muted">
            Found on{" "}
            <a
              href={to.foundOn}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-line-strong underline-offset-[3px] hover:text-ink"
            >
              {placeOf(to.foundOn)}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            , the operator’s own site
          </span>
        </Line>
        <Line name="From">
          {from ?? "Nobody: this copy of Matchi sends no real mail"}
          <span className="block text-[13px] text-ink-muted">
            They don’t see your email address, or your name unless you write it below.
          </span>
        </Line>
        <Line name="Answers go to">
          {replyTo}
          <span className="block text-[13px] text-ink-muted">
            A private address for this message only. Matchi reads what arrives there and shows it
            here.
          </span>
        </Line>
        <Line name="Subject">
          <b>
            <JaText text={subject} />
          </b>
        </Line>
      </dl>
      <h4 className="mt-3 mb-1.5 text-sm font-semibold">The whole text</h4>
      <p className={LETTER}>
        <JaText text={body} />
      </p>
    </>
  );
}

function EditForm({
  view,
  busy,
  onSave,
  onCancel,
}: {
  view: InquiryView;
  busy: boolean;
  onSave: (words: { subject: string; body: string }) => void;
  onCancel: () => void;
}) {
  const [subject, setSubject] = useState(view.subject);
  const [body, setBody] = useState(view.body);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => text.current?.focus({ preventScroll: true }), []);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!busy) onSave({ subject, body });
  }

  return (
    <form onSubmit={save} className="mt-3 text-sm">
      <label className="block font-semibold">
        Subject
        <input
          className={`${field} font-normal`}
          value={subject}
          maxLength={200}
          required
          onChange={(e) => setSubject(e.target.value)}
        />
      </label>
      <label className="mt-3 block font-semibold">
        Text
        <textarea
          ref={text}
          className={`${field} min-h-72 py-2.5 leading-relaxed font-normal`}
          value={body}
          maxLength={5000}
          required
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <p className="mt-2 text-[13px] text-ink-muted">
        Saving doesn’t send it. You approve the new words afterwards.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy}>
          Save the changes
        </button>
        <button type="button" className={btn} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// A mail to a stranger can't be called back, so neither the second half of a double click nor a
// held-down Enter may land here.
function Approve({
  view,
  busy,
  onApprove,
  onCancel,
}: {
  view: InquiryView;
  busy: boolean;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const [triedEnter, setTriedEnter] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => question.current?.focus(), []);
  return (
    <div
      role="group"
      aria-label="Approve and send"
      className="mt-4 rounded-2xl border border-line-strong bg-paper-soft p-4 text-sm leading-relaxed"
    >
      <p
        ref={question}
        tabIndex={-1}
        className="text-base font-semibold wrap-anywhere outline-none"
      >
        Send exactly this to {view.to.address}?
      </p>
      <p className="mt-2">
        Matchi emails the subject and text above to them, once, usually within a minute. After that
        it can’t be changed or called back.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className={btnPrimary}
          disabled={busy}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            setTriedEnter(true);
          }}
          onClick={(event) => {
            if (event.detail < 2) onApprove();
          }}
        >
          Approve and send it
        </button>
        <button type="button" className={btn} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p role="status" className="mt-2 text-[13px] empty:hidden">
        {triedEnter && "Enter doesn’t send it, so that it can’t go by accident. Press Space."}
      </p>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

function factWords(fact: ReplyFact): string {
  switch (fact.kind) {
    case "fee":
      return `${costName(fact.fee)}: ${feeAmount(fact.value).toLowerCase()}`;
    case "viewing": {
      // 2024 has a 29 February.
      const day = DAY.format(Date.UTC(2024, fact.month - 1, fact.day));
      return `Viewing: ${day}${fact.time ? ` at ${fact.time}, Tokyo time` : ", no time given"}`;
    }
    case "taken":
      return "The home is taken";
  }
}

function Reply({ reply }: { reply: InquiryReply }) {
  const { from, fromOperator, subject, text, receivedAt, facts } = reply;
  return (
    <li className="py-4">
      <h4 className="font-semibold wrap-anywhere">
        {fromOperator ? "Answer" : "Not confirmed"} from {from}
      </h4>
      <p className="text-[13px] text-ink-muted">{at(receivedAt)}, Tokyo time</p>
      {!fromOperator && (
        <p className="mt-2 border-l-2 border-brick pl-3 text-sm leading-relaxed">
          <b className="text-brick">This may not be the operator.</b> Matchi couldn’t confirm who
          sent it, so it took no facts from it. Don’t send money or personal details because of it.
          Call or write to the operator through their own site first.
        </p>
      )}
      {facts.length > 0 && (
        <>
          <p className="mt-3 text-sm font-semibold">What it says</p>
          <ul className="mt-1 divide-y divide-line border-y border-line text-sm">
            {facts.map((fact, i) => (
              <li key={i} className="py-2.5 wrap-anywhere">
                <b className="tnum">{factWords(fact)}</b>
                <span className="block text-[13px] text-ink-muted">
                  From their words: “<JaText text={fact.sentence} />”
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 mb-1.5 text-sm">
        <b>
          <JaText text={subject || "No subject"} />
        </b>
      </p>
      <p className={LETTER}>{text ? <JaText text={text} /> : "The mail had no text."}</p>
      <p className="mt-1.5 text-[13px] text-ink-muted">
        Shown as plain text, without working links.
      </p>
    </li>
  );
}

export type InquiryEnd = "discarded" | "missing" | "off";
type Mode = "read" | "edit" | "approve" | "discard";

/** One message Matchi sends for the person: read, change, approve, then follow it. */
export function InquiryThread({
  first,
  onEnd,
}: {
  first: InquiryView;
  onEnd: (why: InquiryEnd) => void;
}) {
  const [view, setView] = useState(first);
  const [mode, setMode] = useState<Mode>("read");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const top = useRef<HTMLDivElement>(null);
  // An answer asked for before the person did something must not undo it on the page.
  const latest = useRef(0);
  const { id, state, problem } = view;

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const next = await inquiriesApi.get(id);
      if (mine === latest.current) setView(next);
    } catch (err) {
      if (mine !== latest.current) return;
      if (isSendingOff(err)) onEnd("off");
      if (codeOf(err) === "INQUIRY_NOT_FOUND") onEnd("missing");
    } finally {
      setNow(Date.now());
    }
  }, [id, onEnd]);

  useEffect(() => {
    if (mode !== "read" || busy) return;
    const look = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const wait = askAgainIn(view, now);
    const timer = wait === null ? undefined : setTimeout(look, wait);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [view, now, mode, busy, refresh]);

  function show(next: Mode, words = "") {
    setMode(next);
    setNote(words);
    // The button that was pressed goes away, and the focus must not go with it.
    if (next === "read") top.current?.focus();
  }

  async function act(action: () => Promise<InquiryView>, next: Mode, done: string) {
    latest.current += 1;
    setBusy(true);
    setNote("");
    try {
      setView(await action());
      show(next, done);
    } catch (err) {
      if (isSendingOff(err)) return onEnd("off");
      // Words that couldn't be saved stay in the form, unless it's too late for them.
      const keepsForm = mode === "edit" && codeOf(err) !== "INQUIRY_GONE_OUT";
      show(keepsForm ? "edit" : "read", inquiryError(err));
      await refresh();
    } finally {
      setNow(Date.now());
      setBusy(false);
    }
  }

  async function discard() {
    latest.current += 1;
    setBusy(true);
    try {
      await inquiriesApi.discard(id);
      onEnd("discarded");
    } catch (err) {
      if (isSendingOff(err)) return onEnd("off");
      show("read", inquiryError(err));
      await refresh();
      setBusy(false);
    }
  }

  const canChange = state === "draft" || state === "approved";
  const canApprove = state === "draft" || (state === "approved" && problem !== null);
  const { subject, body } = view;

  return (
    <div>
      <div
        ref={top}
        role="status"
        tabIndex={-1}
        className="mt-3 rounded-2xl bg-sage p-4 text-sm leading-relaxed outline-none"
      >
        <p className="text-base font-semibold">{inquiryStep(view)}</p>
        <p>{stepWords(view, now)}</p>
        {note && <p className="mt-2 border-t border-line-strong pt-2 font-semibold">{note}</p>}
      </div>
      {view.replies.length > 0 && (
        <ul className="mt-2 divide-y divide-line-strong">
          {view.replies.map((reply) => (
            <Reply key={reply.id} reply={reply} />
          ))}
        </ul>
      )}
      {canChange && mode !== "edit" && <Letter view={view} />}
      {!canChange && (
        <details className="mt-2 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline decoration-line-strong underline-offset-[3px]">
            The message you approved
          </summary>
          <Letter view={view} />
        </details>
      )}
      {mode === "edit" && (
        <EditForm
          view={view}
          busy={busy}
          onSave={(words) =>
            void act(
              () => inquiriesApi.change(id, words),
              "read",
              "Saved. Nothing goes out until you approve the new words.",
            )
          }
          onCancel={() => show("read")}
        />
      )}
      {mode === "approve" && (
        <Approve
          view={view}
          busy={busy}
          onApprove={() => void act(() => inquiriesApi.approve(view), "read", "")}
          onCancel={() => show("read")}
        />
      )}
      {mode === "discard" && (
        <Confirm
          question="Discard this message?"
          action="Discard it"
          busy={busy}
          onConfirm={() => void discard()}
          onCancel={() => show("read")}
        >
          <p className="mt-1">It isn’t sent, and any changes you made to it are lost.</p>
        </Confirm>
      )}
      {mode === "read" && canChange && (
        <div className="mt-4 flex flex-wrap gap-2">
          {canApprove && (
            <button
              type="button"
              className={btnPrimary}
              disabled={busy}
              onClick={() => show("approve")}
            >
              Send it through Matchi…
            </button>
          )}
          {state === "draft" && (
            <button type="button" className={btn} disabled={busy} onClick={() => show("edit")}>
              Change the words
            </button>
          )}
          {state === "approved" && (
            <button
              type="button"
              className={btn}
              disabled={busy}
              onClick={() =>
                void act(
                  () => inquiriesApi.change(id, { subject, body }),
                  "edit",
                  "Your approval is taken back, so nothing goes out while you change it.",
                )
              }
            >
              Take it back and change it
            </button>
          )}
          <button type="button" className={btn} disabled={busy} onClick={() => show("discard")}>
            Discard it
          </button>
        </div>
      )}
    </div>
  );
}
