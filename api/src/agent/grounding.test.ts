import { describe, expect, it } from "vitest";
import type { GroundingInput } from "./grounding.js";
import {
  checkGrounding,
  collectNumbers,
  extractFigures,
  knownAreaNames,
  systemPromptLeak,
} from "./grounding.js";

const results = [
  {
    shortlist: [
      { area_id: "a1", rent_yen: 82000, commute_min: 24, p_best_pct: 41 },
      { area_id: "a2", rent_yen: 118400, commute_min: 90.4, p_best: 0.27 },
      { area_id: "a3", rent_yen: 95000, commute_min: 31, note: "about 12,000 yen cheaper" },
    ],
  },
];
const grounded = (input: Pick<GroundingInput, "reply" | "toolResults"> & Partial<GroundingInput>) =>
  checkGrounding({
    profile: undefined,
    knownAreas: [],
    shortlist: [],
    userMessage: "",
    systemPrompt: "",
    ...input,
  });
const profile = { budget_yen: 150000, commute_cap_min: 45 };
const check = (reply: string) => grounded({ reply, toolResults: results, profile });

describe("collectNumbers", () => {
  it("walks nested values, strings and array lengths", () => {
    const collected = collectNumbers([...results, profile, null, undefined]);
    expect(collected.facts.map((f) => f.value)).toEqual(
      expect.arrayContaining([82000, 24, 0.27, 12000, 150000]),
    );
    expect(collected.counts).toContain(3);
  });
});

describe("extractFigures", () => {
  it("reads yen forms", () => {
    const figures = extractFigures(
      "¥82,000, 82,000 yen, 8.2万, 8.2万円, 82000円, ￥８２，０００, ¥82k",
    );
    expect(figures.map((f) => f.unit)).toEqual(Array(7).fill("yen"));
    expect(figures.map((f) => f.value)).toEqual(Array(7).fill(82000));
  });

  it("reads minutes, hours, percent and area counts", () => {
    expect(extractFigures("24 min, 31分, 1.5 hours, 2時間, 41%, 27 percent, 3 areas")).toEqual([
      { raw: "24 min", value: 24, unit: "minutes" },
      { raw: "31分", value: 31, unit: "minutes" },
      { raw: "1.5 hours", value: 1.5, unit: "hours" },
      { raw: "2時間", value: 2, unit: "hours" },
      { raw: "41%", value: 41, unit: "percent" },
      { raw: "27 percent", value: 27, unit: "percent" },
      { raw: "3 areas", value: 3, unit: "count" },
    ]);
  });

  it("ignores numbers without a unit", () => {
    expect(extractFigures("In 2026, option 2 on line 7 has 82k fans")).toEqual([]);
  });
});

describe("checkGrounding", () => {
  it("passes figures copied from tool results and the profile", () => {
    expect(
      check(
        "Of 3 areas, the first is ¥82,000 at 24 minutes with a 41% chance; your budget is 15万円 and cap 45分.",
      ),
    ).toEqual({ pass: true, markup: false });
  });

  it("matches after rounding: rent to 1,000 yen, whole minutes, whole percent", () => {
    expect(check("The second is 118,000 yen, 90 minutes (1.5 hours), 27% likely.")).toEqual({
      pass: true,
      markup: false,
    });
  });

  it("matches numbers quoted inside result strings", () => {
    expect(check("It is 12,000 yen cheaper.")).toEqual({ pass: true, markup: false });
  });

  it("returns the unmatched figures", () => {
    const outcome = check(
      "Rent is ¥79,000 and the ride is 24 minutes, 55% likely, across 7 areas.",
    );
    expect(outcome).toEqual({
      pass: false,
      markup: false,
      unmatched: [
        { raw: "¥79,000", value: 79000, unit: "yen" },
        { raw: "55%", value: 55, unit: "percent" },
        { raw: "7 areas", value: 7, unit: "count" },
      ],
    });
  });

  it("does not let a yen figure match a rounding of a different thousand", () => {
    expect(check("It costs 8.3万.").pass).toBe(false);
  });

  it("passes a reply with no figures and fails any figure with no results", () => {
    expect(check("Tell me where you work.")).toEqual({ pass: true, markup: false });
    expect(grounded({ reply: "About 20 minutes.", toolResults: [] }).pass).toBe(false);
  });

  it("rejects a right number quoted for the wrong area", () => {
    const named = [
      {
        shortlist: [
          {
            area_id: "a",
            names: { untrusted_text: { name_en: "Nakano", name_ja: "中野" } },
            rent_yen: 82000,
          },
          {
            area_id: "b",
            names: { untrusted_text: { name_en: "Koenji", name_ja: "高円寺" } },
            rent_yen: 95000,
          },
        ],
      },
    ];
    const run = (reply: string) => grounded({ reply, toolResults: named });
    expect(run("Nakano is ¥82,000. Koenji is ¥95,000.").pass).toBe(true);
    expect(run("| Nakano | ¥82,000 |\n| Koenji | ¥95,000 |").pass).toBe(true);
    expect(run("Koenji is ¥82,000 a month.")).toMatchObject({
      pass: false,
      unmatched: [{ raw: "¥82,000" }],
    });
    expect(run("中野は¥95,000です。").pass).toBe(false);
    expect(run("The cheapest option is ¥82,000.").pass).toBe(true);
  });
});

describe("claims", () => {
  const areaResults = [
    {
      shortlist: [
        {
          area_id: "a",
          names: { untrusted_text: { name_en: "Nakano", name_ja: "中野" } },
          rent_yen: 82000,
          commute_minutes: 24,
        },
        {
          area_id: "b",
          names: { untrusted_text: { name_en: "Koenji", name_ja: "高円寺" } },
          rent_yen: 95000,
          commute_minutes: 31,
        },
      ],
    },
  ];
  const knownAreas = [
    { name: "Nakano", areaId: "a" },
    { name: "Koenji", areaId: "b" },
    { name: "Ogikubo", areaId: "c" },
  ];
  const run = (reply: string) => grounded({ reply, toolResults: areaResults, knownAreas });

  it("fails a superlative that does not hold for the area named", () => {
    expect(run("Nakano is the cheapest.").pass).toBe(true);
    expect(run("Koenji is the cheapest.")).toMatchObject({
      pass: false,
      unmatched: [{ raw: "cheapest", kind: "superlative" }],
    });
  });

  it("does not flag claims seen as false positives in the persona runs", () => {
    // "Cheapest of these" ranks among the areas the reply names; a rent after a line naming the area refers back.
    const three = [
      {
        shortlist: [
          ...areaResults[0]!.shortlist,
          { area_id: "c", names: { untrusted_text: { name_en: "Ogikubo" } }, rent_yen: 70000 },
        ],
      },
    ];
    expect(
      grounded({
        reply: "Koenji and Nakano: Nakano is the cheapest of these.",
        toolResults: three,
        knownAreas,
      }).pass,
    ).toBe(true);
    expect(
      grounded({
        reply: "**Nakano** fits.\nRent is ¥82,000.",
        toolResults: areaResults,
        knownAreas,
      }).pass,
    ).toBe(true);
    // A ward that shares a locality's name is not an unknown area.
    const wardNamed = knownAreaNames([
      {
        locality_id: "s",
        name_en: "Setagaya",
        name_ja: "世田谷",
        ward_name_en: "Setagaya",
        ward_name_ja: "世田谷区",
      },
    ]);
    expect(
      grounded({ reply: "Both sit in Setagaya.", toolResults: areaResults, knownAreas: wardNamed })
        .pass,
    ).toBe(true);
    // The sentence the prompt asks for is not a leak.
    const prompt =
      "- Say what is estimated. Rent is modelled from the housing survey and adjusted to listings; travel times are estimates.";
    expect(
      systemPromptLeak(
        "Rent is modelled from the housing survey and adjusted to listings, and travel times are estimates.",
        prompt,
      ),
    ).toBeNull();
    const priorLine = "- When it is priorDriven, say the list rests on typical preferences so far.";
    expect(
      systemPromptLeak(
        "So far this list rests on typical preferences so far, until you tell me more.",
        priorLine,
      ),
    ).toBeNull();
  });

  it("fails an area name that is in no result, the shortlist or the person's words", () => {
    expect(run("Ogikubo is also nice.")).toMatchObject({
      pass: false,
      unmatched: [{ raw: "Ogikubo", kind: "area_name" }],
    });
    expect(
      grounded({
        reply: "Ogikubo is also nice.",
        toolResults: areaResults,
        knownAreas,
        shortlist: ["c"],
      }).pass,
    ).toBe(true);
    expect(
      grounded({
        reply: "Ogikubo is also nice.",
        toolResults: areaResults,
        knownAreas,
        userMessage: "what about Ogikubo?",
      }).pass,
    ).toBe(true);
  });

  it("checks spelled-out numbers like digits", () => {
    expect(extractFigures("about five minutes and twenty thousand yen")).toMatchObject([
      { value: 5, unit: "minutes" },
      { value: 20000, unit: "yen" },
    ]);
    expect(extractFigures("徒歩五分")).toMatchObject([{ value: 5, unit: "minutes" }]);
    expect(check("It is five minutes away.").pass).toBe(false);
    expect(check("It is twenty-four minutes away.").pass).toBe(true);
  });
});
