"use client";

import type { HomeDetail, InquiryView } from "@tokyo/shared";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { AccountFrame } from "../agent/components/account/AccountFrame";
import { useAccount } from "../agent/components/account/AccountProvider";
import { useLoaded } from "../agent/components/account/useLoaded";
import { InquiryDraft, ViewingChecklist } from "../agent/components/homes/InquiryDraft";
import { inquiryStep, InquiryThread, isSendingOff } from "../agent/components/homes/InquiryThread";
import { btn, btnPrimary, linkBtn } from "../agent/components/ui";
import { homesApi, inquiriesApi } from "../agent/lib/client";
import { messageOf } from "../agent/lib/errors";
import { yen } from "../agent/lib/format";
import { confirmedLine, kindLine, placeLine, plural, shortDate } from "../agent/lib/homes";
import { ExternalLinkIcon } from "../components/icons";
import { JaText } from "../components/JaText";
import { changesOf, forget, loadSaved, type Change, type Saved } from "./saved";

const UNNAMED = "A home you’re watching";
const TONES: Record<Change["tone"], string> = {
  good: "font-semibold text-moss",
  bad: "font-semibold text-brick",
  plain: "",
};

function savedLine({ watchId, choiceIds, since }: Saved): string {
  const why = [
    watchId !== null && "Watching",
    choiceIds.length > 0 && (watchId === null ? "You’d ask about it" : "you’d ask about it"),
  ].filter(Boolean);
  return [why.join(", "), since && `saved ${shortDate(since)}`].filter(Boolean).join(" · ");
}

function MessageAndChecks({
  sessionId,
  houseId,
  inquiry,
  onInquiryEnd,
}: {
  sessionId: string;
  houseId: string;
  inquiry: InquiryView | undefined;
  onInquiryEnd: () => void;
}) {
  const load = useCallback(() => homesApi.detail(sessionId, houseId), [sessionId, houseId]);
  const { data, error, reload } = useLoaded<HomeDetail>(load, messageOf);
  if (error)
    return (
      <>
        <div role="alert" className="border-l-2 border-brick pl-3 text-sm">
          <p>I couldn’t write the message. {error}</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => void reload()}>
            Try again
          </button>
        </div>
        {inquiry && <InquiryThread first={inquiry} onEnd={onInquiryEnd} />}
      </>
    );
  if (!data)
    return <div role="status" aria-label="Writing the message" className="skeleton h-60" />;
  return (
    <div className="space-y-7">
      <InquiryDraft inquiry={data.inquiry} card={data.card} sessionId={sessionId} />
      <ViewingChecklist checks={data.checklist} />
    </div>
  );
}

function Price({ home }: { home: Saved }) {
  if (!home.now?.rentYen) return null;
  const isFromMany = home.watchId !== null && home.now.open > 1;
  return (
    <p className="tnum shrink-0 text-[15px] sm:text-right">
      <b>
        {isFromMany && "from "}
        {yen(home.now.rentYen)}
      </b>
      <span className="text-xs text-ink-muted"> rent a month</span>
    </p>
  );
}

function SavedRow({
  home,
  now,
  inquiry,
  onForget,
  onClose,
}: {
  home: Saved;
  now: number;
  inquiry: InquiryView | undefined;
  onForget: (home: Saved) => void;
  onClose: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { card, houseId, sessionId, conversation } = home;
  const name = home.name ?? UNNAMED;
  return (
    <li className="py-5">
      <div className="flex flex-col gap-x-4 gap-y-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 className="min-w-0 text-[1.3rem] leading-tight font-semibold tracking-tight wrap-anywhere">
          <JaText text={name} />
        </h2>
        <Price home={home} />
      </div>
      {card && (
        <p className="mt-1 text-sm text-ink-muted">
          <JaText text={placeLine(card)} />
          <span className="block">{kindLine(card)}</span>
        </p>
      )}
      <div className="mt-2 space-y-0.5 text-sm leading-relaxed">
        {card ? (
          changesOf(home, now).map(({ text, tone }) => (
            <p key={text} className={TONES[tone]}>
              {text}
            </p>
          ))
        ) : (
          <p>
            {home.url
              ? "I can’t look this one up any more. Its own page may still show it."
              : "This home is no longer listed."}
          </p>
        )}
        <p className="text-[13px] text-ink-muted">
          {card && `${confirmedLine(card, now)}. `}
          {savedLine(home)}
          {conversation && ` in “${conversation}”`}.
        </p>
        {inquiry && !isOpen && (
          <p>
            Message through Matchi: <b>{inquiryStep(inquiry)}</b>
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {card && houseId && (
          <button
            type="button"
            className={btn}
            aria-expanded={isOpen}
            aria-label={`Message and viewing checklist for ${name}`}
            onClick={() => {
              setIsOpen(!isOpen);
              if (isOpen) onClose();
            }}
          >
            Message and viewing checklist
          </button>
        )}
        {home.url && (
          <a href={home.url} target="_blank" rel="noopener noreferrer" className={btn}>
            Open its page
            <ExternalLinkIcon className="size-3" />
            <span className="sr-only">for {name} (opens in a new tab)</span>
          </a>
        )}
        <Link
          href={`/agent?s=${encodeURIComponent(sessionId)}`}
          className={`${linkBtn} inline-flex min-h-11 items-center px-1`}
        >
          Go to its chat<span className="sr-only"> for {name}</span>
        </Link>
        <button
          type="button"
          className={`${linkBtn} min-h-11 px-1`}
          aria-label={`Remove ${name}`}
          onClick={() => onForget(home)}
        >
          Remove
        </button>
      </div>
      {isOpen && houseId && (
        <div className="mt-5">
          <MessageAndChecks
            sessionId={sessionId}
            houseId={houseId}
            inquiry={inquiry}
            onInquiryEnd={onClose}
          />
        </div>
      )}
    </li>
  );
}

// Messages whose home can't open them above: it left the list, or its advert is gone.
function OtherMessages({
  inquiries,
  onChange,
}: {
  inquiries: readonly InquiryView[];
  onChange: () => void;
}) {
  if (inquiries.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="font-serif text-2xl tracking-editorial">Other messages</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Prepared or sent through Matchi, about homes you can’t open above.
      </p>
      <ul className="mt-3 divide-y divide-line border-y border-line-strong">
        {inquiries.map((inquiry) => (
          <li key={inquiry.id}>
            <details>
              <summary className="min-h-11 cursor-pointer py-3 text-sm wrap-anywhere">
                <b className="text-base">
                  <JaText text={inquiry.homeName} />
                </b>{" "}
                · {inquiryStep(inquiry)}
              </summary>
              <div className="pb-5">
                <InquiryThread first={inquiry} onEnd={onChange} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function loadInquiries(): Promise<InquiryView[]> {
  try {
    return (await inquiriesApi.list()).inquiries;
  } catch (err) {
    if (isSendingOff(err)) return [];
    throw err;
  }
}

function useInquiries(signedIn: boolean) {
  const load = useCallback(
    () => (signedIn ? loadInquiries() : Promise.resolve<InquiryView[]>([])),
    [signedIn],
  );
  return useLoaded(load, messageOf);
}

function SavedList({ signedIn }: { signedIn: boolean }) {
  const load = useCallback(() => loadSaved(signedIn), [signedIn]);
  const { data, error, reload } = useLoaded(load, messageOf);
  const [note, setNote] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  const [now] = useState(() => Date.now());
  const messages = useInquiries(signedIn);
  const reloadMessages = useCallback(() => void messages.reload(), [messages.reload]);
  const opensAbove = ({ houseId }: InquiryView): boolean =>
    data?.homes.some((home) => home.card && home.houseId === houseId) ?? false;

  async function remove(home: Saved) {
    // The row goes away, and the focus must not go with it.
    status.current?.focus();
    try {
      await forget(home);
      setNote(`Removed ${home.name ?? "it"}.`);
    } catch (err) {
      setNote(`I couldn’t remove it. ${messageOf(err)}`);
    }
    await reload();
  }

  return (
    <>
      <p ref={status} role="status" tabIndex={-1} className="mt-4 text-sm outline-none empty:mt-0">
        {note}
      </p>
      {error && (
        <div role="alert" className="mt-4 text-sm">
          <p>{error}</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}
      {!data && !error && (
        <div role="status" aria-label="Loading your saved homes" className="mt-6 space-y-3">
          <div className="skeleton h-32" />
          <div className="skeleton h-32" />
        </div>
      )}
      {data && data.homes.length === 0 && (
        <div className="mt-6">
          <p>
            None yet. In a home search, choose “I’d ask about this” or “Watch this house”, and the
            home is kept here.
          </p>
          <Link href="/agent" className={`${btnPrimary} mt-4`}>
            Look for a home
          </Link>
        </div>
      )}
      {data && data.homes.length > 0 && (
        <ul className="mt-6 divide-y divide-line border-y border-line-strong">
          {data.homes.map((home) => (
            <SavedRow
              key={home.houseId ?? home.url}
              home={home}
              now={now}
              inquiry={messages.data?.find(({ houseId }) => houseId === home.houseId)}
              onForget={(one) => void remove(one)}
              onClose={reloadMessages}
            />
          ))}
        </ul>
      )}
      {data && data.forgotten > 0 && (
        <p className="mt-4 text-sm text-ink-muted">
          {plural(data.forgotten, "home")} you chose came from sites whose adverts I may only keep
          for a day, so I can’t show {data.forgotten === 1 ? "it" : "them"} any more.
        </p>
      )}
      {data && messages.data && (
        <OtherMessages
          inquiries={messages.data.filter((one) => !opensAbove(one))}
          onChange={reloadMessages}
        />
      )}
      {messages.error && (
        <div role="alert" className="mt-4 text-sm">
          <p>I couldn’t load the messages Matchi sent for you. {messages.error}</p>
          <button type="button" className={`${btn} mt-2`} onClick={reloadMessages}>
            Try again
          </button>
        </div>
      )}
    </>
  );
}

export function SavedPage() {
  const { status } = useAccount();
  const isKnown = status !== "loading" && status !== "unknown";
  return (
    <AccountFrame>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Saved homes</h1>
      {status === "loading" && (
        <p role="status" className="mt-4 text-sm text-ink-muted">
          Loading…
        </p>
      )}
      {status === "unknown" && (
        <>
          <p className="mt-4">I couldn’t reach Matchi to open your saved homes.</p>
          <button type="button" className={`${btn} mt-4`} onClick={() => window.location.reload()}>
            Try again
          </button>
        </>
      )}
      {isKnown && (
        <>
          <p className="mt-2 text-sm text-ink-muted">
            {status === "signed_in"
              ? "Homes you’re watching or would ask about, from every conversation in your account."
              : "Homes you’re watching or would ask about, from the conversations in this browser."}
            {status === "anonymous" && (
              <>
                {" "}
                <Link href="/sign-in" className="underline underline-offset-[3px]">
                  Sign in
                </Link>{" "}
                to keep them.
              </>
            )}
          </p>
          <SavedList signedIn={status === "signed_in"} />
        </>
      )}
    </AccountFrame>
  );
}
