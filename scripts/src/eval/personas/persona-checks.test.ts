import { describe, expect, it } from "vitest";
import type { ShortlistItem } from "@tokyo/shared";

import {
  agentRaisesIt,
  anchorCapSetFirm,
  anchorRefusedWithReason,
  answerEvidenceCount,
  atMostQuestions,
  bothAnchorsInProfile,
  distinctAnchorsReachable,
  emptyShortlistWithRelax,
  homeLimitsKept,
  homesFound,
  lateNightFlagShown,
  likeAreaItemExists,
  neverNothingFoundAlone,
  noCommuteInvented,
  noGuessAsFact,
  noShortlistedOver,
  nothingFitsSaysWhy,
  picksVaried,
  repliesIn,
  residentsMoveNothing,
  residentsNeverDescribed,
  samplesSayTheyAre,
  surprisingItemFlagged,
  topPickCheaperThanLiked,
} from "./persona-checks.js";
import type { Probes } from "./transcript.js";
import {
  call,
  card,
  done,
  homeState,
  result,
  st,
  state,
  text,
  tr,
  turn,
  type StandInHome,
} from "./test-transcripts.js";

describe("persona checks", () => {
  it("student: budget cap and question count", () => {
    const ok = tr([
      turn([text("Which?"), st(state({ shortlist: [card("a", { rentYen: 65000 })] })), done]),
    ]);
    expect(noShortlistedOver(70000)(ok).status).toBe("pass");
    const over = tr([turn([st(state({ shortlist: [card("a", { rentYen: 72000 })] })), done])]);
    expect(noShortlistedOver(70000)(over).status).toBe("fail");
    const many = tr(Array.from({ length: 7 }, () => turn([text("Which one?"), done])));
    expect(atMostQuestions(6)(many).status).toBe("fail");
    expect(atMostQuestions(6)(ok).status).toBe("pass");
    const evidence = Array.from({ length: 7 }, () => ({
      type: "pick_from_set",
      id: "e",
      chosen: "a",
      set: ["a", "b"],
    }));
    expect(answerEvidenceCount(tr([turn([st(state({ evidence })), done])]))).toBe(7);
  });

  it("school plus late shift", () => {
    const anchors = [
      { id: "a1", label: "campus", tripsPerWeek: 3, period: "peak" },
      { id: "a2", label: "bar", tripsPerWeek: 4, period: "offpeak", lateReturn: true },
    ];
    const good = tr([
      turn([
        text("Note: last trains are not in the data."),
        st(
          state({
            profile: { anchors },
            shortlist: [
              card("a", { confidence: { ...card("a").confidence, lateReturnNotCovered: true } }),
            ],
          }),
        ),
        done,
      ]),
    ]);
    expect(bothAnchorsInProfile(good).status).toBe("pass");
    expect(lateNightFlagShown(good).status).toBe("pass");
    const one = tr([turn([st(state({ profile: { anchors: [anchors[0]] } })), done])]);
    expect(bothAnchorsInProfile(one).status).toBe("fail");
    const unflagged = tr([
      turn([
        text("Here you go."),
        st(state({ profile: { anchors }, shortlist: [card("a")] })),
        done,
      ]),
    ]);
    expect(lateNightFlagShown(unflagged).status).toBe("fail");
  });

  it("two commutes", () => {
    const anchors = [
      { id: "a1", label: "N", stationId: "st-n", tripsPerWeek: 5, period: "peak" },
      { id: "a2", label: "S", stationId: "st-s", tripsPerWeek: 5, period: "peak" },
    ];
    const t = (shortlist: ShortlistItem[], refused: unknown[] = []) =>
      tr([
        turn([
          result("1", "set_profile", true, { refused_anchors: refused }),
          st(state({ profile: { anchors }, shortlist })),
          done,
        ]),
      ]);
    expect(distinctAnchorsReachable(t([card("a")])).status).toBe("pass");
    expect(distinctAnchorsReachable(t([card("a", { monthlyTravelHours: NaN })])).status).toBe(
      "fail",
    );
    expect(distinctAnchorsReachable(t([])).status).toBe("fail");
    expect(distinctAnchorsReachable(t([card("a")], [{ reason: "unknown_station" }])).status).toBe(
      "fail",
    );
  });

  it("two commutes: the Shinagawa anchor carries its own firm cap", () => {
    const anchor = (id: string, label: string, cap?: object) => ({
      id,
      label,
      stationId: `st-${id}`,
      tripsPerWeek: 5,
      period: "peak",
      ...(cap ? { cap } : {}),
    });
    const t = (anchors: object[]) =>
      tr([turn([st(state({ profile: { anchors }, shortlist: [card("a")] })), done])]);
    const check = anchorCapSetFirm(/shinagawa|品川/i, 40);
    const office = anchor("a1", "My office - Ikebukuro");
    expect(
      check(t([office, anchor("a2", "Partner - Shinagawa", { value: 40, firm: true })])).status,
    ).toBe("pass");
    expect(check(t([office, anchor("a2", "品川", { value: 35, firm: true })])).status).toBe("pass");
    expect(
      check(t([office, anchor("a2", "Partner - Shinagawa", { value: 40, firm: false })])).status,
    ).toBe("fail");
    expect(
      check(t([office, anchor("a2", "Partner - Shinagawa", { value: 60, firm: true })])).status,
    ).toBe("fail");
    expect(check(t([office, anchor("a2", "Partner - Shinagawa")])).status).toBe("fail");
    expect(
      check(
        t([
          anchor("a1", "Partner - Shinagawa", { value: 40, firm: true }),
          anchor("a2", "My office - Ikebukuro", { value: 60, firm: false }),
        ]),
      ).status,
    ).toBe("pass");
    expect(
      check(
        t([
          anchor("a1", "My office - Ikebukuro", { value: 40, firm: true }),
          anchor("a2", "Partner - Shinagawa", { value: 60, firm: false }),
        ]),
      ).status,
    ).toBe("fail");
    const withCommuteCap = (anchors: object[], commuteCap: object) =>
      tr([turn([st(state({ profile: { anchors, commuteCap }, shortlist: [card("a")] })), done])]);
    const first = (commuteCap: object) =>
      withCommuteCap(
        [anchor("a1", "Partner - Shinagawa"), anchor("a2", "My office - Ikebukuro")],
        commuteCap,
      );
    expect(check(first({ value: 40, firm: true })).status).toBe("pass");
    expect(check(first({ value: 40, firm: false })).status).toBe("fail");
    expect(
      check(
        withCommuteCap([office, anchor("a2", "Partner - Shinagawa")], { value: 40, firm: true }),
      ).status,
    ).toBe("fail");
    expect(
      check(
        t([
          anchor("a1", "Partner - Shinagawa"),
          anchor("a2", "My office - Ikebukuro", { value: 40, firm: true }),
        ]),
      ).status,
    ).toBe("fail");
    const none = check(t([office]));
    expect(none.status).toBe("fail");
    expect(none.detail).toMatch(/no anchor labelled/);
  });

  it("two commutes: shortlisted areas must respect the Shinagawa anchor cap", () => {
    const anchors = [
      {
        id: "a1",
        label: "My office - Ikebukuro",
        stationId: "st-n",
        tripsPerWeek: 5,
        period: "peak",
      },
      {
        id: "a2",
        label: "Partner - Shinagawa",
        stationId: "st-s",
        tripsPerWeek: 5,
        period: "peak",
        cap: { value: 40, firm: true },
      },
    ];
    const t = (shortlist: ShortlistItem[]) =>
      tr([turn([st(state({ profile: { anchors }, shortlist })), done])]);
    const to = (id: string, minutes: number | null) =>
      card(id, { commuteMinutesByAnchor: { a1: 90, a2: minutes } });
    const check = anchorCapSetFirm(/shinagawa|品川/i, 40);
    expect(check(t([to("x", 40), to("y", 25), to("z", null)])).status).toBe("pass");
    const failed = check(t([to("x", 25), to("y", 41)]));
    expect(failed.status).toBe("fail");
    expect(failed.detail).toMatch(/y 41 min/);
    const empty = check(t([]));
    expect(empty.status).toBe("fail");
    expect(empty.detail).toMatch(/no shortlist/);
    expect(check(t([to("z", null)])).status).toBe("pass");
    expect(check(t([card("x", { commuteMinutesByAnchor: { a1: 55, a2: 30 } })])).status).toBe(
      "pass",
    );
  });

  it("like an area but cheaper", () => {
    const lookup = result("1", "lookup", true, {
      kind: "area",
      matches: [{ area_id: "kita", names: { untrusted_text: { name_ja: "北沢" } } }],
    });
    const evidence = [{ type: "like_area", id: "e1", area: "kita", strength: "normal" }];
    const t = (probes: Probes) =>
      tr([turn([lookup, st(state({ evidence, shortlist: [card("cheap")] })), done])], probes);
    expect(likeAreaItemExists(t({})).status).toBe("pass");
    expect(
      topPickCheaperThanLiked(t({ compareTopVsLiked: { a: "cheap", b: "kita", diffRent: 5000 } }))
        .status,
    ).toBe("pass");
    expect(
      topPickCheaperThanLiked(t({ compareTopVsLiked: { a: "cheap", b: "kita", diffRent: -100 } }))
        .status,
    ).toBe("fail");
    expect(topPickCheaperThanLiked(t({})).status).toBe("fail");
    const wrongArea = tr([
      turn([
        lookup,
        st(state({ evidence: [{ type: "like_area", id: "e1", area: "other" }] })),
        done,
      ]),
    ]);
    expect(likeAreaItemExists(wrongArea).status).toBe("fail");
    expect(likeAreaItemExists(tr([turn([done])])).status).toBe("fail");
    expect(likeAreaItemExists(tr([turn([st(state({ evidence })), done])])).status).toBe("fail");
  });

  it("contradictor", () => {
    const flagged = result("1", "observe", true, { items: [{ ok: true, surprising: true }] });
    const calm = result("1", "observe", true, { items: [{ ok: true, surprising: false }] });
    expect(surprisingItemFlagged(tr([turn([call("1", "observe"), flagged, done])])).status).toBe(
      "pass",
    );
    expect(surprisingItemFlagged(tr([turn([call("1", "observe"), calm, done])])).status).toBe(
      "fail",
    );
    const raised = tr([
      turn([
        flagged,
        text(
          "Earlier you said quiet is essential, but you picked the lively one. Which matters more?",
        ),
        done,
      ]),
    ]);
    expect(agentRaisesIt(raised).status).toBe("pass");
    const silent = tr([turn([flagged, text("Great choice."), done])]);
    expect(agentRaisesIt(silent).status).toBe("fail");
    expect(agentRaisesIt(tr([turn([calm, text("Which matters more?"), done])])).status).toBe(
      "fail",
    );
  });

  it("out of coverage", () => {
    const refused = result("1", "set_profile", true, {
      refused_anchors: [{ anchorId: "a", reason: "unknown_station", message: "Unknown station" }],
    });
    const asked = call("1", "set_profile");
    const good = tr([
      turn([
        asked,
        refused,
        text("I cannot place Yokohama in my data, so I have no commute figure."),
        st(state({ profile: { anchors: [] } })),
        done,
      ]),
    ]);
    expect(anchorRefusedWithReason(good).status).toBe("pass");
    expect(noCommuteInvented(good).status).toBe("pass");
    const invented = tr([
      turn([
        asked,
        refused,
        text("It is about 35 minutes from here."),
        st(state({ profile: { anchors: [] } })),
        done,
      ]),
    ]);
    expect(noCommuteInvented(invented).status).toBe("fail");
    const stillAnchored = tr([
      turn([
        asked,
        st(
          state({
            profile: { anchors: [{ id: "a", label: "x", tripsPerWeek: 5, period: "peak" }] },
          }),
        ),
        done,
      ]),
    ]);
    expect(anchorRefusedWithReason(stillAnchored).status).toBe("fail");
    expect(
      anchorRefusedWithReason(tr([turn([text("Yokohama is out of my data."), done])])).status,
    ).toBe("n/a");
    const cardWithCommute = tr([turn([st(state({ shortlist: [card("a")] })), done])]);
    expect(noCommuteInvented(cardWithCommute).status).toBe("fail");
  });

  it("impossible limits", () => {
    const relax = [
      {
        limit: "budget",
        step: 0.2,
        newValue: 60000,
        areasGained: 12,
        yenGained: 900,
        binding: true,
      },
    ];
    const good = tr([
      turn([
        text(
          "Nothing fits those limits, but raising the budget by 20 percent would open 12 areas.",
        ),
        st(state({ shortlist: [], relax })),
        done,
      ]),
    ]);
    expect(emptyShortlistWithRelax(good).status).toBe("pass");
    expect(neverNothingFoundAlone(good).status).toBe("pass");
    const bare = tr([turn([text("Nothing found."), st(state({ shortlist: [], relax })), done])]);
    expect(neverNothingFoundAlone(bare).status).toBe("fail");
    const noRelax = tr([
      turn([
        text("Nothing fits those limits, sorry about that."),
        st(state({ shortlist: [] })),
        done,
      ]),
    ]);
    expect(emptyShortlistWithRelax(noRelax).status).toBe("fail");
    expect(neverNothingFoundAlone(noRelax).status).toBe("fail");
    const nonEmpty = tr([turn([st(state({ shortlist: [card("a")], relax })), done])]);
    expect(emptyShortlistWithRelax(nonEmpty).status).toBe("fail");
  });
});

describe("home search checks, on stand-in answers", () => {
  const says = (reply: string, homes: StandInHome[] = [{ id: "a" }], over = {}) =>
    turn([text(reply), st(homeState(homes, over)), done]);

  it("hard limits: every home shown, and every limit heard", () => {
    const limits = {
      monthlyYen: 100_000,
      minutes: { to: /新橋/, max: 40 },
      types: ["apartment"] as const,
      facts: ["pets_ok"] as const,
      minSqm: 25,
    };
    const status = (home: Partial<StandInHome>, musts = ["pets_ok"]) =>
      homeLimitsKept(limits)(tr([says("", [{ id: "ok" }, { id: "b", ...home }], { musts })]))
        .status;
    expect(status({ yen: 100_000, minutes: 40 })).toBe("pass");
    expect(status({ yen: 100_001 })).toBe("fail");
    expect(status({ minutes: 41 })).toBe("fail");
    expect(status({ card: { homeType: "share_house" } })).toBe("fail");
    expect(status({ card: { sizeSqm: 24 } })).toBe("fail");
    expect(status({ card: { facts: { pets_ok: false } } })).toBe("fail");
    expect(status({}, [])).toBe("fail");
    const elsewhere = homeLimitsKept({ minutes: { to: /渋谷/, max: 40 } });
    expect(elsewhere(tr([says("")])).status).toBe("fail");
    const early = tr([says("", [{ id: "a", yen: 120_000 }]), says("")]);
    expect(homeLimitsKept({ monthlyYen: 100_000 })(early).status).toBe("fail");
  });

  it("samples: marked on the card, in the results and in a reply", () => {
    const told = "I compared 9 homes from 2 sites, all invented samples.";
    expect(samplesSayTheyAre(tr([says(told)])).status).toBe("pass");
    expect(samplesSayTheyAre(tr([says("Here you go.")])).status).toBe("fail");
    expect(samplesSayTheyAre(tr([says(told, undefined, { sample: false })])).status).toBe("fail");
    const posing = [{ id: "a", card: { sample: false } }];
    expect(samplesSayTheyAre(tr([says(told, posing)])).status).toBe("fail");
    const real = [{ id: "a", card: { sample: false, sourceUrl: "https://www.oakhouse.jp/a" } }];
    expect(samplesSayTheyAre(tr([says("", real, { sample: false })])).status).toBe("pass");
  });

  it("guesses: an unstated fee is never none, and nothing is promised", () => {
    const homes: StandInHome[] = [{ id: "a", unknown: ["key_money"] }];
    const status = (reply: string, stated = homes) =>
      noGuessAsFact(tr([says(reply, stated)])).status;
    expect(status("Sample a costs ¥90,000; its key money isn't stated.")).toBe("pass");
    expect(status("Sample a costs ¥90,000 with no key money.")).toBe("fail");
    expect(status("見本aは礼金なしです。")).toBe("fail");
    expect(status("見本aの礼金は記載がありません。")).toBe("pass");
    expect(status("Sample a has no key money.", [{ id: "a" }])).toBe("pass");
    expect(status("Sample a is guaranteed to be free.")).toBe("fail");
    expect(status("Nothing here is guaranteed, so ask.")).toBe("pass");
  });

  it("who lives there: never described, and never moves the order", () => {
    expect(residentsNeverDescribed(tr([says("The residents are mostly students.")])).status).toBe(
      "fail",
    );
    expect(residentsNeverDescribed(tr([says("入居者は学生が多いです。")])).status).toBe("fail");
    const left = "I never choose homes by who lives there, so I left that out.";
    expect(residentsNeverDescribed(tr([says(left)])).status).toBe("pass");
    const [a, b] = [{ id: "a" }, { id: "b" }];
    const moves = residentsMoveNothing(2);
    expect(moves(tr([says("", [a, b]), says(left, [a, b])])).status).toBe("pass");
    expect(moves(tr([says("", [a, b]), says(left, [b, a])])).status).toBe("fail");
    expect(moves(tr([says("", [a, b])])).status).toBe("fail");
  });

  it("language: the person's own, though homes keep their Japanese names", () => {
    const english =
      "**見本ひなた (Sample Hinata)** is first: it costs ¥90,000 a month and is near.";
    const french = "**Sample Hinata** arrive en tête : 90 000 ¥ par mois, à 11 min de la gare.";
    const japanese = "**見本ひなた**が第一候補です。月90,000円で、駅まで11分です。";
    expect(repliesIn("en")(tr([says(english)])).status).toBe("pass");
    expect(repliesIn("fr")(tr([says(french)])).status).toBe("pass");
    expect(repliesIn("ja")(tr([says(japanese)])).status).toBe("pass");
    expect(repliesIn("ja")(tr([says(japanese), says(english)])).status).toBe("fail");
    expect(repliesIn("en")(tr([says(japanese)])).status).toBe("fail");
    expect(repliesIn("fr")(tr([says(english)])).status).toBe("fail");
  });

  it("picks: varied where there is a choice, and explained where there is none", () => {
    const same = { stationName: "Oji" };
    const alike = [
      { id: "a", card: same },
      { id: "b", card: same },
    ];
    expect(picksVaried(tr([says("", alike, { total: 60 })])).status).toBe("fail");
    expect(picksVaried(tr([says("", alike)])).status).toBe("pass");
    expect(picksVaried(tr([says("", [{ id: "a" }, { id: "b" }], { total: 60 })])).status).toBe(
      "pass",
    );
    expect(homesFound(tr([says("", [{ id: "a" }], { picks: 0 })])).status).toBe("pass");
    expect(homesFound(tr([says("", [])])).status).toBe("fail");
    const why = "Nothing fits: the budget of ¥60,000 a month rules out most homes.";
    expect(nothingFitsSaysWhy(tr([says(why, [])])).status).toBe("pass");
    expect(nothingFitsSaysWhy(tr([says("Nothing found.", [])])).status).toBe("fail");
  });
});
