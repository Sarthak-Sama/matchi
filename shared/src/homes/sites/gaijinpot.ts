import type { Site } from "../../contracts/hunt.js";

// The site's rental start page. A filtered address needs an example saved from a real browser.
const START = "https://apartments.gaijinpot.com/en";

export const gaijinpot: Site = {
  id: "gaijinpot",
  name: "GaijinPot",
  hosts: ["gaijinpot.com", "realestate.co.jp"],
  codes: {},
  addresses: () => [{ url: START, covers: "Rentals in Tokyo. Your filters are not set yet." }],
};
