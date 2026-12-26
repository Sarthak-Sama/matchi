import type { Site } from "../../contracts/hunt.js";

// The site's rental start page. A filtered address needs an example saved from a real browser.
const START = "https://suumo.jp/chintai/tokyo/";

export const suumo: Site = {
  id: "suumo",
  name: "SUUMO",
  hosts: ["suumo.jp"],
  codes: {},
  addresses: () => [{ url: START, covers: "Rentals in Tokyo. Your filters are not set yet." }],
};
