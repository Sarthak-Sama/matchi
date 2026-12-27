# Matchi's browser extension

SUUMO, LIFULL HOME'S, GaijinPot and UR don't let Matchi read them, so you open them yourself. This
reads the page you have open, inside your browser, and puts Matchi's rank beside each home in your
first twenty. After you click its icon it also judges the photos you can see.

## Load it in Chrome

Works in Chrome, Edge, Brave and Arc.

1. In the project folder, run `pnpm install`, `pnpm --filter @tokyo/shared build` and then
   `pnpm build:extension`.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked**, choose `extension/dist`, then pin the Matchi icon from the puzzle-piece
   menu.
4. Open Matchi at `http://localhost:3000/agent`, or reload it if it was already open.
5. Click a closed site's link in Matchi, then click the Matchi icon once and choose **Allow**. After
   that, pages of that site opened from Matchi are read by themselves, including the next pages you
   turn to in the same tab.

After pulling new code, run `pnpm build:extension`, press the reload arrow on `chrome://extensions`
and reload your Matchi tab.

## When it reads a page

- A tab you opened by clicking a link in Matchi, once you have allowed that site.
- Any page, once, when you click the icon.
- Pages of one site while you browse, if you switch that on: right-click the icon and tick
  **Read … pages while I browse**. Every switch is off at first.

## Photos

A click on the icon lets Chrome picture that tab until it leaves the site. So after one click, the
photos you can see are judged as each page of homes is read in that tab, and again whenever you
click. Matchi takes one picture of the visible part of the tab, cuts out the photos that sit in a
home's own block (on a home's own page, its photos), and sends only those cuttings, at most 224
pixels wide, to your own Matchi. It turns them into numbers and drops them: neither the picture nor
a cutting is saved, here or there. Photos need the Matchi worker running (`pnpm worker:dev`); without
it the page is still read.

## What it can and can't see

- It asks for one site at a time, never for all sites.
- It opens nothing, clicks nothing and fetches nothing, not even a photo from the site. You turn the
  pages.
- The page is read inside your browser. Matchi gets the homes' facts and links, the page's address,
  how many rows were unclear and, after a click, the cuttings of photos above. The page itself stays
  where it is, and a page that isn't a listing sends nothing.
- It holds no key or login and talks only to your open Matchi tab. It remembers your switches, and,
  until you close the browser, which tabs Matchi's links opened and which tabs you clicked in.
- The site can tell that a label was added beside its homes, and could work out the number on it. It
  is only ever given the ranks of homes on that page.

## Remove it

Open `chrome://extensions`, find Matchi and click **Remove**. That also takes back every site
permission. Reload Matchi and the paste box is back.
