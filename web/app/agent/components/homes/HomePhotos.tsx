"use client";
import { useState } from "react";
import type { HomeCard, HomeDetail } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { sentenceCase } from "../../../../lib/format";
import { photoAlt } from "../../lib/homes";

function Picture({
  src,
  alt,
  className,
  onFail,
}: {
  src: string;
  alt: string;
  className: string;
  onFail: () => void;
}) {
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onFail}
      className={`${className} bg-sage object-cover`}
    />
  );
}

export function SourcePhotosLink({ url, site }: { url: string; site: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-moss underline decoration-line-strong underline-offset-4 hover:text-vermilion-deep"
    >
      See photos on {site}
      <ExternalLinkIcon className="size-3.5" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export function HomePhoto({ card }: { card: HomeCard }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photo = card.photoDisplay === "none" ? null : card.photo;
  if (!photo)
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-1">
        <SourcePhotosLink url={card.sourceUrl} site={card.sourceName} />
      </div>
    );
  if (failedUrl === photo.url)
    return (
      <div className="grid aspect-[16/9] place-content-center justify-items-center rounded-xl border border-line bg-sage/50 p-4 text-center">
        <p className="text-sm text-ink-muted">The photo didn’t load.</p>
        <SourcePhotosLink url={card.sourceUrl} site={card.sourceName} />
      </div>
    );
  return (
    <figure>
      <Picture
        src={photo.url}
        alt={photoAlt(card)}
        onFail={() => setFailedUrl(photo.url)}
        className="aspect-[16/9] w-full rounded-xl border border-line"
      />
      <figcaption className="mt-1.5 text-xs text-ink-muted">Photo: {photo.credit}</figcaption>
    </figure>
  );
}

export function RowPhoto({ card }: { card: HomeCard }) {
  const [failed, setFailed] = useState(false);
  const photo = card.photoDisplay === "none" || failed ? null : card.photo;
  const frame = "size-16 shrink-0 rounded-lg border border-line";
  if (photo)
    return (
      <Picture
        src={photo.url}
        alt={photoAlt(card)}
        onFail={() => setFailed(true)}
        className={frame}
      />
    );
  return (
    <span
      className={`${frame} grid place-items-center text-center text-[11px] leading-tight text-ink-muted`}
    >
      No photo here
    </span>
  );
}

type Photo = HomeDetail["photos"][number];

const roomName = (photo: Photo) =>
  photo.roomType ? sentenceCase(photo.roomType.replaceAll("_", " ")) : "Other photos";

function byRoom(photos: readonly Photo[]): [string, Photo[]][] {
  const rooms = new Map<string, Photo[]>();
  for (const photo of photos)
    rooms.set(roomName(photo), [...(rooms.get(roomName(photo)) ?? []), photo]);
  return [...rooms];
}

function lookWords(card: HomeCard, photoId: string): string[] {
  return card.looks.filter((look) => look.photoIds.includes(photoId)).map((look) => look.word);
}

function RoomPhoto({ card, photo, room }: { card: HomeCard; photo: Photo; room: string }) {
  const [failed, setFailed] = useState(false);
  if (!photo.url || failed) return null;
  return (
    <li>
      <Picture
        src={photo.url}
        alt={[room, ...lookWords(card, photo.photoId)].join(", ")}
        onFail={() => setFailed(true)}
        className="aspect-[4/3] w-full rounded-lg border border-line"
      />
    </li>
  );
}

const USUAL_ROOMS = ["kitchen", "bath"] as const;

function missingRooms(card: HomeCard, photos: readonly Photo[]): string | null {
  if (!card.hasInsidePhoto) return "The advert doesn’t show the rooms.";
  const shown = photos.map((photo) => photo.roomType ?? "").join(" ");
  // A photo without a label could be of any room.
  if (photos.length === 0 || photos.some((photo) => !photo.roomType)) return null;
  const missing = USUAL_ROOMS.filter((room) => !shown.includes(room));
  if (missing.length === 0) return null;
  return `The listing doesn’t show the ${missing.join(" or the ")}, so ask.`;
}

export function HomePhotos({ card, photos }: { card: HomeCard; photos: readonly Photo[] }) {
  const viewable = photos.filter((photo) => photo.url);
  const gap = missingRooms(card, photos);
  return (
    <section aria-label="Photos" className="space-y-4">
      {viewable.length === 0 && <HomePhoto card={card} />}
      {byRoom(viewable).map(([room, shots]) => (
        <div key={room}>
          <h3 className="mb-2 text-sm font-semibold">{room}</h3>
          <ul className={`grid gap-2 ${shots.length > 1 ? "grid-cols-2" : ""}`}>
            {shots.map((photo) => (
              <RoomPhoto key={photo.photoId} card={card} photo={photo} room={room} />
            ))}
          </ul>
        </div>
      ))}
      {viewable.length > 0 && (
        <p className="text-xs text-ink-muted">
          Photos: {[...new Set(viewable.map((photo) => photo.credit))].join(", ")}
        </p>
      )}
      {gap && <p className="border-l-2 border-vermilion pl-3 text-sm">{gap}</p>}
    </section>
  );
}
