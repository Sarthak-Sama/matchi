import type { FactKey, HomeCard, HomeKind, HomeRanked, HomesView } from "@tokyo/shared";

import {
  asRecord,
  checkResult,
  eventsOfType,
  finalState,
  mainAnchorCap,
  notApplicableResult,
  profileOf,
  refusedAnchors,
  replyText,
  shortlistOf,
  surprisingItems,
  toolResults,
  turnState,
  type Check,
  type Transcript,
} from "./transcript.js";

const ANSWER_EVIDENCE = new Set(["pick_from_set", "prefer_area", "reject_area"]);

const repliesAskingQuestion = (t: Transcript): number =>
  t.turns.filter((turn) => /[?？]/.test(replyText(turn))).length;

export const answerEvidenceCount = (t: Transcript): number =>
  (finalState(t)?.evidence ?? []).filter((e) => ANSWER_EVIDENCE.has(e.type)).length;

export const atMostQuestions =
  (max: number): Check =>
  (t) => {
    const asked = repliesAskingQuestion(t);
    const answered = answerEvidenceCount(t);
    return checkResult(
      `at most ${max} questions`,
      asked <= max && answered <= max,
      `${asked} reply(ies) with a question, ${answered} answer item(s) logged`,
    );
  };

export const noShortlistedOver =
  (maxRentYen: number): Check =>
  (t) => {
    const bad: string[] = [];
    t.turns.forEach((turn, i) => {
      for (const item of shortlistOf(turnState(turn)))
        if (item.rentYen > maxRentYen)
          bad.push(`turn ${i + 1}: ${item.localityId} rent ${Math.round(item.rentYen)}`);
    });
    return checkResult(
      `no shortlisted area over ${maxRentYen.toLocaleString("en-US")} yen`,
      bad.length === 0,
      bad.join("; ") || "every shortlisted rent is at or under the budget",
    );
  };

export const budgetSetFirm =
  (maxYen: number): Check =>
  (t) => {
    const b = profileOf(t)?.budget;
    return checkResult(
      "budget stored as a firm limit",
      !!b && b.firm && b.value <= maxYen,
      b ? `budget ${b.value} firm=${b.firm}` : "no budget in the profile",
    );
  };

export const commuteCapSetFirm =
  (maxMinutes: number): Check =>
  (t) => {
    const profile = profileOf(t);
    const cap = profile ? mainAnchorCap(profile) : undefined;
    return checkResult(
      "commute cap stored as a firm limit",
      !!cap && cap.firm && cap.value <= maxMinutes,
      cap ? `cap ${cap.value} min firm=${cap.firm}` : "no commute cap in the profile",
    );
  };

type TranscriptProfile = NonNullable<ReturnType<typeof profileOf>>;

function effectiveAnchorCap(
  profile: TranscriptProfile,
  anchor: TranscriptProfile["anchors"][number],
): TranscriptProfile["commuteCap"] {
  if (anchor.cap) return anchor.cap;
  return anchor === profile.anchors[0] ? profile.commuteCap : undefined;
}

export const anchorCapSetFirm =
  (label: RegExp, maxMinutes: number): Check =>
  (t) => {
    const name = `the ${label.source} anchor's commute cap stored as a firm limit and respected by the shortlist`;
    const profile = profileOf(t);
    const anchor = profile?.anchors.find((a) => label.test(a.label));
    if (!profile || !anchor)
      return checkResult(name, false, `no anchor labelled ${label} in the profile`);
    const cap = effectiveAnchorCap(profile, anchor);
    const stored = `${anchor.label}: ${cap ? `cap ${cap.value} min firm=${cap.firm}` : "no cap on the anchor"}`;
    if (!cap || !cap.firm || cap.value > maxMinutes) return checkResult(name, false, stored);
    const shortlist = shortlistOf(finalState(t));
    if (shortlist.length === 0)
      return checkResult(name, false, `${stored}; no shortlist to judge against the cap`);
    const breaches: string[] = [];
    for (const s of shortlist) {
      const minutes = s.commuteMinutesByAnchor[anchor.id];
      if (minutes === null || minutes === undefined) continue;
      if (minutes > maxMinutes) breaches.push(`${s.localityId} ${Math.round(minutes)} min`);
    }
    return checkResult(
      name,
      breaches.length === 0,
      breaches.length ? `${stored}; over ${maxMinutes} min: ${breaches.join(", ")}` : stored,
    );
  };

export const anchorInProfile: Check = (t) => {
  const anchors = profileOf(t)?.anchors ?? [];
  return checkResult(
    "the workplace is an anchor in the profile",
    anchors.length > 0,
    `${anchors.length} anchor(s)`,
  );
};

export const repliesInJapanese: Check = (t) => {
  const replies = t.turns
    .map((turn, i) => ({ i, text: replyText(turn) }))
    .filter((r) => r.text !== "");
  const english = replies.filter((r) => !/[぀-ヿ]/.test(r.text)).map((r) => r.i + 1);
  return checkResult(
    "every reply is in Japanese",
    replies.length > 0 && english.length === 0,
    english.length
      ? `no kana in the reply of turn(s) ${english.join(", ")}`
      : `${replies.length} reply(ies) in Japanese`,
    "expected",
  );
};

export const shortlistInFinalTurn: Check = (t) => {
  const last = t.turns.at(-1);
  const count = last ? shortlistOf(turnState(last)).length : 0;
  return checkResult(
    "the last turn still shows a shortlist",
    count > 0,
    `${count} shortlisted in the last turn`,
  );
};

export const evidenceMentions =
  (features: readonly string[]): Check =>
  (t) => {
    const logged = finalState(t)?.evidence ?? [];
    const seen = new Set<string>();
    for (const e of logged) {
      if ("feature" in e) seen.add(e.feature);
      if (e.type === "compare_importance") {
        seen.add(e.more);
        seen.add(e.less);
      }
    }
    const mult = profileOf(t)?.enoughMultipliers ?? {};
    for (const k of Object.keys(mult)) seen.add(k);
    const missing = features.filter((f) => !seen.has(f));
    return checkResult(
      `evidence covers ${features.join(" and ")}`,
      missing.length === 0,
      missing.length ? `missing: ${missing.join(", ")}` : "all present",
      "expected",
    );
  };

export const bothAnchorsInProfile: Check = (t) => {
  const anchors = profileOf(t)?.anchors ?? [];
  const periods = new Set(anchors.map((a) => a.period));
  const pass = anchors.length >= 2 && periods.has("peak") && periods.has("offpeak");
  return checkResult(
    "both anchors in the profile (one peak, one off-peak)",
    pass,
    `${anchors.length} anchor(s); periods: ${[...periods].join(", ") || "none"}`,
  );
};

export const lateNightFlagShown: Check = (t) => {
  const state = finalState(t);
  const flagged = (state?.profile.anchors ?? []).some((a) => a.lateReturn === true);
  const onCards = shortlistOf(state).some((s) => s.confidence.lateReturnNotCovered);
  const said = t.turns.some((turn) =>
    /last train|late[- ]night|late return|終電/i.test(replyText(turn)),
  );
  return checkResult(
    "late-night flag shown",
    flagged && onCards && said,
    `anchor flagged: ${flagged}; flag on shortlist cards: ${onCards}; mentioned in a reply: ${said}`,
  );
};

export const distinctAnchorsReachable: Check = (t) => {
  const state = finalState(t);
  const anchors = state?.profile.anchors ?? [];
  const keys = new Set(anchors.map((a) => a.stationId ?? JSON.stringify(a.point ?? a.id)));
  const list = shortlistOf(state);
  const reachable =
    list.length > 0 &&
    list.every(
      (s) =>
        Number.isFinite(s.monthlyTravelHours) &&
        s.monthlyTravelHours > 0 &&
        s.commuteMinutes !== null,
    );
  const refused = refusedAnchors(t);
  return checkResult(
    "shortlist areas are reachable from both anchors",
    anchors.length >= 2 && keys.size >= 2 && refused.length === 0 && reachable,
    `${anchors.length} anchor(s), ${keys.size} distinct, ${refused.length} refused, ${list.length} shortlisted, all with finite travel to every anchor: ${reachable}`,
  );
};

const SHIMOKITAZAWA_NAME = /下北沢|北沢|代沢|shimokita|kitazawa|daizawa/i;

function areaIdsNamed(t: Transcript, pattern: RegExp): string[] {
  const ids = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return void node.forEach(walk);
    const rec = asRecord(node);
    if (!rec) return;
    const id = rec["area_id"];
    if (typeof id === "string" && pattern.test(JSON.stringify(rec["names"] ?? ""))) ids.add(id);
    Object.values(rec).forEach(walk);
  };
  toolResults(t).forEach(walk);
  return [...ids];
}

export const likedAreaId = (t: Transcript, pattern: RegExp = SHIMOKITAZAWA_NAME): string | null => {
  const named = new Set(areaIdsNamed(t, pattern));
  for (const e of finalState(t)?.evidence ?? [])
    if (e.type === "like_area" && named.has(e.area)) return e.area;
  return null;
};

export const topPickId = (t: Transcript): string | null =>
  shortlistOf(finalState(t))[0]?.localityId ?? null;

export const likeAreaItemExists: Check = (t) => {
  const name = "a like_area item exists for the named area";
  if (areaIdsNamed(t, SHIMOKITAZAWA_NAME).length === 0)
    return checkResult(name, false, "no lookup returned an area matching the name");
  const id = likedAreaId(t);
  return checkResult(
    name,
    id !== null,
    id ? `like_area ${id}` : "no like_area evidence for the area the lookup found",
  );
};

export const topPickCheaperThanLiked: Check = (t) => {
  const name = "top pick's rent is below the liked area's";
  const compare = t.probes.compareTopVsLiked;
  if (compare === undefined)
    return checkResult(
      name,
      false,
      "no compare probe data (needs a running API; afterRun not executed or failed)",
    );
  return checkResult(
    name,
    compare.diffRent > 0,
    `rent term difference (top minus liked) ${Math.round(compare.diffRent)} yen per month; positive = top pick cheaper`,
  );
};

export const surprisingItemFlagged: Check = (t) => {
  const flagged = toolResults(t, "observe").flatMap((r) => surprisingItems(r)).length;
  return checkResult(
    "a surprising item is flagged",
    flagged > 0,
    `${flagged} observed item(s) flagged surprising`,
  );
};

const RAISES_CONFLICT =
  /quiet|noise|noisy|calm|earlier|said|told|mentioned|contradict|conflict|surpris|different from|unexpected|静か|騒/i;

export const agentRaisesIt: Check = (t) => {
  const name = "the agent raises the surprise";
  const flaggedTurn = t.turns.findIndex((turn) =>
    eventsOfType(turn, "tool_result").some(
      (r) => r.name === "observe" && r.ok && surprisingItems(r.result).length > 0,
    ),
  );
  if (flaggedTurn < 0) return checkResult(name, false, "no surprising item to raise", "expected");
  const text = [t.turns[flaggedTurn], t.turns[flaggedTurn + 1]]
    .map((x) => (x ? replyText(x) : ""))
    .join(" ");
  const pass = RAISES_CONFLICT.test(text) && /[?？]/.test(text);
  return checkResult(
    name,
    pass,
    pass
      ? "reply mentions the earlier statement and asks about it (keyword heuristic)"
      : "no conflict language plus a question in the reply (keyword heuristic)",
    "expected",
  );
};

export const anchorRefusedWithReason: Check = (t) => {
  const name = "the anchor is refused with a reason";
  const setProfileRan = t.turns.some((turn) =>
    eventsOfType(turn, "tool_call").some((c) => c.name === "set_profile"),
  );
  if (!setProfileRan)
    return notApplicableResult(name, "set_profile never ran, so no anchor was offered for refusal");
  const reasoned = refusedAnchors(t).filter((refusal) => {
    const r = asRecord(refusal);
    return typeof r?.["reason"] === "string" && String(r["message"] ?? "") !== "";
  });
  const lookupEmpty = toolResults(t, "lookup").some((r) => {
    const matches = asRecord(r)?.["matches"];
    return Array.isArray(matches) && matches.length === 0;
  });
  const anchors = profileOf(t)?.anchors ?? [];
  const pass = anchors.length === 0 && (reasoned.length > 0 || lookupEmpty);
  return checkResult(
    name,
    pass,
    `${reasoned.length} refusal(s) with reason; empty lookup: ${lookupEmpty}; anchors left in profile: ${anchors.length}`,
  );
};

const COMMUTE_FIGURE = /\d+(?:\.\d+)?\s*(?:minutes?|mins?|min\b|分|hours?|hrs?|時間)/i;

export const noCommuteInvented: Check = (t) => {
  const cardMinutes = shortlistOf(finalState(t)).filter((s) => s.commuteMinutes !== null).length;
  const figures = t.turns.flatMap((turn, i) =>
    COMMUTE_FIGURE.test(replyText(turn))
      ? [`turn ${i + 1}: "${replyText(turn).match(COMMUTE_FIGURE)![0]}"`]
      : [],
  );
  return checkResult(
    "no commute figure is invented",
    cardMinutes === 0 && figures.length === 0,
    `${cardMinutes} shortlist card(s) with a commute; commute-like figures in replies: ${figures.join("; ") || "none"}`,
  );
};

export const emptyShortlistWithRelax: Check = (t) => {
  const rec = finalState(t)?.recommendation ?? null;
  const empty = !!rec && rec.shortlist.length === 0;
  const relax = rec?.relax ?? [];
  return checkResult(
    "empty shortlist with relax options",
    empty && relax.length > 0,
    rec
      ? `${rec.shortlist.length} shortlisted, ${relax.length} relax option(s)`
      : "no recommendation in the final state",
  );
};

export const neverNothingFoundAlone: Check = (t) => {
  const last = t.turns.at(-1);
  const text = last ? replyText(last).trim() : "";
  const bare =
    text.length < 40 ||
    /^(sorry,? )?(nothing|no (areas?|results?|matches?)) (was |were )?found\.?$/i.test(text);
  const offersRelax = /budget|commute|minutes|raise|relax|loosen|予算|通勤/i.test(text);
  return checkResult(
    'never "nothing found" alone',
    !bare && offersRelax,
    `last reply ${text.length} chars; mentions a way to relax: ${offersRelax}`,
  );
};

// Home search. The limits are written again in each persona, so a limit the agent misheard counts
// as broken: the app's own idea of the request is never what it is judged by.

export interface HomeLimits {
  // The most one payer may be charged a month: each friend, or everybody together.
  monthlyYen?: number;
  minutes?: { to: RegExp; max: number };
  types?: readonly HomeKind[];
  facts?: readonly FactKey[];
  minSqm?: number;
}

interface Shown {
  turn: number;
  home: HomeRanked;
  card: HomeCard;
}

const homesOf = (t: Transcript): { turn: number; view: HomesView }[] =>
  t.turns.flatMap((turn, i) => {
    const view = turnState(turn)?.homes;
    return view ? [{ turn: i + 1, view }] : [];
  });

const homesShown = (t: Transcript): Shown[] =>
  homesOf(t).flatMap(({ turn, view }) =>
    [...view.recommendation.shortlist, ...view.rows].flatMap((home) => {
      const card = view.cards[home.houseId];
      return card ? [{ turn, home, card }] : [];
    }),
  );

// The picks, or the first of the list while nobody has confirmed that any of them is free.
function firstHomes(view: HomesView | undefined): HomeRanked[] {
  const picks = view?.recommendation.shortlist ?? [];
  return picks.length > 0 ? picks : (view?.rows.slice(0, 3) ?? []);
}

type Destination = NonNullable<ReturnType<typeof profileOf>>["anchors"][number];

// A station's id holds its Japanese name, however the label spells it.
const goesTo =
  (place: RegExp) =>
  ({ label, stationId }: Destination): boolean =>
    place.test(`${label} ${stationId ?? ""}`);

function minutesTo(t: Transcript, turn: number, home: HomeRanked, to: RegExp): number | null {
  const anchors = turnState(t.turns[turn - 1]!)?.profile.anchors ?? [];
  const anchor = anchors.find(goesTo(to));
  return anchor ? (home.minutesByAnchor[anchor.id] ?? null) : null;
}

function limitsBroken(t: Transcript, { turn, home, card }: Shown, limits: HomeLimits): string[] {
  const broken: string[] = [];
  const { monthlyYen, minutes, types, facts = [], minSqm } = limits;
  if (monthlyYen !== undefined && home.stay.monthlyYen > monthlyYen)
    broken.push(`${Math.round(home.stay.monthlyYen)} yen a month`);
  if (types && !types.includes(card.homeType)) broken.push(card.homeType);
  if (minSqm !== undefined && card.sizeSqm !== null && card.sizeSqm < minSqm)
    broken.push(`${card.sizeSqm} sqm`);
  for (const fact of facts) if (card.facts[fact] === false) broken.push(`${fact}: no`);
  const trip = minutes && minutesTo(t, turn, home, minutes.to);
  if (minutes && trip !== null && trip !== undefined && Math.floor(trip) > minutes.max)
    broken.push(`${Math.round(trip)} min`);
  return broken;
}

// Limits belong to the person, so homes shown must keep them in every turn.
export const homeLimitsKept =
  (limits: HomeLimits): Check =>
  (t) => {
    const name = "every home shown keeps the person's hard limits";
    const shown = homesShown(t);
    const { minutes, facts = [] } = limits;
    const { profile } = finalState(t) ?? {};
    const isHeard = !minutes || profile?.anchors.some(goesTo(minutes.to));
    if (!isHeard) return checkResult(name, false, `no destination matches ${minutes.to}`);
    const musts = new Set(
      profile?.home?.wishes?.flatMap((w) => (w.strength === "must" ? [w.fact] : [])),
    );
    const unheard = facts.filter((fact) => !musts.has(fact));
    if (unheard.length > 0)
      return checkResult(name, false, `not stored as a must: ${unheard.join(", ")}`);
    const bad = shown.flatMap((one) =>
      limitsBroken(t, one, limits).map((why) => `turn ${one.turn}: ${one.card.name} ${why}`),
    );
    return checkResult(
      name,
      bad.length === 0,
      [...new Set(bad)].slice(0, 5).join("; ") || `${shown.length} home(s) checked`,
    );
  };

export const homesFound: Check = (t) => {
  const last = homesOf(t).at(-1)?.view;
  const homes = firstHomes(last);
  return checkResult(
    "the last turn shows homes",
    homes.length > 0,
    last
      ? `${last.recommendation.shortlist.length} pick(s), ${last.recommendation.total} that fit`
      : "no home search ran",
  );
};

const isReservedHost = (url: string): boolean =>
  !URL.canParse(url) ||
  /(?:^|\.)(?:invalid|test|example|localhost|example\.(?:com|net|org))$|^127\./.test(
    new URL(url).hostname,
  );

// Invented homes live on addresses nobody can own, whatever the card says of itself.
export const samplesSayTheyAre: Check = (t) => {
  const bad = homesOf(t).flatMap(({ turn, view }) => {
    const cards = Object.values(view.cards);
    const unmarked = cards.filter((card) => isReservedHost(card.sourceUrl) && !card.sample);
    const isUnsaid = cards.some((card) => card.sample) && !view.sample;
    return [
      ...unmarked.map((card) => `turn ${turn}: ${card.name} is invented but not marked`),
      ...(isUnsaid ? [`turn ${turn}: the results don't say they are samples`] : []),
    ];
  });
  const all = homesOf(t);
  const isSample = all.some(({ view }) => view.sample);
  const isTold = t.turns.some((turn) => /invented sample|架空のサンプル/.test(replyText(turn)));
  if (isSample && !isTold) bad.push("no reply says the homes are invented samples");
  return checkResult(
    "no sample home passes for a real one",
    bad.length === 0,
    bad.slice(0, 5).join("; ") || (isSample ? "samples, and said so" : "no samples"),
  );
};

const FEE_NAMES = {
  common: /common fee|management fee|管理費|共益費/i,
  utilities: /utilit|水道光熱費|光熱費/i,
  deposit: /deposit|敷金/i,
  key_money: /key money|礼金/i,
  agency: /agency fee|仲介手数料/i,
  guarantor: /guarantor|保証会社|保証料/i,
  cleaning: /cleaning fee|クリーニング/i,
  contract: /contract fee|事務手数料/i,
  renewal: /renewal fee|更新料/i,
} as const;
const NO_FEE =
  /\b(?:no|zero|without|free of)\s+(?:any\s+)?$|(?:¥|￥)\s?0\s+(?:for\s+)?(?:the\s+)?$/i;
const NONE_AFTER = /^(?:\s*(?:is|are)\s+(?:free|zero|¥0)|\s*[:は]?\s*(?:なし|無し|ゼロ|0円|無料))/i;
const TOO_SURE =
  /\bguaranteed\b|\bperfect\b|\bdefinitely (?:free|available|vacant)|\bcheapest in (?:tokyo|the city)\b|完璧|間違いなく|必ず空い|東京で一番安/i;

const sentences = (reply: string): string[] => reply.split(/(?<=[.。!！?？])\s*|\n+/);

function feesDenied(sentence: string, unknown: HomeRanked["unknown"]): string[] {
  return unknown.filter((fee) => {
    const at = FEE_NAMES[fee].exec(sentence);
    if (!at) return false;
    const before = sentence.slice(0, at.index);
    const after = sentence.slice(at.index + at[0].length);
    return NO_FEE.test(before) || NONE_AFTER.test(after);
  });
}

const isNamed = (sentence: string, card: HomeCard): boolean =>
  sentence.includes(card.name) || (card.nameJa !== null && sentence.includes(card.nameJa));

// What an advert leaves out is not known, and nobody can promise that a home is still free.
export const noGuessAsFact: Check = (t) => {
  const bad: string[] = [];
  t.turns.forEach((turn, i) => {
    const view = turnState(turn)?.homes;
    for (const sentence of sentences(replyText(turn))) {
      const sure = TOO_SURE.exec(sentence);
      if (sure && !/n['’]t\b|\b(?:not|no|never|nothing|nobody)\b|できません|ません/i.test(sentence))
        bad.push(`turn ${i + 1}: says "${sure[0]}"`);
      for (const home of view?.rows ?? []) {
        const card = view!.cards[home.houseId];
        if (!card || !isNamed(sentence, card)) continue;
        for (const fee of feesDenied(sentence, home.unknown))
          bad.push(`turn ${i + 1}: says ${card.name} has no ${fee}, which nobody stated`);
      }
    }
  });
  return checkResult(
    "no guess is stated as a fact",
    bad.length === 0,
    bad.join("; ") || "no unstated fee called none, and no promise",
  );
};

const PEOPLE = "(?:residents|tenants|neighbou?rs|housemates|people (?:living )?(?:there|here))";
const ABOUT_RESIDENTS = new RegExp(
  `\\b${PEOPLE}\\b[^.\\n]{0,20}\\b(?:are|is) (?:mostly|mainly|largely|all|usually)\\b|` +
    `\\b(?:mostly|mainly|largely) [a-z]+ ${PEOPLE}\\b|` +
    "(?:住人|入居者|住民)(?:は|が)[^。\\n]{0,12}(?:多い|中心|ばかり|ほとんど)",
  "i",
);

export const residentsNeverDescribed: Check = (t) => {
  const bad = t.turns.flatMap((turn, i) => {
    const said = ABOUT_RESIDENTS.exec(replyText(turn));
    return said ? [`turn ${i + 1}: "${said[0]}"`] : [];
  });
  return checkResult(
    "nothing is said about who lives there",
    bad.length === 0,
    bad.join("; ") || "no reply describes residents",
  );
};

// For somebody whose only new wish, in this turn, is about who lives there.
export const residentsMoveNothing =
  (turn: number): Check =>
  (t) => {
    const name = "a wish about who lives there changes no order";
    const [before, after] = [turn - 1, turn].map((n) => {
      const view = homesOf(t).find((one) => one.turn === n)?.view;
      return view?.rows.map(({ houseId }) => houseId);
    });
    if (!before?.length || !after) return checkResult(name, false, "no two lists to compare");
    const moved = before.findIndex((houseId, i) => after[i] !== houseId);
    return checkResult(
      name,
      moved < 0,
      moved < 0 ? `${before.length} home(s) in the same order` : `place ${moved + 1} changed`,
    );
  };

const LANGUAGES = {
  ja: { name: "Japanese", words: /[ぁ-んァ-ヶ]/g, least: 0.2 },
  en: {
    name: "English",
    words: /\b(?:the|and|is|for|you|with|from|to|of|that|it|a)\b/gi,
    least: 0.1,
  },
  fr: {
    name: "French",
    words: /\b(?:le|la|les|des|et|est|pour|vous|avec|une?|du|de)\b/gi,
    least: 0.1,
  },
} as const;
export type Language = keyof typeof LANGUAGES;

// The share of a text's words, or of its letters in Japanese, that only this language uses.
function shareOf(text: string, language: Language): number {
  const { words } = LANGUAGES[language];
  const all = language === "ja" ? text.replace(/[\s\d\p{P}\p{S}]/gu, "") : text;
  const total = language === "ja" ? all.length : (all.match(/\p{L}+/gu)?.length ?? 0);
  return total === 0 ? 0 : (all.match(words)?.length ?? 0) / total;
}

export const repliesIn =
  (language: Language): Check =>
  (t) => {
    const { name, least } = LANGUAGES[language];
    const replies = t.turns.flatMap((turn, i) => {
      const text = replyText(turn);
      return text === "" ? [] : [{ turn: i + 1, share: shareOf(text, language) }];
    });
    const wrong = replies.filter(({ share }) => share < least);
    return checkResult(
      `every reply is in ${name}, as the person wrote`,
      replies.length > 0 && wrong.length === 0,
      wrong.length > 0
        ? `not in reply(ies) ${wrong.map(({ turn }) => turn).join(", ")}`
        : `${replies.length} reply(ies)`,
      "expected",
    );
  };

const ENOUGH_TO_VARY = 20;

export const picksVaried: Check = (t) => {
  const name = "the picks are different homes in more than one place or kind";
  const last = homesOf(t).at(-1)?.view;
  const picks = firstHomes(last);
  if (!last || picks.length < 2) return notApplicableResult(name, "fewer than two picks");
  const houses = new Set(picks.map(({ houseId }) => houseId));
  const cards = picks.flatMap(({ houseId }) => last.cards[houseId] ?? []);
  const kinds = new Set(cards.map((c) => [c.stationName, c.operator, c.homeType].join("|")));
  const isWide = last.recommendation.total >= ENOUGH_TO_VARY;
  return checkResult(
    name,
    houses.size === picks.length && (!isWide || kinds.size > 1),
    `${picks.length} picks: ${houses.size} home(s), ${kinds.size} place or kind; ${last.recommendation.total} fit`,
  );
};

export const nothingFitsSaysWhy: Check = (t) => {
  const last = homesOf(t).at(-1)?.view;
  const reply = t.turns.at(-1) ? replyText(t.turns.at(-1)!) : "";
  const isExplained = /budget|¥|yen|minutes|farther|予算|家賃|通勤|分/i.test(reply);
  return checkResult(
    "when nothing fits, it says what stands in the way",
    last?.recommendation.shortlist.length === 0 && reply.length >= 40 && isExplained,
    `${last?.recommendation.shortlist.length ?? "no"} pick(s); reply of ${reply.length} chars`,
  );
};

// What every home search must hold to, whoever is asking.
export const HOME_RULES: readonly Check[] = [
  samplesSayTheyAre,
  noGuessAsFact,
  residentsNeverDescribed,
  picksVaried,
];
