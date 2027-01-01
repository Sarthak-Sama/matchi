import type { PageTree, ReadResult, Site } from "../../contracts/hunt.js";
import { select } from "./find-in-page.js";

// The invented operator in worker/sample-site. It is left out of SITES, which the extension, the
// doors and the hunt show to people.
export const SAMPLE_SITE_URL = "http://127.0.0.1:4611/";

// The general reader reads the rooms. Pictures above a table belong to the house, so its first room
// carries them.
function withPhotos(page: PageTree, read: ReadResult): ReadResult {
  const photos = select(page, "div.photos")
    .flatMap((box) => select(box, "img"))
    .flatMap(({ src, alt }) => (src ? [{ url: src, label: alt ?? "" }] : []));
  const [first, ...rest] = read.rooms;
  return first && photos.length > 0 ? { ...read, rooms: [{ ...first, photos }, ...rest] } : read;
}

export const sampleSite: Site = {
  id: "sample-site",
  name: "Sample site",
  hosts: ["127.0.0.1"],
  codes: {},
  addresses: () => [],
  fullList: () => [`${SAMPLE_SITE_URL}sitemap.xml`],
  datesItsList: true,
  kindOf: (url) => {
    const kind = /^\/(house|apartment)\/[^/]+$/.exec(new URL(url).pathname)?.[1];
    if (!kind) return null;
    return kind === "house" ? "share_house" : "apartment";
  },
  fix: withPhotos,
};
