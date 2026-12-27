import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { test as base, type Page } from "@playwright/test";

const BUILD = path.resolve(import.meta.dirname, "../../extension/build.mjs");

// An invented site standing in for one that doesn't let Matchi read it. No request leaves the browser.
export const CLOSED_SITE = "https://closed.example";
export const CLOSED_SEARCH = `${CLOSED_SITE}/search`;

const listing = (id: string, name: string, rent: string, size: number, walk: number) => `
  <li class="room">
    <h2><a href="/room/${id}">${name}</a></h2>
    <p>賃料 ${rent}円 管理費 5,000円</p>
    <p>敷金 なし 礼金 なし</p>
    <p>1K ${size}m² 2階</p>
    <p>見本線 中野駅 徒歩${walk}分</p>
  </li>`;

export const CLOSED_PAGE = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>Stand-in for a closed site</title></head>
<body><h1>見本の賃貸一覧</h1><ul>
${listing("1", "見本ハイツ 101", "62,000", 18.5, 6)}
${listing("2", "見本ハイツ 205", "71,000", 21, 9)}
${listing("3", "見本コーポ 302", "66,000", 19.2, 4)}
</ul></body></html>`;

// The journey in a browser that has Matchi's extension, built from this checkout.
export const test = base.extend<object, { extension: string }>({
  extension: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures it needs from here
    async ({}, use, { project }) => {
      const folder = await mkdtemp(path.join(tmpdir(), "matchi-extension-"));
      await promisify(execFile)(process.execPath, [BUILD], {
        env: {
          ...process.env,
          MATCHI_EXTENSION_OUT: folder,
          MATCHI_STAND_IN: `${CLOSED_SITE}/*`,
        },
      });
      const file = path.join(folder, "manifest.json");
      const manifest = JSON.parse(await readFile(file, "utf8")) as {
        content_scripts: { matches: string[] }[];
      };
      // It only listens to Matchi's own page, which is on another port here.
      manifest.content_scripts[0]!.matches = [`${project.use.baseURL}/*`];
      await writeFile(file, JSON.stringify(manifest));
      await use(folder);
      await rm(folder, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  context: async ({ playwright, extension, viewport, reducedMotion, baseURL }, use) => {
    const context = await playwright.chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      viewport,
      reducedMotion,
      baseURL,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await use(context);
    await context.close();
  },
});

interface DomNode {
  nodeName: string;
  nodeValue: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
}

const wordsOf = ({ nodeName, nodeValue, children = [], shadowRoots = [] }: DomNode): string[] =>
  nodeName === "STYLE" ? [] : [nodeValue, ...[...shadowRoots, ...children].flatMap(wordsOf)];

// The page's words in order, with the extension's labels. Their shadow roots are closed to locators.
export async function textWithLabels(page: Page): Promise<string> {
  const devtools = await page.context().newCDPSession(page);
  const { root } = await devtools.send("DOM.getDocument", { depth: -1, pierce: true });
  await devtools.detach();
  return wordsOf(root as DomNode)
    .join(" ")
    .replace(/\s+/g, " ");
}
