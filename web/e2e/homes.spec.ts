import { expect, type BrowserContext, type Page, type Route } from "@playwright/test";
import {
  FEE_KEYS,
  HOME_EXCLUSIONS,
  HOME_TERMS,
  UNKNOWN_FEES,
  type AgentStateView,
  type AgentStreamEvent,
  type Fees,
  type HomeCard,
  type HomeDetail,
  type HomeRanked,
  type HomeQuestion,
  type HomesView,
  type HomeVector,
  type LoggedEvidence,
  type SavedHomesView,
  type StylePicture,
  type WatchesView,
} from "@tokyo/shared";

import { CLOSED_PAGE, CLOSED_SEARCH, CLOSED_SITE, test } from "./with-extension";

const API = "http://api.e2e.invalid";
const PHOTOS = "https://photos.e2e.invalid";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";
const HOMES_PATH = `/v1/agent/session/${SESSION_ID}/homes`;
const PAGE = 20;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const zeroes = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

// Invented homes around real stations, marked as samples. The replies are scripted: no model is asked.
const PLACES = [
  { area: "Nakano", station: "Numabukuro", lat: 35.7189, lon: 139.6643 },
  { area: "Suginami", station: "Koenji", lat: 35.7053, lon: 139.6496 },
  { area: "Setagaya", station: "Sangenjaya", lat: 35.6436, lon: 139.6702 },
  { area: "Toshima", station: "Otsuka", lat: 35.7315, lon: 139.7283 },
  { area: "Meguro", station: "Gakugei-daigaku", lat: 35.6286, lon: 139.6854 },
  { area: "Kita", station: "Oji", lat: 35.7527, lon: 139.738 },
  { area: "Sumida", station: "Kinshicho", lat: 35.6967, lon: 139.8143 },
  { area: "Shinjuku", station: "Waseda", lat: 35.7057, lon: 139.7212 },
];
const NAMES = [
  ["Komorebi House", "こもれび荘"],
  ["Lantern Court", "ランタンコート"],
  ["Sparrow Terrace", "すずめテラス"],
  ["Riverside Loom", "川辺のいえ"],
  ["Persimmon Yard", "柿の木ハウス"],
];

function homeCard(i: number): HomeCard {
  const place = PLACES[i % PLACES.length]!;
  const [name, nameJa] = NAMES[i % NAMES.length]!;
  const suffix = i < NAMES.length ? "" : ` ${i + 1}`;
  return {
    houseId: `h${i + 1}`,
    roomId: `r${i + 1}`,
    sample: true,
    name: `${name}${suffix}`,
    nameJa: `${nameJa}${suffix}`,
    homeType: "share_house",
    roomType: "private",
    layout: null,
    sizeSqm: 9 + (i % 5),
    floor: 2,
    yearBuilt: 1998 + (i % 20),
    areaName: place.area,
    stationName: place.station,
    walkMinutes: 4 + (i % 9),
    lat: place.lat,
    lon: place.lon,
    precision: "station",
    sourceName: "Example Rooms",
    sourceUrl: `https://rooms.example.com/${i + 1}`,
    operator: "Example Rooms",
    photo: { url: `${PHOTOS}/${i + 1}.svg`, credit: "Example Rooms" },
    photoDisplay: "preview",
    confirmed: { by: "Example Rooms", kind: "owner", how: "owner_page", at: minutesAgo(20 + i) },
    status: "open",
    checking: false,
    isCrawled: true,
    looks: [{ word: "modern", photoIds: [`p${i + 1}`] }],
    hasInsidePhoto: true,
    facts: { aircon: true, women_only: false, foreigners_ok: true },
  };
}

function homeRanked(i: number): HomeRanked {
  const rent = 58_000 + i * 700;
  return {
    houseId: `h${i + 1}`,
    roomId: `r${i + 1}`,
    roomIds: [`r${i + 1}`],
    rank: i + 1,
    pNear: 0.72 - i * 0.02,
    nearYen: 2_400,
    regretYen: 1_300,
    gate: null,
    wishes: [
      { fact: "aircon", met: true },
      { fact: "balcony", met: i % 2 === 0 ? null : false },
    ],
    similar: i === 4 ? 3 : 0,
    minutesByAnchor: { work: 22 + i, school: i === 5 ? null : 31 },
    opensOn: null,
    stay: {
      months: 8,
      monthsAssumed: false,
      sharedBy: 1,
      monthlyYen: rent + 10_000,
      cashKnownYen: 54_000,
      sunkKnownYen: 54_400,
      perMonthOverStayYen: rent + 16_800,
      unknown: ["key_money", "cleaning"],
      lines: [
        { item: "rent", yen: rent, when: "monthly", comesBack: false, estimated: false },
        { item: "common", yen: 10_000, when: "monthly", comesBack: false, estimated: false },
        { item: "contract", yen: 44_400, when: "move_in", comesBack: false, estimated: false },
        { item: "furniture", yen: 10_000, when: "move_in", comesBack: false, estimated: true },
        { item: "deposit", yen: 20_000, when: "move_in", comesBack: true, estimated: false },
      ],
    },
    breakdown: { ...zeroes(HOME_TERMS), total: 9_000 - i * 200 },
    alsoAt: [],
    strongest: { term: i % 2 === 0 ? "commute" : "taste", yen: 6_200, against: null },
    compromise: { term: "room_size", yen: -2_900, against: i === 0 ? "h2" : null },
    unknown: ["key_money", "cleaning"],
    asks: ["balcony"],
  };
}

const VECTOR: HomeVector = {
  v: 1,
  house: "h1",
  room: "r1",
  savedYen: 0,
  overBudgetYen: 0,
  onceYen: 0,
  oddYen: 0,
  hours: 10,
  overCapHours: 0,
  sat: Array.from({ length: 20 }, () => 0),
};

const MODERN: LoggedEvidence = {
  id: "word-modern",
  type: "style_word",
  word: "modern",
  sign: 1,
  space: "test",
  strength: "normal",
};

const ROOMS: StylePicture[] = Array.from({ length: 12 }, (_, i) => ({
  id: `ref:room-${i + 1}`,
  url: `${PHOTOS}/room-${i + 1}.svg`,
  about: `Example room ${i + 1}`,
  credit: "Example Photographer",
  licence: { name: "CC BY 2.0", url: "https://creativecommons.org/licenses/by/2.0/" },
  sourceUrl: `https://rooms.example.com/photo/${i + 1}`,
  isStandIn: false,
}));

const TOTAL = 47;
const FULL_HOUSE: HomeCard = {
  ...homeCard(TOTAL),
  houseId: "full-1",
  roomId: "full-1-room",
  name: "Heron Steps",
  nameJa: "さぎの段",
};
// The homes on the stand-in page, once the extension has handed them over.
const HANDED = [0, 1, 2].map((i): { card: HomeCard; url: string; rank: number } => {
  const url = `${CLOSED_SITE}/room/${i + 1}`;
  const card: HomeCard = {
    ...homeCard(TOTAL + 1 + i),
    houseId: `added-${i + 1}`,
    roomId: `added-${i + 1}-room`,
    name: `Nakano flat ${i + 1}`,
    nameJa: null,
    homeType: "apartment",
    roomType: "unit",
    sourceName: "Closed Site",
    sourceUrl: url,
    operator: null,
    photo: null,
    photoDisplay: "none",
    confirmed: { by: "Closed Site", kind: "member", how: "you_opened", at: minutesAgo(0) },
    isCrawled: false,
    looks: [],
    hasInsidePhoto: false,
  };
  // The last one is too far down for a label.
  return { card, url, rank: [4, 6, 31][i]! };
});
const CARDS = Object.fromEntries(
  [
    ...Array.from({ length: TOTAL }, (_, i) => homeCard(i)),
    FULL_HOUSE,
    ...HANDED.map(({ card }) => card),
  ].map((card) => [card.houseId, card]),
);

const LOOKS = { a: "home:h2", b: "home:h3" };
const WHICH_LOOK: HomeQuestion = {
  kind: "style_pair",
  a: { photoId: null, houseId: "h2" },
  b: { photoId: null, houseId: "h3" },
  evoiYen: 900,
};
const lookOf = (id: string, i: number): StylePicture => ({
  id,
  url: `${PHOTOS}/${i}.svg`,
  about: `Sample room ${i}`,
  credit: "Example Rooms",
  licence: null,
  sourceUrl: `https://rooms.example.com/${i}`,
  isStandIn: false,
});

interface World {
  order: number[];
  evidence: LoggedEvidence[];
  question: HomeQuestion | null;
  hasHanded: boolean;
  watched: string[];
}

function rankedRows({ order, hasHanded }: World): HomeRanked[] {
  const rows = order.map(homeRanked);
  if (hasHanded)
    for (const { card, rank } of HANDED) {
      const { houseId, roomId } = card;
      rows.splice(rank - 1, 0, { ...homeRanked(rank), houseId, roomId, roomIds: [roomId] });
    }
  return rows.map((row, i) => ({ ...row, rank: i + 1 }));
}

function homesView(world: World): HomesView {
  const rows = rankedRows(world);
  return {
    recommendation: {
      shortlist: rows.slice(0, 3),
      total: rows.length,
      waiting: [
        {
          houseId: FULL_HOUSE.houseId,
          reason: "full",
          usualYen: 64_000,
          rangeYen: [60_000, 69_000],
          pBeatsTop: 0.4,
          pOpens30Days: 0.25,
        },
      ],
      silent: {},
      openCount: rows.length,
      excluded: { ...zeroes(HOME_EXCLUSIONS), budget: 88, commute_cap: 61, closed: 18 },
      riskYen: 900,
      shouldStop: world.question === null,
      nextQuestion: world.question,
      taste: {
        stated: world.evidence.flatMap((e) =>
          e.type === "style_word" ? [{ word: e.word, sign: e.sign }] : [],
        ),
        leaning: [],
        photos: 0,
        learning: false,
      },
    },
    rows: rows.slice(0, PAGE),
    cards: CARDS,
    stylePair:
      world.question?.kind === "style_pair"
        ? { a: lookOf(LOOKS.a, 2), b: lookOf(LOOKS.b, 3) }
        : undefined,
    coverage: { homes: 214, sites: 6, looked: [] },
    pendingChecks: 0,
    cursor: "c1",
    sample: true,
  };
}

function viewOf(world: World): AgentStateView {
  return {
    mode: "homes",
    homes: homesView(world),
    profile: {
      anchors: [
        {
          id: "work",
          label: "Shibuya",
          point: { lat: 35.659, lon: 139.7016 },
          tripsPerWeek: 4,
          period: "peak",
        },
        {
          id: "school",
          label: "Ueno",
          point: { lat: 35.713, lon: 139.7767 },
          tripsPerWeek: 1,
          period: "peak",
        },
      ],
      budget: { value: 75_000, firm: true },
      enoughMultipliers: {},
      home: {
        types: ["share_house"],
        stayMonths: 8,
        wishes: [{ fact: "balcony", strength: "want" }],
      },
    },
    evidence: world.evidence,
    belief: { params: [], ess: 3500, lowConfidence: false, scale: 75_000 },
    recommendation: null,
    riskYen: null,
    excluded: null,
  };
}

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

const FEES: Fees = {
  ...UNKNOWN_FEES,
  common: { state: "known", yen: 10_000, from: "listing", at: "2026-12-20" },
  deposit: { state: "known", yen: 20_000, from: "listing", at: "2026-12-20" },
  agency: { state: "zero", from: "listing", at: "2026-12-20" },
  contract: { state: "known", yen: 44_400, from: "listing", at: "2026-12-20" },
};

function detailOf(world: World, houseId: string): HomeDetail {
  const ranked = rankedRows(world).find((home) => home.houseId === houseId)!;
  const card = CARDS[houseId]!;
  const photo = (id: string, roomType: string) => ({
    photoId: id,
    url: `${PHOTOS}/${id}.svg`,
    roomType,
    credit: card.sourceName,
  });
  return {
    card,
    ranked,
    fees: FEES,
    photos: [photo("p1", "lounge"), photo("p2", "private_room"), photo("p3", "private_room")],
    minutesByAnchor: ranked.minutesByAnchor,
    rooms: [
      { roomId: "r1", label: "Room 203", rentYen: 58_000, opensOn: null },
      { roomId: "r1b", label: "Room 301", rentYen: null, opensOn: "2027-01-25" },
    ],
    history: [{ at: "2026-12-20T03:00:00.000Z", status: "open", rentYen: 58_000 }],
    planUrl: null,
    terms: { availableFrom: null, minMonths: null, maxMonths: null, termMonths: null },
    inquiry: {
      ja: "次の物件についてお問い合わせいたします。",
      en: "I am writing about this home.",
      questions: ["Is it still available?"],
      leftOut: [],
    },
    checklist: ["No photo I’ve seen shows the kitchen. Look there first."],
  };
}

const watchesOf = ({ watched }: World): WatchesView => ({
  houses: watched.map((houseId) => ({
    houseId,
    watchId: `watch-${houseId}`,
    name: CARDS[houseId]!.name,
    url: CARDS[houseId]!.sourceUrl,
  })),
  top3: false,
  alertKey: null,
  lastLookedAt: null,
  news: [],
});

function savedOf(world: World): SavedHomesView {
  const chosen = world.evidence.flatMap((item) =>
    item.type === "choose_home" ? [{ id: item.id, houseId: item.chosen.house }] : [],
  );
  const homes = [...new Set([...world.watched, ...chosen.map(({ houseId }) => houseId)])];
  return {
    homes: homes.map((houseId) => {
      const isWatched = world.watched.includes(houseId);
      const state = isWatched ? { open: 0, rentYen: null } : { open: 1, rentYen: 58_000 };
      return {
        sessionId: SESSION_ID,
        conversation: null,
        houseId,
        watchId: isWatched ? `watch-${houseId}` : null,
        choiceIds: chosen.filter((one) => one.houseId === houseId).map(({ id }) => id),
        name: CARDS[houseId]!.name,
        url: CARDS[houseId]!.sourceUrl,
        card: CARDS[houseId]!,
        since: minutesAgo(1),
        was: state,
        now: state,
      };
    }),
    forgotten: 0,
  };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
};
const sse = (events: AgentStreamEvent[]) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

const FIRST_ORDER = Array.from({ length: TOTAL }, (_, i) => i);
const PLAIN_ORDER = [2, 0, 1, ...FIRST_ORDER.slice(3)];
const PICKED_ORDER = [1, 2, 0, ...FIRST_ORDER.slice(3)];

function answer(world: World, route: Route) {
  const request = route.request();
  const url = new URL(request.url());
  const call = `${request.method()} ${url.pathname}`;
  const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  if (call === "POST /v1/agent/session") return json({ sessionId: SESSION_ID, view: EMPTY_VIEW });
  if (call === `GET /v1/agent/session/${SESSION_ID}`)
    return json({ turns: [], view: viewOf(world) });
  if (call === `GET /v1/agent/session/${SESSION_ID}/outcome`)
    return json({ stored: false, tookOneOf: null });
  if (call === "POST /v1/agent/turn")
    return route.fulfill({
      headers: { ...CORS, "content-type": "text/event-stream" },
      body: sse([
        { type: "text", delta: "I found 47 homes that fit. Komorebi House is my first pick." },
        { type: "state", state: viewOf(world) },
        { type: "grounding", pass: true, failures: [] },
        { type: "done" },
      ]),
    });
  if (call === `GET ${HOMES_PATH}/doors`)
    return json({
      looked: [
        { site: "Example Rooms", rooms: 41, free: 9, at: new Date().toISOString(), unread: 3 },
        ...(world.hasHanded
          ? [{ site: "Closed Site", rooms: 3, free: 3, at: new Date().toISOString(), unread: null }]
          : []),
      ],
      open: [{ site: "Closed Site", url: CLOSED_SEARCH, covers: "Nakano, 2 rooms" }],
      agentMessage: { ja: "お部屋探しのご相談です。", en: "I would like help finding a home." },
    });
  if (call === `GET ${HOMES_PATH}/list`) {
    const from = Number(url.searchParams.get("from"));
    const rows = rankedRows(world);
    const next = from + PAGE < rows.length ? from + PAGE : null;
    return json({
      rows: rows.slice(from, from + PAGE),
      cards: CARDS,
      total: rows.length,
      silent: {},
      next,
    });
  }
  if (call === `POST ${HOMES_PATH}/evidence`) {
    const sent = request.postDataJSON() as {
      kind: string;
      houseId: string;
      chosen: string[];
      over: string[];
    };
    if (sent.kind === "word") {
      world.evidence = world.evidence.filter((item) => item.id !== MODERN.id);
      world.order = PLAIN_ORDER;
      return json({ view: viewOf(world) });
    }
    if (sent.kind === "style" && world.question?.kind === "style_pair") {
      world.question = null;
      return json({ view: viewOf(world) });
    }
    if (sent.kind === "style") {
      world.order = PICKED_ORDER;
      return json({ view: viewOf(world) });
    }
    world.evidence = [
      ...world.evidence,
      {
        id: `chose-${sent.houseId}`,
        type: "choose_home",
        strength: "normal",
        chosen: { ...VECTOR, house: sent.houseId },
        over: sent.over.map((house) => ({ ...VECTOR, house })),
      },
    ];
    return json({ view: viewOf(world) });
  }
  if (call === `GET ${HOMES_PATH}/style`) return json({ pictures: ROOMS });
  if (call === `POST ${HOMES_PATH}/rerank`) return json({ view: viewOf(world) });
  if (call === `POST ${HOMES_PATH}/look`) return json({ state: "off", sites: [], pending: 0 });
  if (call === `POST ${HOMES_PATH}/added`) {
    const { rooms } = request.postDataJSON() as { rooms: { url: string }[] };
    world.hasHanded = true;
    const added = HANDED.filter(({ url }) => rooms.some((room) => room.url === url));
    return json({
      view: viewOf(world),
      leftOut: [],
      ranks: added.map(({ url, rank, card }) => ({ url, rank, houseId: card.houseId })),
      homes: added.map(({ url, card }) => ({ url, id: card.houseId })),
    });
  }
  if (call === `POST /v1/agent/session/${SESSION_ID}/resolve-conflict`) {
    const { dropId } = request.postDataJSON() as { dropId: string };
    world.evidence = world.evidence.filter((item) => item.id !== dropId);
    world.question = null;
    return json({ view: viewOf(world) });
  }
  if (call === `GET ${HOMES_PATH}/watches`) return json(watchesOf(world));
  if (call === `PUT ${HOMES_PATH}/watches/${FULL_HOUSE.houseId}`) {
    world.watched = [FULL_HOUSE.houseId];
    return json(watchesOf(world));
  }
  if (call === `GET ${HOMES_PATH}/saved`) return json(savedOf(world));
  if (call === `GET ${HOMES_PATH}/updates`) return route.fulfill({ status: 204, headers: CORS });
  if (call.startsWith(`GET ${HOMES_PATH}/h`))
    return json(detailOf(world, url.pathname.split("/").at(-1)!));
  if (call === "GET /v1/data-status")
    return json({ sources: [], release: null, stale: false, featureSources: [] });
  if (call === "POST /v1/agent/events") return route.fulfill({ status: 204, headers: CORS });
  return route.fulfill({
    status: 404,
    headers: CORS,
    json: { error: { code: "NOT_STUBBED", message: `No stub for ${call}` } },
  });
}

const PHOTO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#e9e2d3"/><rect y="250" width="640" height="110" fill="#b98f63"/><rect x="70" y="50" width="190" height="150" fill="#cfe3ea" stroke="#fff" stroke-width="10"/><rect x="330" y="170" width="250" height="100" rx="12" fill="#4d6b62"/></svg>`;

async function mock(context: BrowserContext, baseURL: string | undefined, world: World) {
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(API)) return answer(world, route);
    if (url.startsWith(PHOTOS)) return route.fulfill({ contentType: "image/svg+xml", body: PHOTO });
    if (url === CLOSED_SEARCH)
      return route.fulfill({ contentType: "text/html", body: CLOSED_PAGE });
    if (baseURL && url.startsWith(baseURL) && !url.includes("/_vercel/")) return route.continue();
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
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

test("a home search, from the first answer to a home worth asking about", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const errors = watchErrors(page);
  const world: World = {
    order: FIRST_ORDER,
    evidence: [MODERN],
    question: WHICH_LOOK,
    hasHanded: false,
    watched: [],
  };
  await mock(context, baseURL, world);
  await page.goto("/agent");
  await expect(page.getByRole("button", { name: "Homes", exact: true })).toHaveCount(0);

  const box = page.getByRole("textbox", { name: "Message to Matchi Agent" });
  await box.fill("A modern room in a share house near Shibuya, under ¥75,000, for 8 months");
  await box.press("Enter");

  const pane = page.getByRole("region", { name: "Your shortlist" });
  const picks = pane.getByTestId("home-card");
  const rows = pane.getByTestId("home-row");
  await test.step("the search result appears", async () => {
    await expect(pane.getByRole("button", { name: "Homes", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(picks).toHaveCount(3);
    await expect(picks.first()).toContainText("Komorebi House");
    await expect(picks.first()).toContainText("¥68,000");
    await expect(picks.first()).toContainText("¥54,000to move in + 2 unknown");
    await expect(picks.first()).toContainText("Free on Example Rooms, checked 20 min ago");
    await expect(picks.first().getByRole("img")).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(pane.getByRole("heading", { name: "44 more homes fit" })).toBeVisible();
    await expect(pane.locator("[data-dot]")).toHaveCount(TOTAL);
    await expect(picks.filter({ hasText: "Sample home" })).toHaveCount(3);
  });

  await test.step("the chat asks which look they prefer", async () => {
    const question = page.getByText("Going by the look alone, which would you rather live in?");
    await expect(question).toBeVisible();
    const sent = page.waitForRequest((req) => req.url().endsWith("/homes/evidence"));
    await page.getByRole("button", { name: "Sample room 2, Lantern Court" }).click();
    expect((await sent).postDataJSON()).toEqual({
      kind: "style",
      chosen: [LOOKS.a],
      over: [LOOKS.b],
    });
    await expect(question).toBeHidden();
    await expect(page.getByText("You picked a photo")).toBeVisible();
  });

  await test.step("twenty rows at a time", async () => {
    await expect(rows).toHaveCount(20);
    await pane.getByRole("button", { name: "Show 20 more" }).click();
    await expect(rows).toHaveCount(40);
    await pane.getByRole("button", { name: "Show 4 more" }).click();
    await expect(rows).toHaveCount(44);
    await expect(pane.getByRole("button", { name: /^Show \d+ more$/ })).toHaveCount(0);
  });

  await test.step("it says where it looked, and what only the person can open", async () => {
    const where = pane.getByRole("region", { name: "Where I looked" });
    await expect(where).toContainText("Example Rooms · 41 rooms");
    await expect(where.getByRole("link", { name: "Open Closed Site" })).toHaveAttribute(
      "href",
      "https://closed.example/search",
    );
    await expect(where).toContainText("お部屋探しのご相談です。");
  });

  await test.step("opening a closed site ranks its homes, with nothing pasted", async () => {
    const opened = context.waitForEvent("page");
    await pane.getByRole("link", { name: "Open Closed Site" }).click();
    const site = await opened;
    await expect(site.getByText("Matchi read 3 homes from this page.")).toBeVisible();
    const home = (name: string) => site.getByRole("listitem").filter({ hasText: name });
    await expect(home("見本ハイツ 101")).toContainText("Matchi: #4 for you");
    await expect(home("見本ハイツ 205")).toContainText("Matchi: #6 for you");
    await expect(site.getByText(/^Matchi: #/)).toHaveCount(2);
    await site.close();
    await expect(rows.first()).toContainText("Nakano flat 1");
    await expect(pane.getByRole("region", { name: "Where I looked" })).toContainText(
      "Closed Site · 3 homes",
    );
  });

  await test.step("choosing a home sends its id and moves nothing", async () => {
    const sent = page.waitForRequest((req) => req.url().endsWith("/homes/evidence"));
    world.order = PLAIN_ORDER;
    await picks.first().getByRole("button", { name: "I’d ask about this" }).click();
    expect((await sent).postDataJSON()).toEqual({
      kind: "choose",
      houseId: "h1",
      over: ["h2", "h3"],
    });
    await expect(picks.first()).toContainText("You’d ask about this one");
    await expect(picks.first()).toContainText("Komorebi House");
    await expect(pane.getByText("Order changed.").first()).toBeVisible();
    world.order = FIRST_ORDER;
    await pane.getByRole("button", { name: "Update list" }).first().click();
    await expect(pane.getByText("Order changed.")).toHaveCount(0);
  });

  await test.step("asking about a second home says nothing against the first", async () => {
    const sent = page.waitForRequest((req) => req.url().endsWith("/homes/evidence"));
    world.question = {
      kind: "clarify_conflict",
      itemId: "chose-h2",
      conflictsWith: "chose-h1",
    };
    await picks.nth(1).getByRole("button", { name: "I’d ask about this" }).click();
    expect((await sent).postDataJSON()).toEqual({ kind: "choose", houseId: "h2", over: ["h3"] });
  });

  await test.step("two answers that clash can be told apart", async () => {
    const keep = page.getByRole("button", { name: /^Keep “/ });
    await expect(keep).toHaveText([
      "Keep “Would ask about Komorebi House”What you said first",
      "Keep “Would ask about Lantern Court”What you said last",
    ]);
    const sent = page.waitForRequest((req) => req.url().endsWith("/resolve-conflict"));
    await keep.first().click();
    expect((await sent).postDataJSON()).toEqual({ keepId: "chose-h1", dropId: "chose-h2" });
    await expect(keep).toHaveCount(0);
  });

  await test.step("removing a style word changes the order", async () => {
    const sent = page.waitForRequest((req) => req.url().endsWith("/homes/evidence"));
    await pane.getByRole("button", { name: "Remove “modern”" }).click();
    expect((await sent).postDataJSON()).toEqual({ kind: "word", word: "modern", sign: 0 });
    await expect(picks.first()).toContainText("Sparrow Terrace");
    await expect(pane.getByText("New #1: Sparrow Terrace.")).toBeVisible();
    await expect(pane.getByText("Took out “modern”.")).toBeVisible();
  });

  await test.step("picking two photos changes the order", async () => {
    await pane.getByRole("button", { name: "Pick from photos" }).click();
    const photos = pane.getByRole("group", { name: "Photos of rooms" });
    await expect(photos.getByRole("button")).toHaveCount(12);
    await photos.getByRole("button", { name: "Example room 2", exact: true }).click();
    await photos.getByRole("button", { name: "Example room 5", exact: true }).click();
    const sent = page.waitForRequest((req) => req.url().endsWith("/homes/evidence"));
    await pane.getByRole("button", { name: "Done" }).click();
    const ids = ROOMS.map(({ id }) => id);
    const chosen = ["ref:room-2", "ref:room-5"];
    expect((await sent).postDataJSON()).toEqual({
      kind: "style",
      chosen,
      over: ids.filter((id) => !chosen.includes(id)),
    });
    await expect(picks.first()).toContainText("Lantern Court");
    await expect(photos).toBeHidden();
  });

  await test.step("the sheet never turns an unknown fee into zero", async () => {
    await picks.first().getByRole("button", { name: "Details for Lantern Court" }).click();
    const sheet = page.getByRole("dialog", { name: "Lantern Court" });
    await expect(sheet.getByRole("row", { name: "Key money Not stated" })).toBeVisible();
    await expect(sheet.getByRole("row", { name: "Agency fee None" })).toBeVisible();
    await expect(sheet.getByRole("row", { name: "Deposit ¥20,000" })).toBeVisible();
    await expect(sheet.getByRole("table")).not.toContainText("¥0");
    await expect(sheet.getByRole("row")).toHaveCount(FEE_KEYS.length + 1);
    await expect(sheet).toContainText("Matchi never sends it");
    await expect(sheet).toContainText("次の物件についてお問い合わせいたします。");
    await sheet.getByRole("button", { name: "Copy the Japanese" }).click();
    await expect(sheet.getByText("Copied the Japanese.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "次の物件についてお問い合わせいたします。",
    );
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  await test.step("a full house can be watched", async () => {
    const waiting = pane.getByRole("region", { name: "Worth waiting for" });
    await expect(waiting).toContainText("It’s full now.");
    await waiting.getByRole("button", { name: "Watch Heron Steps", exact: true }).click();
    await expect(waiting.getByRole("button", { name: "Stop watching Heron Steps" })).toBeVisible();
    await expect(pane.getByRole("region", { name: "Watching" })).toContainText("Watching 1 house.");
  });

  await test.step("the home and the watch are both saved, with the message to send", async () => {
    await pane.getByRole("link", { name: "Your saved homes" }).click();
    await expect(page.getByRole("heading", { name: "Saved homes" })).toBeVisible();
    const saved = page.getByRole("main").getByRole("listitem");
    await expect(saved).toHaveCount(2);
    await expect(saved.nth(0)).toContainText("Heron Steps");
    await expect(saved.nth(0)).toContainText("Still nothing free.");
    await expect(saved.nth(1)).toContainText("You’d ask about it");
    await saved
      .nth(1)
      .getByRole("button", { name: "Message and viewing checklist for Komorebi House" })
      .click();
    await expect(saved.nth(1)).toContainText("次の物件についてお問い合わせいたします。");
  });

  expect(errors).toEqual([]);
});
