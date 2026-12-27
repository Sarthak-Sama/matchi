import type { Db } from "./open-page.js";

// jmt17 is Google's staging service, which Chromium builds other than Chrome itself may be given.
const PUSH_HOSTS = ["fcm.googleapis.com", "jmt17.google.com", "updates.push.services.mozilla.com"];
const PUSH_DOMAINS = [".push.apple.com", ".notify.windows.com"];

// The address comes from a browser, and the worker posts to it. Anything but a known push service
// could point the worker at a private machine.
export function isPushEndpoint(address: string): boolean {
  if (address.length > 1000 || !URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password } = new URL(address);
  if (protocol !== "https:" || port !== "" || username !== "" || password !== "") return false;
  return PUSH_HOSTS.includes(hostname) || PUSH_DOMAINS.some((domain) => hostname.endsWith(domain));
}

// Names an advert on a live source by its place on the site, because its row is deleted within a
// day and comes back with another id.
export async function liveAdverts(
  db: Db,
  roomIds: readonly string[],
): Promise<{ roomId: string; advert: string }[]> {
  const { rows } = await db.query(
    `SELECT r.room_id::text AS "roomId",
       concat_ws(' ', h.source_id, h.source_key, r.source_key) AS advert
     FROM public.rooms r JOIN public.houses h USING (house_id)
     JOIN public.listing_sources s USING (source_id)
     WHERE r.room_id = ANY($1::bigint[]) AND s.door = 'live'`,
    [roomIds],
  );
  return rows as { roomId: string; advert: string }[];
}
