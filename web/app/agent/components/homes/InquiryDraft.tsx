"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HomeCard, HomeInquiry, InquiryView } from "@tokyo/shared";

import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { inquiriesApi } from "../../lib/client";
import { scrollInPane } from "../../lib/scroll";
import { savedSessionId } from "../../lib/storage";
import { useAccount } from "../account/AccountProvider";
import { btn, btnPrimary } from "../ui";
import { inquiryError, InquiryThread, isSendingOff, type InquiryEnd } from "./InquiryThread";

const HEADING = "text-xl font-semibold tracking-tight outline-none";
const MESSAGE =
  "mt-1.5 rounded-xl border border-line bg-paper-soft p-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere";

type Copied = { language: "Japanese" | "English"; done: boolean } | null;

function CopyResult({ copied }: { copied: Copied }) {
  return (
    <p role="status" className="mt-2 text-[13px] empty:hidden">
      {copied?.done && `Copied the ${copied.language}. Paste it into your email or their form.`}
      {copied?.done === false &&
        "Your browser blocked the clipboard. Select the message to copy it."}
    </p>
  );
}

function CopyIt({ inquiry, card }: { inquiry: HomeInquiry; card: HomeCard }) {
  const [copied, setCopied] = useState<Copied>(null);

  async function copy(language: "Japanese" | "English", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ language, done: true });
    } catch {
      setCopied({ language, done: false });
    }
  }

  return (
    <>
      <div className="@container">
        <div className="mt-3 grid gap-4 @lg:grid-cols-2">
          <div>
            <h4 className="text-sm font-semibold">Japanese</h4>
            <p lang="ja" className={MESSAGE}>
              {inquiry.ja}
            </p>
          </div>
          <div>
            <h4 className="text-sm font-semibold">The same in English</h4>
            <p className={MESSAGE}>
              <JaText text={inquiry.en} />
            </p>
          </div>
        </div>
      </div>
      {inquiry.leftOut.length > 0 && (
        <p className="mt-2 text-[13px] text-ink-muted">
          I left out {inquiry.leftOut.map((wish) => `“${wish}”`).join(", ")}, because it may say
          something about you or about who lives there. Add it yourself if you want them to know.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnPrimary}
          onClick={() => void copy("Japanese", inquiry.ja)}
        >
          Copy the Japanese
        </button>
        <button type="button" className={btn} onClick={() => void copy("English", inquiry.en)}>
          Copy the English
        </button>
        {card.sourceUrl && (
          <a href={card.sourceUrl} target="_blank" rel="noopener noreferrer" className={btn}>
            Open on {card.sourceName}
            <ExternalLinkIcon className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
      <CopyResult copied={copied} />
    </>
  );
}

// What Matchi can do for this home. Null while sending is off, nobody is signed in, or nobody knows
// yet: then the page is the same as without any of this.
interface Offer {
  isOffered: boolean;
  inquiry: InquiryView | null;
}

function useOffer(houseId: string) {
  const isSignedIn = useAccount().status === "signed_in";
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    if (!isSignedIn) return;
    let isOver = false;
    inquiriesApi
      .ofHome(houseId)
      .then(({ inquiries, isOffered }) => {
        if (!isOver) setOffer({ isOffered: isOffered === true, inquiry: inquiries[0] ?? null });
      })
      .catch(() => undefined);
    return () => {
      isOver = true;
      setOffer(null);
    };
  }, [houseId, isSignedIn]);
  return [offer, setOffer] as const;
}

function LetMatchiSend({
  sessionId,
  houseId,
  onWritten,
  onOff,
}: {
  sessionId: string;
  houseId: string;
  onWritten: (inquiry: InquiryView) => void;
  onOff: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function write(language: "ja" | "en") {
    setBusy(true);
    setError("");
    try {
      onWritten(await inquiriesApi.write(sessionId, houseId, language));
    } catch (err) {
      if (isSendingOff(err)) return onOff();
      setError(inquiryError(err));
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 border-t border-line pt-4">
      <h4 className="font-semibold">Or let Matchi send it</h4>
      <p className="mt-1 text-sm leading-relaxed text-ink-muted">
        You see who gets it and every word first, and can change it. Nothing goes out until you
        approve it.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={busy} onClick={() => void write("ja")}>
          Prepare it in Japanese
        </button>
        <button type="button" className={btn} disabled={busy} onClick={() => void write("en")}>
          Prepare it in English
        </button>
      </div>
      <p role="alert" className="mt-2 text-sm empty:hidden">
        {error}
      </p>
    </div>
  );
}

const ENDS: Record<InquiryEnd, string> = {
  discarded: "Discarded. It wasn’t sent.",
  missing: "That message isn’t there any more.",
  off: "",
};

function introFor(offer: Offer | null): string {
  if (offer?.inquiry) return "It asks what the advert leaves out.";
  return offer?.isOffered
    ? "It asks what the advert leaves out. Copy it and send it yourself, or let Matchi send it once you approve it."
    : "It asks what the advert leaves out. Matchi never sends it: copy it, or use the form on the home’s own page.";
}

/** A message to whoever rents the home out. The person sends it, or approves that Matchi does. */
export function InquiryDraft({
  inquiry,
  card,
  startHere = false,
  // The chat's own page keeps its conversation there.
  sessionId = savedSessionId(),
}: {
  inquiry: HomeInquiry;
  card: HomeCard;
  startHere?: boolean;
  sessionId?: string | null;
}) {
  const [offer, setOffer] = useOffer(card.houseId);
  const [note, setNote] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!startHere || !heading.current) return;
    scrollInPane(heading.current, "instant");
    heading.current.focus({ preventScroll: true });
  }, [startHere]);

  const end = useCallback(
    (why: InquiryEnd) => {
      setOffer((was) => (why === "off" || !was ? null : { ...was, inquiry: null }));
      setNote(ENDS[why]);
      heading.current?.focus();
    },
    [setOffer],
  );
  const start = (written: InquiryView) => {
    setOffer({ isOffered: true, inquiry: written });
    setNote("");
    heading.current?.focus();
  };

  return (
    <section>
      <h3 ref={heading} tabIndex={-1} className={HEADING}>
        Message to send
      </h3>
      <p className="mt-1 text-sm text-ink-muted">{introFor(offer)}</p>
      <p role="status" className="mt-2 text-sm font-semibold empty:hidden">
        {note}
      </p>
      {offer?.inquiry ? (
        <>
          <InquiryThread key={offer.inquiry.id} first={offer.inquiry} onEnd={end} />
          <details className="mt-4 border-t border-line pt-1">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline decoration-line-strong underline-offset-[3px]">
              Matchi’s first draft, to copy and send yourself
            </summary>
            <CopyIt inquiry={inquiry} card={card} />
          </details>
        </>
      ) : (
        <>
          <CopyIt inquiry={inquiry} card={card} />
          {offer?.isOffered && sessionId && (
            <LetMatchiSend
              sessionId={sessionId}
              houseId={card.houseId}
              onWritten={start}
              onOff={() => end("off")}
            />
          )}
        </>
      )}
    </section>
  );
}

export function ViewingChecklist({ checks }: { checks: readonly string[] }) {
  return (
    <section>
      <h3 className={HEADING}>Check at the viewing</h3>
      {checks.length === 0 && (
        <p className="mt-2 text-sm">Nothing about this home stands out as needing a closer look.</p>
      )}
      <ul className="mt-2 divide-y divide-line border-y border-line text-sm leading-relaxed empty:hidden">
        {checks.map((check) => (
          <li key={check} className="grid grid-cols-[1.4rem_1fr] py-2.5">
            <span aria-hidden className="mt-1 size-3 rounded-[3px] border border-line-strong" />
            {check}
          </li>
        ))}
      </ul>
    </section>
  );
}
