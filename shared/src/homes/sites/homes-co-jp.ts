import type { Site } from "../../contracts/hunt.js";

// The site's rental start page. A filtered address needs an example saved from a real browser.
const START = "https://www.homes.co.jp/chintai/tokyo/";

export const homesCoJp: Site = {
  id: "homes-co-jp",
  name: "LIFULL HOME'S",
  hosts: ["homes.co.jp"],
  codes: {},
  addresses: () => [{ url: START, covers: "Rentals in Tokyo. Your filters are not set yet." }],
};
