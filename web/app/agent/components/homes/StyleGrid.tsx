"use client";
import { useEffect, useState, type ReactNode } from "react";
import { photoAt, type StylePicture } from "@tokyo/shared";
import { homesApi } from "../../lib/client";
import { messageOf } from "../../lib/errors";
import { plural } from "../../lib/homes";
import type { HomeActions } from "../../lib/useHomes";
import { CheckIcon } from "../../../components/icons";
import { btnPrimary, linkBtn } from "../ui";

const SHOWN = 12;
const MOST = 4;
const columns = "grid grid-cols-2 gap-2 @min-[450px]:grid-cols-3";
const creditLink = "underline decoration-line-strong underline-offset-2 hover:text-ink";

export function StyleImage({
  picture,
  alt,
  className,
  onFail,
}: {
  picture: StylePicture;
  alt: string;
  className: string;
  onFail: () => void;
}) {
  return (
    <img
      src={photoAt(picture.url, 600)}
      alt={alt}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onFail}
      className={`${className} w-full bg-sage object-cover`}
    />
  );
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={creditLink}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function PictureCredit({ picture }: { picture: StylePicture }) {
  const { credit, licence, sourceUrl } = picture;
  return (
    <>
      Photo: <OutLink href={sourceUrl}>{credit}</OutLink>
      {licence && (
        <>
          , <OutLink href={licence.url}>{licence.name}</OutLink>, resized
        </>
      )}
    </>
  );
}

function Tile({
  picture,
  isPicked,
  disabled,
  onPick,
  onFail,
}: {
  picture: StylePicture;
  isPicked: boolean;
  disabled: boolean;
  onPick: () => void;
  onFail: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isPicked}
      aria-label={picture.about}
      disabled={disabled}
      onClick={onPick}
      className={`relative overflow-hidden rounded-xl border border-line outline-offset-2 transition-opacity motion-reduce:transition-none disabled:opacity-60 ${isPicked ? "ring-3 ring-vermilion" : "enabled:hover:opacity-90"}`}
    >
      <StyleImage picture={picture} alt="" className="aspect-[4/3]" onFail={onFail} />
      {isPicked && (
        <span className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-vermilion-deep text-paper-soft">
          <CheckIcon />
        </span>
      )}
    </button>
  );
}

function Credits({ pictures }: { pictures: readonly StylePicture[] }) {
  return (
    <details className="text-xs text-ink-muted">
      <summary className="flex min-h-11 cursor-pointer items-center underline decoration-line-strong underline-offset-[3px]">
        Who took these photos
      </summary>
      <ul className="space-y-1.5 pb-2 wrap-anywhere">
        {pictures.map((picture) => (
          <li key={picture.id}>
            {picture.about}. <PictureCredit picture={picture} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function pickedLine(count: number): string {
  if (count === 0) return `Tap one to ${MOST}. Three or more tell me the most.`;
  if (count === MOST) return `${MOST} picked. That’s the most I can take.`;
  return `${count} picked.`;
}

// The other way in, for somebody who would rather look than find the words.
export function StyleGrid({
  sessionId,
  disabled,
  homes,
  onSave,
  leave,
}: {
  sessionId: string;
  disabled: boolean;
  homes: HomeActions;
  onSave: (receipt: string, save: () => Promise<boolean>) => void;
  leave?: { label: string; onLeave: () => void };
}) {
  const [pictures, setPictures] = useState<StylePicture[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setPictures(null);
    setPicked([]);
    setError(null);
    homesApi
      .stylePictures(sessionId)
      .then((answer) => active && setPictures(answer.pictures))
      .catch((err: unknown) => active && setError(messageOf(err)));
    return () => {
      active = false;
    };
  }, [sessionId, attempt]);

  const drop = (id: string) => {
    setPictures((old) => old?.filter((picture) => picture.id !== id) ?? null);
    setPicked((old) => old.filter((other) => other !== id));
  };
  const toggle = (id: string) =>
    setPicked((old) => {
      if (old.includes(id)) return old.filter((other) => other !== id);
      return old.length < MOST ? [...old, id] : old;
    });

  const back = leave && (
    <button type="button" className={`${linkBtn} min-h-11`} onClick={leave.onLeave}>
      {leave.label}
    </button>
  );
  if (error)
    return (
      <div role="alert" className="space-y-1 text-sm">
        <p>{error}</p>
        <div className="flex flex-wrap gap-4">
          <button
            type="button"
            className={`${linkBtn} min-h-11`}
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
          {back}
        </div>
      </div>
    );
  async function save() {
    const over = (pictures ?? []).map(({ id }) => id).filter((id) => !picked.includes(id));
    const isSaved = await homes.pickStyle(picked, over);
    // One of them may not be shown any more, so ask for the photos again.
    if (!isSaved) setAttempt((n) => n + 1);
    return isSaved;
  }

  // Choosing needs at least one other to choose it over.
  if (pictures && pictures.length < 2)
    return (
      <div className="text-sm">
        <p role="status">I have no photos to show you right now.</p>
        {back}
      </div>
    );

  return (
    <div className="@container space-y-3">
      <p className="text-sm text-ink-muted">
        Pick the rooms you’d want to live in. This takes a few more taps than words do.
      </p>
      {pictures ? (
        <div role="group" aria-label="Photos of rooms" className={columns}>
          {pictures.map((picture) => (
            <Tile
              key={picture.id}
              picture={picture}
              isPicked={picked.includes(picture.id)}
              disabled={disabled}
              onPick={() => toggle(picture.id)}
              onFail={() => drop(picture.id)}
            />
          ))}
        </div>
      ) : (
        <div role="status" aria-label="Loading photos of rooms" className={columns}>
          {Array.from({ length: SHOWN }, (_, i) => (
            <div key={i} className="skeleton aspect-[4/3] rounded-xl" />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          className={btnPrimary}
          disabled={disabled || picked.length === 0 || picked.length === pictures?.length}
          onClick={() => onSave(`You picked ${plural(picked.length, "photo")}`, save)}
        >
          Done
        </button>
        <p role="status" className="text-sm text-ink-muted">
          {pictures && pickedLine(picked.length)}
        </p>
      </div>
      {back}
      {pictures && <Credits pictures={pictures} />}
    </div>
  );
}
