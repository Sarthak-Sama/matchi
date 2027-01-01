import { expect, test, type Page, type Route } from "@playwright/test";
import type {
  AgentStateView,
  AgentStreamEvent,
  AreaProfile,
  FeatureKey,
  ShortlistItem,
} from "../app/agent/lib/types";

const API = "http://api.e2e.invalid";
const SESSION_ID = "00000000-0000-4000-8000-000000000001";

const FEATURES: Record<FeatureKey, number> = {
  supermarkets: 0,
  dining: 0,
  konbini: 0,
  cuisine_variety: 0,
  late_night: 0,
  health: 0,
  green_space: 600,
  residential_calm: 900,
  road_rail_exposure: 0,
  bars: 0,
  dining_reach: 0,
  connectedness: 0,
  safety: 0,
  station_walk: 0,
};

interface AreaFixture {
  id: string;
  nameEn: string;
  nameJa: string;
  ward: string;
  rentYen: number;
  minutes: number;
  pBest: number;
}

function area({ id, nameEn, nameJa, ward, rentYen, minutes, pBest }: AreaFixture): ShortlistItem {
  const breakdown = {
    rent: -rentYen,
    timeCost: -minutes * 400,
    features: FEATURES,
    budgetPenalty: 0,
    capPenalty: 0,
    total: 0,
  };
  return {
    localityId: id,
    nameEn,
    nameJa,
    wardNameEn: ward,
    lat: 35.7,
    lon: 139.7,
    nearestStation: { nameJa: `${nameJa}駅`, nameEn: `${nameEn} Station` },
    safety: { quakeRank: 2, floodShare: 0.05, crimeBand: "low" },
    rentYen,
    rentRange: [rentYen * 0.9, rentYen * 1.1],
    commuteMinutes: minutes,
    commuteRange: [minutes - 3, minutes + 4],
    commuteMinutesByAnchor: { work: minutes },
    monthlyTravelHours: 14,
    pBest,
    regretYen: 900,
    role: null,
    breakdown,
    vsMedian: { ...breakdown, rent: 0, timeCost: 0, features: { ...FEATURES } },
    confidence: {
      rent: "near_price_point",
      landValueNearestM: 250,
      access: "high",
      commuteBandMinutes: 5,
      lateReturnNotCovered: false,
      imputed: [],
    },
  };
}

const SHORTLIST = [
  area({
    id: "loc-nakano",
    nameEn: "Nakano",
    nameJa: "中野",
    ward: "Nakano",
    rentYen: 92_000,
    minutes: 24,
    pBest: 0.34,
  }),
  area({
    id: "loc-koenji",
    nameEn: "Koenji",
    nameJa: "高円寺",
    ward: "Suginami",
    rentYen: 86_000,
    minutes: 30,
    pBest: 0.28,
  }),
  area({
    id: "loc-ogikubo",
    nameEn: "Ogikubo",
    nameJa: "荻窪",
    ward: "Suginami",
    rentYen: 81_000,
    minutes: 36,
    pBest: 0.2,
  }),
];

const EMPTY_VIEW: AgentStateView = {
  mode: "areas",
  homes: null,
  profile: { anchors: [], enoughMultipliers: {} },
  evidence: [],
  belief: { params: [], ess: 4000, lowConfidence: false, scale: 100_000 },
  recommendation: null,
  riskYen: null,
  excluded: null,
};

const RESULT_VIEW: AgentStateView = {
  mode: "areas",
  homes: null,
  profile: {
    anchors: [
      { id: "work", label: "Shinjuku", stationId: "st-shinjuku", tripsPerWeek: 5, period: "peak" },
    ],
    budget: { value: 100_000, firm: true },
    enoughMultipliers: {},
  },
  evidence: [],
  belief: { params: [], ess: 3500, lowConfidence: false, scale: 100_000 },
  recommendation: {
    shortlist: SHORTLIST,
    feasibleCount: 41,
    riskYen: 500,
    shouldStop: true,
    stopReason: "risk_below_threshold",
    nextQuestion: null,
    excluded: {
      uninhabited: 0,
      nullRent: 0,
      nullLifestyle: 0,
      missingAccess: 0,
      disconnected: 0,
      overBudgetFirm: 12,
      overCommuteCapFirm: 0,
    },
    alternative: null,
    pareto: { cheapest: null, closest: null, balanced: null },
    ess: 3500,
    informationShare: 0.4,
    priorDriven: false,
  },
  riskYen: 500,
  excluded: null,
};

const AREA_PROFILE: AreaProfile = {
  localityId: "loc-nakano",
  dailyLife: { daycare: 3 },
  residents: {},
  terrain: {},
  buildings: {},
  catchment: { radiusM: 1040, walkMinutes: 13 },
};

const REPLY = "Nakano is the best fit so far: about ¥92k a month and 24 minutes to Shinjuku.";
const EVENTS: AgentStreamEvent[] = [
  { type: "text", delta: REPLY },
  { type: "state", state: RESULT_VIEW },
  { type: "grounding", pass: true, failures: [] },
  { type: "done" },
];
const sse = (events: AgentStreamEvent[]) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
};

async function handle(route: Route) {
  const request = route.request();
  const { pathname } = new URL(request.url());
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  if (request.method() === "GET" && pathname === `/v1/agent/session/${SESSION_ID}`)
    return route.fulfill({ json: { turns: [], view: EMPTY_VIEW }, headers: CORS });
  if (request.method() === "GET" && pathname === `/v1/agent/session/${SESSION_ID}/outcome`)
    return route.fulfill({ json: { stored: false, tookOneOf: null }, headers: CORS });
  if (request.method() === "POST" && pathname === "/v1/agent/session")
    return route.fulfill({ json: { sessionId: SESSION_ID, view: EMPTY_VIEW }, headers: CORS });
  if (request.method() === "POST" && pathname === "/v1/agent/turn")
    return route.fulfill({
      status: 200,
      headers: { ...CORS, "content-type": "text/event-stream", "cache-control": "no-cache" },
      body: sse(EVENTS),
    });
  if (request.method() === "GET" && pathname === "/v1/data-status")
    return route.fulfill({
      json: {
        sources: [],
        release: { id: "e2e", createdAt: "2026-01-01T00:00:00.000Z" },
        stale: false,
        featureSources: [],
      },
      headers: CORS,
    });
  if (request.method() === "POST" && pathname === "/v1/agent/events")
    return route.fulfill({ status: 204, headers: CORS });
  if (request.method() === "GET" && /^\/v1\/agent\/areas\/[^/]+\/profile$/.test(pathname))
    return route.fulfill({ json: AREA_PROFILE, headers: CORS });
  return route.fulfill({
    status: 404,
    json: {
      error: { code: "NOT_STUBBED", message: `No stub for ${request.method()} ${pathname}` },
    },
    headers: CORS,
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()} (${msg.location().url})`);
  });
  return errors;
}

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(API)) return handle(route);
    if (baseURL && url.startsWith(baseURL) && !url.includes("/_vercel/")) return route.continue();
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
});

test("the page loads with the starter chips and no errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/agent");
  await expect(page.getByRole("heading", { name: "Where does your week happen?" })).toBeVisible();
  for (const starter of ["I work near…", "My budget is about ¥…", "I want a park nearby and…"])
    await expect(page.getByRole("button", { name: starter })).toBeVisible();
  await expect(page.getByRole("button", { name: /I get home late/ })).toBeVisible();
  await expect(page.getByLabel("Connecting to Matchi Agent")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("sending a message shows the reply and shortlist cards, and a card opens its sheet", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto("/agent");
  await page.getByRole("button", { name: "I work near…" }).click();
  const box = page.getByRole("textbox");
  await box.fill("I work near Shinjuku and my budget is about ¥100,000");
  await box.press("Enter");

  await expect(page.getByTestId("chat-log").getByText("I work near Shinjuku")).toBeVisible();
  await expect(
    page.getByTestId("chat-log").getByText(/Nakano is the best fit so far/),
  ).toBeVisible();

  const cards = page.getByTestId("shortlist-card");
  await expect(cards.first()).toBeVisible();
  await expect(cards.first()).toContainText("Nakano");
  await expect(cards.first()).toContainText("about ¥83–101k");
  await expect(cards.first()).toContainText("chance it’s your best fit");

  await cards.first().getByRole("button", { name: "Details for Nakano" }).click();
  const sheet = page.getByRole("dialog", { name: "Nakano" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("about ¥83–101k");
  await expect(sheet.getByRole("link", { name: /Open Street View near Nakano/ })).toHaveAttribute(
    "href",
    "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=35.7%2C139.7",
  );
  await expect(sheet).toContainText("Daycare 3");
  await sheet.getByRole("button", { name: "Save on this device" }).click();
  await expect(sheet.getByText("Saved places on this device (1)")).toBeVisible();
  await sheet.getByRole("button", { name: "Remove Nakano from saved places" }).click();
  await sheet.getByRole("button", { name: "Close Nakano" }).click();
  await expect(sheet).toBeHidden();

  expect(errors).toEqual([]);
});

test("night artwork follows the primary action into Matchi Agent", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator('script[src*="operator.js"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Show nighttime" }).click();
  await expect(page.locator("[data-night-print]")).toHaveCSS("opacity", "1");
  await page.getByRole("link", { name: "Start with Matchi Agent" }).first().click();
  await expect(page).toHaveURL(/\/agent(\?|$)/);
  const shortlist = page.getByRole("region", { name: "Your shortlist" });
  await expect(shortlist.locator('img[src="/rooftops-night.webp"]')).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Show daytime" }).click();
  await expect(shortlist.locator('img[src="/rooftops-night.webp"]')).toHaveCSS("opacity", "0");
  await page.getByLabel("Conversation options").click();
  await expect(page.getByRole("button", { name: "Copy shortlist" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Copy shortlist" })).toBeHidden();
  expect(errors).toEqual([]);
});

test("the poster example and quick search work at phone width", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator("#method .itinerary").getByRole("button", { name: "Set the limits" }).click();
  await page
    .locator("#method .itinerary")
    .getByRole("button", { name: "See the best match" })
    .click();
  await expect(page.locator(".trip-text")).toContainText("Gohongi");
  await page.getByText("Explore the Quick search map and scores").click();
  await page.getByRole("button", { name: /Shortlist$/ }).click();
  await expect(page.getByRole("img", { name: /top 20 matches/ })).toBeVisible();
  await page.getByRole("link", { name: "Quick search" }).first().click();
  await expect(page.getByRole("search", { name: "Neighborhood search" })).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  expect(errors).toEqual([]);
});

test("sky colors persist across reload, data views, search and Agent", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const body = page.locator("body");
  const day = "rgb(255, 235, 197)";
  const night = "rgb(3, 30, 53)";
  await expect(body).toHaveCSS("background-color", day);
  await page.getByRole("button", { name: "Show nighttime" }).click();
  await expect(body).toHaveCSS("background-color", night);
  await expect(page.locator("#data")).toHaveCSS("background-color", "rgb(12, 43, 68)");
  await page.reload();
  await expect(body).toHaveCSS("background-color", night);
  await page.getByText("Explore the data behind all eight priorities").click();
  await page.getByRole("button", { name: "Estimates & limits" }).click();
  await expect(page.getByText("Rent estimates", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Around stations" }).click();
  await expect(page.getByText("4,086")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Your week" })).toBeVisible();
  await page.getByRole("link", { name: "Quick search" }).first().click();
  await expect(page.getByRole("search", { name: "Neighborhood search" })).toBeVisible();
  await expect(body).toHaveCSS("background-color", night);
  await page.getByRole("button", { name: "Show daytime" }).click();
  await expect(body).toHaveCSS("background-color", day);
  await page.goto("/agent");
  await expect(body).toHaveCSS("background-color", day);
  await page.getByRole("button", { name: "Show nighttime" }).click();
  await expect(body).toHaveCSS("background-color", night);
  await page.getByRole("link", { name: "Matchi home" }).click();
  await expect(page.getByRole("textbox", { name: "Your week" })).toBeVisible();
  await expect(body).toHaveCSS("background-color", night);
  expect(errors).toEqual([]);
});

test("personal choices reach the Agent without the example visitor's routine", async ({ page }) => {
  await page.goto("/");
  await page.locator(".stop-list button").first().click();
  await page.getByText("Take the savings").click();
  await page.getByText("Take the savings").click();
  await page.getByRole("textbox", { name: "Your week" }).fill("I work near Tokyo Station.");
  await page.getByText("Continue with my draft").click();
  await expect(page.locator("textarea")).toHaveValue(
    "I work near Tokyo Station. I’d like a grocery store nearby.",
  );
});

test("the conductor keeps the reply visible and saves a floor plan without losing another stop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const anchors = [
    ...RESULT_VIEW.profile.anchors,
    {
      id: "school",
      label: "Ueno",
      stationId: "st-ueno",
      tripsPerWeek: 2,
      period: "offpeak" as const,
    },
  ];
  const profile = { ...RESULT_VIEW.profile, anchors };
  const state: AgentStateView = {
    ...RESULT_VIEW,
    profile,
    recommendation: {
      ...RESULT_VIEW.recommendation!,
      shouldStop: false,
      nextQuestion: { kind: "profile_fact", missing: "layout" },
    },
  };
  await page.route("**/v1/agent/turn", (route) =>
    route.request().method() === "OPTIONS"
      ? handle(route)
      : route.fulfill({
          headers: { ...CORS, "content-type": "text/event-stream" },
          body: sse([{ type: "text", delta: REPLY }, { type: "state", state }, { type: "done" }]),
        }),
  );
  await page.route("**/session/*/profile", (route) =>
    route.request().method() === "OPTIONS"
      ? handle(route)
      : route.fulfill({
          headers: CORS,
          json: {
            result: { feasibleCount: 41, missing: [], refusedAnchors: [] },
            view: { ...RESULT_VIEW, profile: { ...profile, layout: "1LDK" } },
          },
        }),
  );
  await page.goto("/agent");
  const input = page.getByRole("textbox", { name: "Message to Matchi Agent" });
  await input.fill("I study in Ueno and work near Shinjuku.");
  await input.press("Enter");
  await expect(page.getByTestId("chat-log").getByText(/Nakano is the best fit/)).toBeInViewport();
  const saved = page.waitForRequest(
    (req) => req.method() === "PUT" && req.url().endsWith("/profile"),
  );
  await page.getByRole("button", { name: /1LDK/ }).click();
  expect((await saved).postDataJSON()).toMatchObject({ anchors, layout: "1LDK" });
  await expect(page.getByText(/Your layout: 1LDK/)).toBeVisible();
  await page.getByRole("button", { name: /Last train/ }).click();
  await expect(input).toHaveValue(/back to Nakano at night/);
  await page.getByRole("button", { name: "Edit your search ticket" }).click();
  await expect(page.getByRole("dialog", { name: "Your details" })).toBeVisible();
});

test("search controls expose preference ranges and support keyboard navigation", async ({
  page,
}) => {
  const range = { median: -0.02, p10: -0.04, p90: -0.01 };
  const view = {
    ...EMPTY_VIEW,
    belief: {
      ...EMPTY_VIEW.belief,
      params: [{ param: "station_walk", ...range, shareOfBudget: range }],
    },
  };
  await page.route("**/v1/agent/session", (route) =>
    route.request().method() === "OPTIONS"
      ? handle(route)
      : route.fulfill({ headers: CORS, json: { sessionId: SESSION_ID, view } }),
  );
  await page.goto("/agent");
  await page.getByRole("button", { name: "Search controls" }).click();
  await page.getByRole("button", { name: "A lot" }).click();
  await expect(page.getByRole("button", { name: "A lot" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: "Fine-tune" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Priorities" })).toBeFocused();
  await page.getByTestId("belief-bars").getByText("Walk to station").click();
  await expect(page.getByText(/middle 80%/)).toContainText("-4.0% to -1.0%");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Search controls" })).toBeFocused();
});

test("one floating sky switch follows the page and clears chat controls", async ({ page }) => {
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/", "/find", "/agent"]) {
      await page.goto(path);
      const toggle = page.getByRole("button", { name: /^Show (daytime|nighttime)$/ });
      await expect(toggle).toHaveCount(1);
      await expect(toggle).toHaveCSS("position", "fixed");
      const rect = await toggle.boundingBox();
      expect(rect!.x + rect!.width).toBeGreaterThan(width - 30);
      expect(rect!.y + rect!.height).toBeGreaterThan(810);
      if (path === "/agent") {
        const send = page.getByRole("button", { name: "Send message" });
        await expect(send).toBeVisible();
        const box = await send.boundingBox();
        expect(box!.x + box!.width).toBeLessThan(rect!.x);
      } else {
        await page.evaluate(() =>
          window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
        );
        await expect(toggle).toBeInViewport();
        expect(await toggle.boundingBox()).toEqual(rect);
      }
      await toggle.hover();
      const reduced = await page.evaluate(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      );
      await expect(toggle.locator("svg")).toHaveCSS(
        "transform",
        reduced ? "none" : "matrix(1.08, 0, 0, 1.08, 0, 0)",
      );
    }
  }
});

test("build a personal brief from the illustrated street and railway", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Next view" }).click();
  await page.locator(".street-sign").click();
  await page.locator(".stop-list button").nth(1).click();
  await page.getByRole("slider").press("ArrowRight");
  await page.getByRole("button", { name: "Take the savings" }).click();
  await page.getByRole("textbox", { name: "Your week" }).fill("I work near Ueno.");
  await page.getByRole("button", { name: "Continue with my draft" }).click();
  await expect(page.locator("#agent-message")).toHaveValue(
    "I work near Ueno. I’d like a grocery store and a park nearby. I’d travel 20 extra minutes each way to save ¥20,000 a month.",
  );
});

test("neighborhood suggestions preserve the draft and wait for send", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/agent");
  const input = page.getByRole("textbox", { name: "Message to Matchi Agent" });
  await input.fill("I study in Ueno.");
  const trigger = page.getByLabel("Add a neighborhood preference");
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await page.getByRole("button", { name: "Parks", exact: true }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("I study in Ueno.\nI’d love to live near a park.");
  await page.getByRole("button", { name: "I work near…" }).click();
  await expect(input).toHaveValue(/near a park\.\nI work near $/);
});
