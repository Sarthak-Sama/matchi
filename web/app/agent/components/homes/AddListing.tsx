"use client";

import type { ReadRoom, ScreenshotHome, ScreenshotReading } from "@tokyo/shared";
import { useState, type ChangeEvent, type FormEvent } from "react";

import { homesApi } from "../../lib/client";
import { messageOf } from "../../lib/errors";
import { plural } from "../../lib/homes";
import { btnPrimary, field } from "../ui";

// Wide enough to read small print, and small enough to send from a phone.
const MAX_SIDE = 2200;
const QUALITY = 0.85;

// Redrawn before it is sent, which drops what the file says about the phone and the place.
async function redrawn(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const shrink = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * shrink);
  canvas.height = Math.round(picture.height * shrink);
  const drawing = canvas.getContext("2d")!;
  drawing.fillStyle = "white";
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const url = canvas.toDataURL("image/jpeg", QUALITY);
  return url.slice(url.indexOf(",") + 1);
}

const CANNOT_READ = "I can’t read screenshots right now. Copy the page and paste it instead.";

const FIELDS = [
  { name: "rentYen", label: "Rent a month (¥)", number: true },
  { name: "commonYen", label: "Management fee a month (¥)", number: true },
  { name: "depositYen", label: "Deposit (¥)", number: true },
  { name: "keyMoneyYen", label: "Key money (¥)", number: true },
  { name: "layout", label: "Layout", number: false },
  { name: "sizeSqm", label: "Size (m²)", number: true },
  { name: "station", label: "Nearest station", number: false },
  { name: "walkMinutes", label: "Minutes on foot", number: true },
  { name: "floor", label: "Floor", number: true },
  { name: "builtYear", label: "Year built", number: true },
  { name: "buildingName", label: "Building", number: false },
  { name: "address", label: "Address", number: false },
] as const satisfies readonly { name: keyof ScreenshotHome; label: string; number: boolean }[];

// An empty box stays unknown, which is not the same as nothing to pay.
function roomFrom(form: FormData, home: number, at: string): ReadRoom | null {
  if (form.get(`${home}.keep`) === null) return null;
  const text = (name: keyof ScreenshotHome) =>
    String(form.get(`${home}.${name}`) ?? "").trim() || null;
  const number = (name: keyof ScreenshotHome) => {
    const written = text(name);
    return written === null ? null : Number(written);
  };
  const whole = (name: keyof ScreenshotHome) => {
    const value = number(name);
    return value === null ? null : Math.round(value);
  };
  const fee = (name: keyof ScreenshotHome) => {
    const yen = whole(name);
    if (yen === null) return { state: "unknown" as const };
    if (yen === 0) return { state: "zero" as const, from: "listing" as const, at };
    return { state: "known" as const, yen, from: "listing" as const, at };
  };
  const station = text("station");
  return {
    label: null,
    layout: text("layout"),
    sizeSqm: number("sizeSqm"),
    tatami: null,
    rentYen: whole("rentYen")!,
    fees: { common: fee("commonYen"), deposit: fee("depositYen"), key_money: fee("keyMoneyYen") },
    statedTotalYen: null,
    status: null,
    availableFrom: null,
    stops: station === null ? null : [{ station, walkMinutes: whole("walkMinutes") }],
    address: text("address"),
    url: null,
    facts: null,
    bedroomsTatami: null,
    planUrl: null,
    previewUrl: null,
    photos: null,
    advertiser: null,
    updatedOn: null,
    buildingName: text("buildingName"),
    builtYear: whole("builtYear"),
    floor: whole("floor"),
  };
}

function Figures({ home, at, count }: { home: ScreenshotHome; at: number; count: number }) {
  const [kept, setKept] = useState(true);
  return (
    <fieldset className="border-t border-line py-3">
      <legend className="sr-only">
        Home {at + 1} of {count}
      </legend>
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name={`${at}.keep`}
          checked={kept}
          onChange={(e) => setKept(e.target.checked)}
          className="size-5"
        />
        Add {count === 1 ? "this home" : `home ${at + 1}`}
      </label>
      <div className="grid grid-cols-2 gap-3">
        {FIELDS.map(({ name, label, number }) => (
          <label key={name} className="flex flex-col justify-end text-xs font-medium">
            {label}
            <input
              className={field}
              name={`${at}.${name}`}
              defaultValue={home[name] ?? ""}
              type={number ? "number" : "text"}
              step={number ? "any" : undefined}
              required={kept && name === "rentYen"}
              disabled={!kept}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type State =
  | { step: "waiting"; say: string }
  | { step: "reading" }
  | { step: "confirm"; homes: ScreenshotHome[]; key: number; sending: boolean };

function stateAfter(reading: ScreenshotReading, key: number): State {
  if (reading.state === "read") {
    return { step: "confirm", homes: reading.homes, key, sending: false };
  }
  const say =
    reading.state === "nothing" ? "I couldn’t find a home in that screenshot." : CANNOT_READ;
  return { step: "waiting", say };
}

function saying(state: State): string {
  if (state.step === "reading") return "Reading your screenshot…";
  if (state.step === "waiting") return state.say;
  return `Read ${plural(state.homes.length, "home")}. Check every figure: a screenshot can be misread. Leave a box empty if the listing doesn’t say.`;
}

// Nothing is ranked until the person has seen each figure and pressed Add.
export function AddListing({
  sessionId,
  onAdd,
  saysAdded = true,
}: {
  sessionId: string;
  // How many were added, or null when they could not be sent.
  onAdd: (rooms: ReadRoom[]) => Promise<number | null>;
  // False where the page around it already says what was added.
  saysAdded?: boolean;
}) {
  const [state, setState] = useState<State>({ step: "waiting", say: "" });

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    setState({ step: "reading" });
    try {
      const image = await redrawn(file).catch(() => null);
      if (image === null) {
        setState({ step: "waiting", say: "That doesn’t look like a picture I can read." });
        return;
      }
      setState(stateAfter(await homesApi.readScreenshot(sessionId, image), Date.now()));
    } catch (err) {
      setState({ step: "waiting", say: messageOf(err) });
    }
  }

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state.step !== "confirm") return;
    const form = new FormData(e.currentTarget);
    const at = new Date().toISOString();
    const rooms = state.homes.flatMap((_, home) => roomFrom(form, home, at) ?? []);
    if (rooms.length === 0) {
      setState({ step: "waiting", say: "Nothing added." });
      return;
    }
    setState({ ...state, sending: true });
    const added = await onAdd(rooms);
    if (added === null) {
      setState({ ...state, sending: false });
      return;
    }
    const left = rooms.length - added;
    const why = left > 0 ? ` ${left} didn’t add up as a home, so I left it out.` : "";
    const say = saysAdded ? `Added ${plural(added, "home")}.${why}` : "";
    setState({ step: "waiting", say });
  }

  return (
    <div className="pb-3">
      <label className="block text-xs font-medium">
        Add a screenshot of a listing
        <input
          type="file"
          accept="image/*"
          onChange={(e) => void choose(e)}
          disabled={state.step === "reading"}
          className="mt-2 block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-full file:border file:border-solid file:border-line-strong file:bg-paper file:px-4 file:text-[12.5px] file:font-medium file:text-ink"
        />
      </label>
      <p className="mt-1 text-xs text-ink-muted">
        It is sent to a model to be read, and Matchi doesn’t keep it. Crop out anything private
        first.
      </p>
      <p role="status" className="mt-2 text-sm empty:hidden">
        {saying(state)}
      </p>
      {state.step === "confirm" && (
        <form key={state.key} onSubmit={(e) => void add(e)} className="mt-2">
          {state.homes.map((home, i) => (
            <Figures key={i} home={home} at={i} count={state.homes.length} />
          ))}
          <button type="submit" className={btnPrimary} disabled={state.sending}>
            These are right, add {state.homes.length === 1 ? "it" : "them"}
          </button>
        </form>
      )}
    </div>
  );
}
