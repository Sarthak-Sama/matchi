import type { Site } from "../../contracts/hunt.js";

// The site's rental start page. A filtered address needs an example saved from a real browser.
const START = "https://www.ur-net.go.jp/chintai/kanto/tokyo/";

export const ur: Site = {
  id: "ur",
  name: "UR",
  hosts: ["ur-net.go.jp"],
  codes: {},
  addresses: () => [{ url: START, covers: "Rentals in Tokyo. Your filters are not set yet." }],
};
