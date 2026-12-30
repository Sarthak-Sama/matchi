"use client";
import { useState } from "react";
import { photoAt, type HomeCard, type HomeDetail } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { sentenceCase } from "../../../../lib/format";
import { photoAlt, plural } from "../../lib/homes";

function Picture({
  src,
  width,
  alt,
  className,
  onFail,
}: {
  src: string;
  // Pixels wide the frame needs, on a sharp screen.
  width: number;
  alt: string;
  className: string;
  onFail: () => void;
}) {
  return (
    <img
      src={photoAt(src, width)}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onFail}
      className={`${className} bg-sage object-cover`}
    />
  );
}

export function SourcePhotosLink({
  url,
  site,
  label = `See photos on ${site}`,
  onLeave,
}: {
  url: string;
  site: string;
  label?: string;
  onLeave?: () => void;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onLeave}
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-moss underline decoration-line-strong underline-offset-4 hover:text-vermilion-deep"
    >
      {label}
      <ExternalLinkIcon className="size-3.5" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

// What the photos on the person's own screen said, for a home whose pictures Matchi never loads.
function screenLine({ screenPhotos, looks }: HomeCard): string | null {
  if (screenPhotos === undefined) return null;
  if (screenPhotos === 0) return "I haven’t seen its photos. Open it and click the Matchi icon.";
  const from = `${plural(screenPhotos, "photo")} on your screen`;
  if (looks.length === 0) return `Judged from ${from}`;
  return `${sentenceCase(looks.map((look) => look.word).join(", "))}, from ${from}`;
}

function ListingLink({ card, onLeave }: { card: HomeCard; onLeave?: () => void }) {
  if (!card.sourceUrl) return null;
  return (
    <SourcePhotosLink
      url={card.sourceUrl}
      site={card.sourceName}
      label={`More photos and the listing on ${card.sourceName}`}
      onLeave={onLeave}
    />
  );
}

export function HomePhoto({ card, onLeave }: { card: HomeCard; onLeave?: () => void }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photo = card.photoDisplay === "none" ? null : card.photo;
  if (!photo) {
    const seen = screenLine(card);
    if (!seen && !card.sourceUrl) return null;
    return (
      <div className="rounded-xl border border-line px-4 py-1">
        {seen && <p className="pt-2 text-sm">{seen}</p>}
        {card.sourceUrl && (
          <SourcePhotosLink url={card.sourceUrl} site={card.sourceName} onLeave={onLeave} />
        )}
      </div>
    );
  }
  if (failedUrl === photo.url)
    return (
      <div className="grid aspect-[16/9] place-content-center justify-items-center rounded-xl border border-line bg-sage/50 p-4 text-center">
        <p className="text-sm text-ink-muted">The photo didn’t load.</p>
        <SourcePhotosLink url={card.sourceUrl} site={card.sourceName} onLeave={onLeave} />
      </div>
    );
  return (
    <figure>
      <Picture
        src={photo.url}
        width={800}
        alt={photoAlt(card)}
        onFail={() => setFailedUrl(photo.url)}
        className="aspect-[16/9] w-full rounded-xl border border-line"
      />
      <figcaption className="mt-1.5 text-xs text-ink-muted">
        Photo: {photo.credit}
        <span className="block">
          <ListingLink card={card} onLeave={onLeave} />
        </span>
      </figcaption>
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
        width={200}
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
        width={600}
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

export function HomePhotos({
  card,
  photos,
  onLeave,
}: {
  card: HomeCard;
  photos: readonly Photo[];
  onLeave?: () => void;
}) {
  const viewable = photos.filter((photo) => photo.url);
  const gap = missingRooms(card, photos);
  return (
    <section aria-label="Photos" className="space-y-4">
      {viewable.length === 0 && <HomePhoto card={card} onLeave={onLeave} />}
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
        <div>
          <p className="text-xs text-ink-muted">
            Photos: {[...new Set(viewable.map((photo) => photo.credit))].join(", ")}
          </p>
          <ListingLink card={card} onLeave={onLeave} />
        </div>
      )}
      {gap && <p className="border-l-2 border-vermilion pl-3 text-sm">{gap}</p>}
    </section>
  );
}
