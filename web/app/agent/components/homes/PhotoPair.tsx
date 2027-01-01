"use client";
import { useState } from "react";
import type { StylePicture } from "@tokyo/shared";
import { linkBtn } from "../ui";
import { PictureCredit, StyleImage } from "./StyleGrid";

function Choice({
  picture,
  name,
  disabled,
  onChoose,
  onFail,
}: {
  picture: StylePicture;
  name: string | undefined;
  disabled: boolean;
  onChoose: () => void;
  onFail: () => void;
}) {
  return (
    <figure className="min-w-0">
      <button
        type="button"
        aria-label={[picture.about, picture.isStandIn ? undefined : name]
          .filter(Boolean)
          .join(", ")}
        disabled={disabled}
        onClick={onChoose}
        className="block w-full overflow-hidden rounded-2xl border border-line outline-offset-2 transition-[border-color] enabled:hover:border-moss disabled:opacity-60 motion-reduce:transition-none"
      >
        <StyleImage picture={picture} alt="" className="aspect-[3/2]" onFail={onFail} />
      </button>
      <figcaption className="mt-1.5 text-xs text-ink-muted wrap-anywhere">
        {name && <span className="block text-sm font-semibold text-ink">{name}</span>}
        {picture.isStandIn && (
          <span className="block text-ink">A photo like this home, not of it.</span>
        )}
        <PictureCredit picture={picture} />
      </figcaption>
    </figure>
  );
}

export function PhotoPair({
  pair,
  names,
  disabled,
  onChoose,
  onSkip,
}: {
  pair: { a: StylePicture; b: StylePicture };
  names: readonly (string | undefined)[];
  disabled: boolean;
  onChoose: (chosen: StylePicture, over: StylePicture) => void;
  onSkip: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const { a, b } = pair;
  // One photo alone is nothing to choose between.
  if (failed)
    return (
      <p role="status" className="text-sm">
        One of the two photos didn’t load, so I’ll skip this question.
      </p>
    );
  return (
    <div className="@container">
      <div className="grid gap-3 @min-[450px]:grid-cols-2">
        {[
          { picture: a, other: b },
          { picture: b, other: a },
        ].map(({ picture, other }, i) => (
          <Choice
            key={picture.id}
            picture={picture}
            name={names[i]}
            disabled={disabled}
            onChoose={() => onChoose(picture, other)}
            onFail={() => setFailed(true)}
          />
        ))}
      </div>
      <button type="button" className={`${linkBtn} mt-1 min-h-11`} onClick={onSkip}>
        Can’t choose
      </button>
    </div>
  );
}
