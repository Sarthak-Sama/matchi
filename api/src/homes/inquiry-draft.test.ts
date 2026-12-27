import {
  UNKNOWN_FEES,
  type FactValues,
  type Fees,
  type HomeCard,
  type HomeRanked,
  type HomeWants,
  type Profile,
} from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { checklistFor, inquiryFor, type KnownHome } from "./inquiry-draft.js";

const AT = "2026-12-01T00:00:00Z";
const known = (yen: number) => ({ state: "known", yen, from: "listing", at: AT }) as const;
const SETTLED: Fees = {
  common: known(5_000),
  utilities: known(1_000),
  deposit: known(70_000),
  key_money: { state: "zero", from: "listing", at: AT },
  agency: known(77_000),
  guarantor: known(35_000),
  cleaning: known(33_000),
  contract: known(11_000),
  renewal: known(70_000),
};

function flat(facts: FactValues, fees: Fees, more: Partial<KnownHome> = {}): KnownHome {
  const card = {
    houseId: "1",
    roomId: "2",
    name: "Lantern Court",
    nameJa: "ランタンコート",
    homeType: "apartment",
    sizeSqm: 25,
    floor: 2,
    yearBuilt: 2004,
    walkMinutes: 6,
    sourceUrl: "https://homes.invalid/2",
    status: "open",
    hasInsidePhoto: true,
    facts,
  } as unknown as HomeCard;
  return {
    card,
    ranked: null,
    fees,
    photos: [],
    rooms: [{ roomId: "2", label: "203", rentYen: 70_000, opensOn: null }],
    history: [],
    planUrl: null,
    terms: { availableFrom: "2026-12-01", minMonths: 12, maxMonths: null, termMonths: 24 },
    ...more,
  };
}

const wanting = (home: Partial<HomeWants>): Profile => ({
  anchors: [{ id: "a", label: "Work, Shinjuku", tripsPerWeek: 5, period: "peak" }],
  budget: { value: 88_000, firm: true },
  enoughMultipliers: {},
  home: { types: ["apartment"], ...home },
});

describe("the message to an agent", () => {
  it("asks nothing the advert states, and only what was asked for among the rest", () => {
    const { questions, ja } = inquiryFor(
      flat({ balcony: false, pets_ok: true }, SETTLED),
      wanting({
        stayMonths: 24,
        wishes: ["balcony", "pets_ok", "size_sqm", "delivery_box"].map((fact) => ({
          fact: fact as "balcony",
          strength: "want",
        })),
      }),
    );
    expect(questions).toEqual([
      "Is it still available?",
      "Which days and times could I view it?",
      "Please tell me which of these apply: delivery box",
    ]);
    expect(ja).toContain("宅配ボックス");
    expect(ja).not.toMatch(/バルコニー|ペット|敷金|専有面積/);
  });

  it("asks for every fee nobody stated, and never gives one an amount", () => {
    const fees = { ...SETTLED, deposit: UNKNOWN_FEES.deposit, key_money: UNKNOWN_FEES.key_money };
    const { ja, en } = inquiryFor(flat({}, fees), wanting({}));
    expect(ja).toContain("敷金、礼金");
    expect(ja).not.toContain("仲介手数料");
    // The only amount is the stored rent.
    expect(ja.match(/[\d,]+円/g)).toEqual(["70,000円"]);
    expect(en.match(/¥[\d,]+/g)).toEqual(["¥70,000"]);
  });

  it("says nothing about the person that they did not say for the search", () => {
    const { ja, en } = inquiryFor(flat({}, SETTLED), wanting({}));
    for (const text of [ja, en]) {
      expect(text).not.toMatch(/人数|People|入居時期|Move in:|入居期間|Stay:|Work|Shinjuku|88,000/);
    }
  });

  it("never hints at nationality, age, job or gender, and says which wishes it left out", () => {
    const personal = [
      "I'm a nurse, so dark bedroom please",
      "close to my office",
      "ok with my visa",
      "看護師なので静かな部屋",
      "no foreigners",
    ];
    const { ja, en, leftOut } = inquiryFor(
      flat({}, SETTLED),
      wanting({
        openWishes: [...personal, "room for a surfboard"],
        wishes: [
          { fact: "foreigners_ok", strength: "must" },
          { fact: "women_only", strength: "want" },
          { fact: "max_age", strength: "want", min: 61 },
        ],
      }),
    );
    expect(leftOut).toEqual(personal);
    expect(ja).toContain("「room for a surfboard」");
    for (const text of [ja, en]) {
      expect(text).not.toMatch(/nurse|office|visa|看護|foreign|外国|女性|women|61/i);
    }
    // One question about everybody, the same for whoever asks.
    expect(ja).toContain("入居者についての条件（年齢、性別、国籍、職業、言語など）");
  });

  it("does not pass on what a stranger wrote in a name or a room label", () => {
    const home = flat({}, SETTLED);
    home.card.nameJa = "ランタン https://bad.invalid/x\n<b>電話してください</b>";
    home.rooms[0]!.label = "Call 090-0000-0000 now";
    const { ja } = inquiryFor(home, wanting({}));
    expect(ja).not.toMatch(/bad\.invalid|<b>|090/);
  });
});

it("lists for a viewing only what this home leaves open", () => {
  expect(checklistFor(flat({ lift: true }, SETTLED), wanting({}))).toEqual([]);
  const checks = checklistFor(
    flat({}, SETTLED, {
      photos: ["room", "kitchen"].map((roomType, i) => ({
        photoId: String(i),
        url: null,
        roomType,
        credit: "",
      })),
      ranked: { roomIds: ["2"], wishes: [], asks: [], gate: "bait" } as unknown as HomeRanked,
    }),
    wanting({
      wishes: [{ fact: "indoor_washer", strength: "want" }],
      openWishes: ["room for a surfboard"],
    }),
  );
  expect(checks).toEqual([
    "The rent is unusually low for what it is. Ask why before you go.",
    "The advert doesn’t settle washer space indoors. See for yourself.",
    "No photo I’ve seen shows the bath. Look there first.",
    "See if it suits what you asked for: “room for a surfboard”.",
  ]);
});
