// The message to whoever rents a home out, and what to look at on a visit. No model writes any of
// it: every word is a fixed phrase, a stored fact about the home, or something the person said for
// the search. Whatever an advert states is never asked.
import {
  askableWishes,
  DEFAULT_TERM_MONTHS,
  FACT_JA,
  FACTS,
  FEE_JA,
  FEE_KEYS,
  moveInLine,
  stayLine,
  type FactKey,
  type FeeKey,
  type HomeDetail,
  type HomeInquiry,
  type Line,
  type Party,
  type Profile,
} from "@tokyo/shared";

import { FEE_WORDS, factLabel, tidyName } from "../agent/tool-format-homes.js";

export type KnownHome = Omit<HomeDetail, "minutesByAnchor" | "inquiry" | "checklist">;

// Asking about any of these one by one would hint at who is asking.
const WHO_MAY_LIVE_THERE: ReadonlySet<FactKey> = new Set<FactKey>([
  "foreigners_ok",
  "students_ok",
  "older_people_ok",
  "women_only",
  "men_only",
  "min_age",
  "max_age",
  "japanese_needed",
]);
const HOW_MANY: ReadonlySet<FactKey> = new Set<FactKey>([
  "two_people_ok",
  "couples_ok",
  "friends_may_share",
]);

// Words that say who the person is or what they do, which nobody asked them to tell an agent.
const ABOUT_THEM: readonly RegExp[] = [
  /\b(i['’]?m|i am|we['’]?re|we are|i work|we work|i study|we study)\b/,
  /\b(my|our|his|her|their) (job|work|office|company|employer|boss|visa|age|school|university|college|studies|income|salary|savings|nationality|country|passport|health|condition|disability|illness|pregnancy|partner|husband|wife|boyfriend|girlfriend)\b/,
  /\b(visas?|passports?|nationality|citizens?|expats?|salary|income|unemployed|freelanc\w*|self-employed|students?|interns?|retired|pregnant|disab\w+|years? old|y\/?o|night shifts?|shift work\w*)\b/,
  /\b(nurse|doctor|engineer|programmer|developer|teacher|lawyer|chef|consultant|researcher|professor|accountant|banker|musician|artist|hostess)s?\b/,
  /ビザ|在留|国籍|年収|収入|職業|仕事|勤務|勤め|会社|学生|歳|才|無職|病気|障害|妊娠|夜勤|看護|医師|教師|エンジニア/,
];

const saysWhoTheyAre = (wish: string): boolean => {
  const text = wish.normalize("NFKC").toLowerCase();
  return ABOUT_THEM.some((words) => words.test(text));
};

// A date that has passed since they said it would only confuse whoever reads the message.
function moveInBy(profile: Profile): string | null {
  const by = profile.home?.moveInBy ?? null;
  return by !== null && by >= new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" })
    ? by
    : null;
}

const people = (party: Party | undefined): number => party?.people ?? 1;
const yen = (amount: number): string => amount.toLocaleString("en-US");
const line = (ja: string, en: string): Line => ({ ja, en });

// What the card knows of a fact, wherever it is kept.
function statedOf({ card }: KnownHome, fact: FactKey): boolean | number | null {
  const fields: Partial<Record<FactKey, number | null>> = {
    size_sqm: card.sizeSqm,
    floor: card.floor,
    built_year: card.yearBuilt,
    walk_minutes: card.walkMinutes,
  };
  return card.facts[fact] ?? fields[fact] ?? null;
}

// What they asked for and no advert settles. For friends in several rooms, a fact one room is
// silent on counts as open.
function openFacts(home: KnownHome, profile: Profile): FactKey[] {
  const silent = new Set(home.ranked?.wishes.filter((w) => w.met === null).map((w) => w.fact));
  const facts = (profile.home?.wishes ?? []).map((wish) => wish.fact);
  const isGroup = (home.ranked?.roomIds.length ?? 1) > 1;
  return [...new Set(facts)].filter(
    (fact) => statedOf(home, fact) === null || (isGroup && silent.has(fact)),
  );
}

function openFees(home: KnownHome, profile: Profile): FeeKey[] {
  const { card, fees, ranked, terms } = home;
  const months = profile.home?.stayMonths;
  const isRenewed = months !== undefined && months > (terms.termMonths ?? DEFAULT_TERM_MONTHS);
  const unknown = ranked
    ? ranked.stay.unknown
    : FEE_KEYS.filter((fee) => fees[fee].state === "unknown" && (fee !== "renewal" || isRenewed));
  // In a flat the utilities are paid to someone else.
  return unknown.filter((fee) => fee !== "utilities" || card.homeType === "share_house");
}

function askAboutRooms({ card, ranked }: KnownHome): Line {
  const rooms = ranked?.roomIds.length ?? 1;
  if (card.status === "just_closed") {
    return line(
      "募集が終了しているようですが、次に空く予定はありますか。",
      "It looks like it is no longer open. Do you know when it will be free again?",
    );
  }
  if (rooms > 1) {
    return line(
      `現在も${rooms}部屋の空きがありますか。`,
      `Are ${rooms} rooms in the house still free?`,
    );
  }
  return line("現在も募集中でしょうか。", "Is it still available?");
}

function askAboutDates({ card, terms }: KnownHome, profile: Profile): Line[] {
  if (card.status === "just_closed") return [];
  const asks = [
    line("内見できる日時の候補を教えてください。", "Which days and times could I view it?"),
  ];
  const isDateKnown = terms.availableFrom !== null || card.facts.move_in_now === true;
  if (!isDateKnown) {
    asks.push(
      moveInBy(profile)
        ? line("上記の時期までに入居できますか。", "Could I move in by the date above?")
        : line("いつから入居できますか。", "From when could I move in?"),
    );
  }
  return asks;
}

// Shorter than this, a flat's lease often charges for leaving early.
const FULL_LEASE_MONTHS = 24;

function askAboutStay({ card, terms }: KnownHome, profile: Profile): Line[] {
  const months = profile.home?.stayMonths;
  if (months === undefined) return [];
  const { minMonths, maxMonths, termMonths } = terms;
  const isLongEnough =
    card.facts.fixed_term === false || (maxMonths ?? 0) >= months || (termMonths ?? 0) >= months;
  const isShortEnough = minMonths !== null && minMonths <= months;
  const asks: Line[] = [];
  if (!isLongEnough) {
    asks.push(line("上記の期間、契約できますか。", "Can the contract cover the stay above?"));
  }
  if (card.homeType !== "share_house" && months < FULL_LEASE_MONTHS && !isShortEnough) {
    asks.push(
      line(
        "短期解約の違約金がある場合は、条件を教えてください。",
        "Is there a charge for leaving early, and until when does it apply?",
      ),
    );
  }
  return asks;
}

function askAboutParty(home: KnownHome, profile: Profile): Line[] {
  const { card, ranked } = home;
  const party = profile.home?.party;
  const count = people(party);
  if (count === 1 || (card.homeType === "share_house" && (ranked?.roomIds.length ?? 1) > 1))
    return [];
  const { two_people_ok, couples_ok, friends_may_share } = card.facts;
  if (party?.ownDoors) {
    const asks: Line[] = [];
    if (friends_may_share === undefined) {
      asks.push(
        line(
          `${count}人でのルームシェアは可能ですか。`,
          `May ${count} people share it as friends?`,
        ),
      );
    }
    if (ranked?.asks.includes("own_doors")) {
      asks.push(
        line(
          "どの寝室にも、ほかの寝室を通らずに入れますか。",
          "Can each bedroom be reached without crossing another?",
        ),
      );
    }
    return asks;
  }
  const isSettled = count === 2 && (two_people_ok ?? couples_ok) !== undefined;
  if (isSettled) return [];
  return [line(`${count}人での入居は可能ですか。`, `May ${count} people live there?`)];
}

function askAboutFacts(home: KnownHome, profile: Profile): Line[] {
  const open = openFacts(home, profile);
  const asks: Line[] = [];
  const ask = (facts: readonly FactKey[], ja: string, en: string): void => {
    if (facts.length === 0) return;
    const names = facts.map((fact) => FACT_JA[fact]).join("、");
    asks.push(line(`${ja}：${names}`, `${en}: ${facts.map(factLabel).join(", ")}`));
  };
  const plain = open.filter((fact) => !WHO_MAY_LIVE_THERE.has(fact) && !HOW_MANY.has(fact));
  const isNumber = (fact: FactKey): boolean => FACTS[fact].kind === "number";
  ask(
    plain.filter((fact) => !isNumber(fact)),
    "次の項目に当てはまるか教えてください",
    "Please tell me which of these apply",
  );
  ask(plain.filter(isNumber), "次の数字を教えてください", "Please tell me these figures");
  if (open.some((fact) => WHO_MAY_LIVE_THERE.has(fact))) {
    asks.push(
      line(
        "入居者についての条件（年齢、性別、国籍、職業、言語など）があれば教えてください。",
        "Are there any conditions on who may live there (age, gender, nationality, job, language and so on)?",
      ),
    );
  }
  return asks;
}

function askAboutFees(home: KnownHome, profile: Profile): Line[] {
  const fees = openFees(home, profile);
  if (fees.length === 0) return [];
  return [
    line(
      `次の費用の金額を教えてください（不要な場合はその旨もお願いします）：${fees.map((fee) => FEE_JA[fee]).join("、")}`,
      `How much are these, or are they not charged: ${fees.map((fee) => FEE_WORDS[fee]).join(", ")}?`,
    ),
  ];
}

function splitWishes(profile: Profile): { quoted: string[]; leftOut: string[] } {
  const said = profile.home?.openWishes ?? [];
  const quoted = askableWishes(said).filter((wish) => !saysWhoTheyAre(wish));
  return { quoted, leftOut: [...new Set(said)].filter((wish) => !quoted.includes(wish)) };
}

function askAboutWishes(quoted: readonly string[]): Line[] {
  if (quoted.length === 0) return [];
  return [
    line(
      `次の希望に合うか教えてください（原文のまま）：${quoted.map((wish) => `「${wish}」`).join("")}`,
      `Does it suit these wishes, in my own words: ${quoted.map((wish) => `“${wish}”`).join(", ")}?`,
    ),
  ];
}

// An advert can put anything in a room's label, so only something like "203" or "A-2号室" passes.
const ROOM_LABEL = /^(?=.*\p{N})[\p{L}\p{N} -]{1,12}$/u;

function whichHome({ card, ranked, rooms }: KnownHome): Line {
  const ids = ranked?.roomIds ?? [card.roomId];
  const wanted = rooms.filter((room) => ids.includes(room.roomId));
  const labels = wanted.flatMap(({ label }) => (label && ROOM_LABEL.test(label) ? [label] : []));
  const rent = wanted.length === 1 ? wanted[0]!.rentYen : null;
  const ja = [`物件：${tidyName(card.nameJa ?? card.name)}`];
  const en = [`Home: ${tidyName(card.name)}`];
  if (labels.length > 0) {
    ja.push(`部屋：${labels.join("、")}`);
    en.push(`${labels.length > 1 ? "Rooms" : "Room"}: ${labels.join(", ")}`);
  }
  if (rent !== null) {
    ja.push(`家賃：${yen(rent)}円`);
    en.push(`Rent: ¥${yen(rent)}`);
  }
  if (/^https?:\/\//i.test(card.sourceUrl)) {
    ja.push(card.sourceUrl);
    en.push(card.sourceUrl);
  }
  return line(ja.join("\n"), en.join("\n"));
}

// Only what they said, and only what an answer depends on.
function whatTheyWant(profile: Profile): Line[] {
  const { home } = profile;
  const count = people(home?.party);
  return [
    ...(home?.party ? [line(`入居人数：${count}人`, `People: ${count}`)] : []),
    ...moveInLine({ moveInBy: moveInBy(profile) }),
    ...stayLine({ stayMonths: home?.stayMonths ?? null }),
  ];
}

export function inquiryFor(home: KnownHome, profile: Profile): HomeInquiry {
  const { quoted, leftOut } = splitWishes(profile);
  const isClosed = home.card.status === "just_closed";
  const asks = [
    askAboutRooms(home),
    ...askAboutDates(home, profile),
    ...askAboutParty(home, profile),
    ...askAboutStay(home, profile),
    ...askAboutFacts(home, profile),
    ...askAboutFees(home, profile),
    ...askAboutWishes(quoted),
  ];
  const which = whichHome(home);
  const wants = whatTheyWant(profile);
  const write = (key: keyof Line, words: Record<"hello" | "wants" | "asks" | "bye", string>) =>
    [
      words.hello,
      which[key],
      ...(wants.length > 0 ? [[words.wants, ...wants.map((w) => `・${w[key]}`)].join("\n")] : []),
      [words.asks, ...asks.map((ask, i) => `${i + 1}. ${ask[key]}`)].join("\n"),
      words.bye,
    ].join("\n\n");
  return {
    ja: write("ja", {
      hello: "お世話になります。\n次の物件についてお問い合わせいたします。",
      wants: "希望条件は次のとおりです。",
      asks: "お手数ですが、次の点を教えていただけますでしょうか。",
      bye: "どうぞよろしくお願いいたします。",
    }),
    en: write("en", {
      hello: `Hello,\nI am writing about ${isClosed ? "a home you had to rent" : "this home"}.`,
      wants: "What I am looking for:",
      asks: "Could you please tell me the following?",
      bye: "Thank you.",
    }),
    questions: asks.map((ask) => ask.en),
    leftOut,
  };
}

// The viewing

const SEEN_ON_A_VISIT: ReadonlySet<string> = new Set(["bath_kitchen", "room", "building"]);
const ROOMS_TO_SEE = [
  { type: "room", name: "main room" },
  { type: "kitchen", name: "kitchen" },
  { type: "bath", name: "bath" },
];
const HIGH_FLOOR = 3;
const TIGHT_ROOM_SQM = 7;
const OLD_QUAKE_RULES_UNTIL = 1981;

const listed = (names: readonly string[], word: "and" | "or"): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`;

function photoChecks({ card, photos }: KnownHome): string[] {
  const seen = new Set(photos.map((photo) => photo.roomType));
  // Photos nobody has sorted by room yet say nothing about what is missing.
  if (photos.some((photo) => photo.roomType === null)) return [];
  const missing = ROOMS_TO_SEE.filter(({ type }) => !seen.has(type)).map(({ name }) => name);
  if (missing.length === ROOMS_TO_SEE.length) {
    return card.hasInsidePhoto || seen.has("lounge")
      ? []
      : ["I’ve seen no photo of the inside, so look at every room, and take your own photos."];
  }
  if (missing.length === 0) return [];
  return [`No photo I’ve seen shows the ${listed(missing, "or")}. Look there first.`];
}

function buildingChecks(home: KnownHome, asked: ReadonlySet<FactKey>): string[] {
  const { floor, yearBuilt, facts } = home.card;
  const checks: string[] = [];
  const isAsked = asked.has("lift") || asked.has("ground_or_lift");
  if (floor !== null && floor >= HIGH_FLOOR && facts.lift !== true && !isAsked) {
    const lift = facts.lift === false ? "there is no lift" : "the advert doesn’t mention a lift";
    checks.push(`It’s on floor ${floor} and ${lift}. Try the stairs.`);
  }
  if (yearBuilt !== null && yearBuilt <= OLD_QUAKE_RULES_UNTIL && facts.quake_resistant !== true) {
    checks.push(
      `Built in ${yearBuilt}, around or before the stricter earthquake rules of June 1981. Ask if it has been strengthened.`,
    );
  }
  return checks;
}

export function checklistFor(home: KnownHome, profile: Profile): string[] {
  const { card, ranked } = home;
  const open = openFacts(home, profile);
  const visible = open.filter((fact) => SEEN_ON_A_VISIT.has(FACTS[fact].group));
  const checks: string[] = [];
  if (ranked?.gate === "bait") {
    checks.push("The rent is unusually low for what it is. Ask why before you go.");
  }
  if (visible.length > 0) {
    checks.push(
      `The advert doesn’t settle ${listed(visible.map(factLabel), "or")}. See for yourself.`,
    );
  }
  if (ranked?.asks.includes("own_doors")) {
    checks.push("Walk to each bedroom and see if you have to cross another one.");
  }
  checks.push(...photoChecks(home));
  const { quoted } = splitWishes(profile);
  if (quoted.length > 0) {
    checks.push(
      `See if it suits what you asked for: ${listed(
        quoted.map((w) => `“${w}”`),
        "and",
      )}.`,
    );
  }
  if (card.sizeSqm === null) checks.push("The advert gives no size. Bring a tape measure.");
  if (card.sizeSqm !== null && card.sizeSqm < TIGHT_ROOM_SQM) {
    checks.push(`It’s only ${card.sizeSqm} m². Measure whether your bed and bags would fit.`);
  }
  if (card.walkMinutes === null) {
    checks.push("The advert gives no walk to the station. Time it yourself.");
  }
  checks.push(...buildingChecks(home, new Set(open)));
  return checks;
}
