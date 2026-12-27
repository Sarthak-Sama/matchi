import { useState } from "react";

import {
  accountMessage,
  closeMailDoor,
  mailDoor,
  openMailDoor,
  type DoorMessage,
  type MailDoor as MailDoorView,
} from "../../../../lib/account";
import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { plural } from "../../lib/homes";
import { btn, btnPrimary } from "../ui";
import { Confirm } from "./Confirm";
import { LoadFailed, Section } from "./Section";
import { useLoaded } from "./useLoaded";
import { dayOf } from "./words";

const MAIL_DOOR_ID = "mail-door";
const SITE_NAMES: Record<string, string> = {
  suumo: "SUUMO",
  "homes-co-jp": "HOME’S",
  gaijinpot: "GaijinPot",
};

const siteOf = (link: string): string | null => {
  const url = URL.canParse(link) ? new URL(link) : null;
  return url && /^https?:$/.test(url.protocol) ? url.hostname : null;
};

function HowTo() {
  return (
    <>
      <h3 className="mt-6 text-lg font-semibold tracking-tight">Set it up at a site</h3>
      <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
        <li>On the site, search with the area, rent and size you want.</li>
        <li>
          Look for a way to get new homes for that search by email. SUUMO and HOME’S are in
          Japanese: look for the words <span lang="ja">新着</span> (new homes) and{" "}
          <span lang="ja">メール</span> (email). On GaijinPot, look for email alerts.
        </li>
        <li>Where it asks for an email address, paste the private one above.</li>
        <li>
          The site may send a message to confirm it. Come back here, choose “Look for new mail”, and
          open the link it holds.
        </li>
      </ol>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
        These are words to look for, because each site changes its own pages. If a site only writes
        to the address you signed up with, have your email program forward its messages here. If
        that is Gmail, its question to confirm shows up here too. Don’t use this address to sign in
        anywhere: mail that isn’t about new homes is thrown away unread.
      </p>
    </>
  );
}

function Message({ message }: { message: DoorMessage }) {
  const { from, subject, text, links, receivedAt } = message;
  return (
    <li className="py-4">
      <p className="font-semibold wrap-anywhere">
        <JaText text={subject || "No subject"} />
      </p>
      <p className="text-[13px] wrap-anywhere text-ink-muted">
        From {from}, {dayOf(receivedAt)}
      </p>
      <p className="mt-2 rounded-xl border border-line bg-paper-soft p-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere">
        <JaText text={text} />
      </p>
      {links.length > 0 && (
        <>
          <p className="mt-3 text-sm font-semibold">Links in it</p>
          <ul className="mt-1 divide-y divide-line border-y border-line">
            {links.map((link) => {
              const site = siteOf(link);
              return (
                <li key={link} className="py-3">
                  <p className="text-[13px] wrap-anywhere">{link}</p>
                  {site && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${btn} mt-2 max-w-full py-1 wrap-anywhere`}
                    >
                      Open {site}
                      <ExternalLinkIcon className="size-3 shrink-0" />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </li>
  );
}

function Arrived({ door }: { door: MailDoorView }) {
  return (
    <>
      {door.messages.length > 0 && (
        <>
          <h3 className="mt-6 text-lg font-semibold tracking-tight">Waiting for you to confirm</h3>
          <p className="mt-1 text-sm text-ink-muted">
            Open a link only if you just asked that site for emails. Messages stay here for a week.
          </p>
          <ul className="mt-1 divide-y divide-line-strong">
            {door.messages.map((message) => (
              <Message key={`${message.receivedAt} ${message.subject}`} message={message} />
            ))}
          </ul>
        </>
      )}
      <h3 className="mt-6 text-lg font-semibold tracking-tight">Emails read this week</h3>
      {door.read.length === 0 ? (
        <p className="mt-1 text-sm">None yet.</p>
      ) : (
        <ul className="tnum mt-2 divide-y divide-line border-y border-line text-sm">
          {door.read.map(({ site, homes, receivedAt }, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-4 py-2.5">
              <span>
                {SITE_NAMES[site] ?? site}, {dayOf(receivedAt)}
              </span>
              <b>{homes === 0 ? "No new homes" : `${plural(homes, "home")} added`}</b>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const QUESTIONS = {
  replace: {
    question: "Get a new address?",
    action: "Get a new address",
    done: "This is your new address. The old one has stopped working.",
    words:
      "The old address stops working at once, so every site needs the new one before it can reach Matchi again.",
  },
  close: {
    question: "Close this address?",
    action: "Close the address",
    done: "The address is closed. Mail to it is thrown away unread.",
    words:
      "It stops working at once and can’t be brought back. You can get another one later. The sites may go on sending until you stop them there.",
  },
};

/** The private address where listing sites send new homes. Not on the page at all while it is off. */
export function MailDoor() {
  const { data: door, setData, error, reload } = useLoaded(mailDoor);
  const [asking, setAsking] = useState<keyof typeof QUESTIONS | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function act(action: () => Promise<MailDoorView | null>, done: string) {
    setBusy(true);
    setNote("");
    try {
      setData(await action());
      setNote(done);
      setAsking(null);
      document.getElementById(MAIL_DOOR_ID)?.focus();
    } catch (err) {
      setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setNote("Copied the address.");
    } catch {
      setNote("Your browser blocked the clipboard. Select the address to copy it.");
    }
  }

  async function lookAgain() {
    setBusy(true);
    setNote("");
    try {
      setData(await mailDoor());
      setNote("This is everything that has come so far.");
    } catch (err) {
      setNote(accountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!door && !error) return null;
  return (
    <Section id={MAIL_DOOR_ID} title="Mail from listing sites">
      <p className="mt-2 text-sm leading-relaxed">
        SUUMO, HOME’S and GaijinPot can email you new homes. Give them a private address from Matchi
        instead of your own, and those homes are added to the search you used last. Matchi reads
        only mail that a listing site itself sent, and throws the rest away unread.
      </p>
      {error && <LoadFailed message={error} onRetry={() => void reload()} />}
      {door?.address && (
        <>
          <p className="mt-4 text-sm font-semibold">Your private address</p>
          <p className="mt-1 rounded-xl border border-line-strong bg-paper-soft p-3 font-mono text-sm wrap-anywhere select-all">
            {door.address}
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Give it only to listing sites. Anyone who has it can write to it.
          </p>
        </>
      )}
      <p role="status" className="mt-3 text-sm font-semibold empty:hidden">
        {note}
      </p>
      {door && !door.address && (
        <button
          type="button"
          className={`${btnPrimary} mt-4`}
          disabled={busy}
          onClick={() => void act(openMailDoor, "This is your address.")}
        >
          Get a private address
        </button>
      )}
      {door?.address && (
        <>
          {asking ? (
            <Confirm
              key={asking}
              question={QUESTIONS[asking].question}
              action={QUESTIONS[asking].action}
              busy={busy}
              onConfirm={() =>
                void act(
                  asking === "replace"
                    ? openMailDoor
                    : async () => {
                        await closeMailDoor();
                        return mailDoor();
                      },
                  QUESTIONS[asking].done,
                )
              }
              onCancel={() => setAsking(null)}
            >
              <p className="mt-1">
                {QUESTIONS[asking].words} The messages below go. Homes already added stay.
              </p>
            </Confirm>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimary}
                onClick={() => void copy(door.address ?? "")}
              >
                Copy the address
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => void lookAgain()}
              >
                Look for new mail
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => setAsking("replace")}
              >
                Get a new address
              </button>
              <button
                type="button"
                className={`${btn} !text-brick`}
                disabled={busy}
                onClick={() => setAsking("close")}
              >
                Close it
              </button>
            </div>
          )}
          <Arrived door={door} />
          <HowTo />
        </>
      )}
    </Section>
  );
}
