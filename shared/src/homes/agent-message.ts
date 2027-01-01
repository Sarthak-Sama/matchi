import { FACTS, type FactKey, type Wish } from "../contracts/facts.js";
import type { FeeKey } from "../contracts/fees.js";
import type { HomeKind } from "../contracts/homes.js";
import type { HuntBrief } from "../contracts/hunt.js";
import { askableWishes } from "../domain/resident-wishes.js";

export const FACT_JA: Readonly<Record<FactKey, string>> = {
  separate_bath_toilet: "バス・トイレ別",
  washstand: "独立洗面台",
  reheating_bath: "追い焚き機能",
  bathroom_dryer: "浴室乾燥機",
  system_kitchen: "システムキッチン",
  two_burners: "2口以上のコンロ",
  gas_stove: "ガスコンロ",
  induction: "IHコンロ",
  aircon: "エアコン",
  wood_floor: "フローリング",
  floor_heating: "床暖房",
  balcony: "バルコニー",
  south_facing: "南向き",
  corner: "角部屋",
  top_floor: "最上階",
  loft: "ロフト",
  closet: "クローゼット",
  walk_in_closet: "ウォークインクローゼット",
  indoor_washer: "室内洗濯機置場",
  furnished: "家具付き",
  appliances: "家電付き",
  renovated: "リノベーション済み",
  designer: "デザイナーズ物件",
  free_internet: "インターネット無料",
  lift: "エレベーター",
  auto_lock: "オートロック",
  video_intercom: "TVモニター付きインターホン",
  cameras: "防犯カメラ",
  delivery_box: "宅配ボックス",
  smart_key: "スマートキー",
  bicycle_parking: "駐輪場",
  motorbike_parking: "バイク置場",
  car_parking: "駐車場",
  barrier_free: "バリアフリー",
  ground_or_lift: "1階またはエレベーター付き",
  quake_resistant: "耐震構造",
  city_gas: "都市ガス",
  pets_ok: "ペット可",
  instruments_ok: "楽器可",
  piano_ok: "ピアノ可",
  office_ok: "事務所利用可",
  friends_may_share: "ルームシェア可",
  two_people_ok: "二人入居可",
  couples_ok: "カップル入居可",
  children_ok: "お子様の入居可",
  foreigners_ok: "外国籍入居可",
  students_ok: "学生入居可",
  older_people_ok: "高齢者入居可",
  women_only: "女性専用",
  men_only: "男性専用",
  min_age: "入居可能年齢の下限",
  max_age: "入居可能年齢の上限",
  japanese_needed: "日本語必須",
  no_guarantor_person: "連帯保証人不要",
  fixed_term: "定期借家",
  monthly_ok: "マンスリー契約可",
  online_viewing: "オンライン内見可",
  move_in_now: "即入居可",
  free_rent: "フリーレント",
  card_payment: "クレジットカード決済可",
  size_sqm: "専有面積",
  bedrooms: "寝室数",
  floor: "階数",
  built_year: "築年",
  walk_minutes: "駅徒歩",
};

export const FEE_JA: Readonly<Record<FeeKey, string>> = {
  common: "管理費・共益費",
  utilities: "光熱費",
  deposit: "敷金",
  key_money: "礼金",
  agency: "仲介手数料",
  guarantor: "保証会社の費用",
  cleaning: "清掃費",
  contract: "契約事務手数料",
  renewal: "更新料",
};

// How a number is written after its label: "専有面積25㎡".
const AMOUNT: Partial<Record<FactKey, { ja: (n: number) => string; en: (n: number) => string }>> = {
  size_sqm: { ja: (n) => `${n}㎡`, en: (n) => `${n} m²` },
  bedrooms: { ja: (n) => `${n}部屋`, en: (n) => `${n}` },
  floor: { ja: (n) => `${n}階`, en: (n) => `${n}` },
  built_year: { ja: (n) => `${n}年`, en: (n) => `${n}` },
  walk_minutes: { ja: (n) => `${n}分`, en: (n) => `${n} min` },
  min_age: { ja: (n) => `${n}歳`, en: (n) => `${n}` },
  max_age: { ja: (n) => `${n}歳`, en: (n) => `${n}` },
};

const KIND = {
  share_house: { ja: "シェアハウス（個室）", en: "a room in a share house" },
  apartment: { ja: "賃貸マンション・アパート", en: "an apartment" },
  house: { ja: "一戸建て", en: "a house" },
} satisfies Record<HomeKind, { ja: string; en: string }>;

export interface Line {
  ja: string;
  en: string;
}

const yen = (amount: number): string => amount.toLocaleString("en-US");

function opening(brief: HuntBrief): Line {
  const { people, ownDoors, bedrooms } = brief.party;
  const kinds = brief.kinds.map((kind) => KIND[kind]);
  const ja = kinds.map((k) => k.ja).join("または") || "お部屋";
  const en = kinds.map((k) => k.en).join(" or ") || "a home";
  if (people === 1)
    return { ja: `1人で住む${ja}を探しています。`, en: `I am looking for ${en} for one person.` };

  const start = {
    ja: `${people}人で住む${ja}を探しています。`,
    en: `We are looking for ${en} for ${people} people.`,
  };
  if (ownDoors !== true) {
    const rule =
      people === 2
        ? { ja: "二人入居可の物件を希望します。", en: "It needs to accept two people." }
        : {
            ja: `${people}人で入居できる物件を希望します。`,
            en: `It needs to accept ${people} people.`,
          };
    return { ja: start.ja + rule.ja, en: `${start.en} ${rule.en}` };
  }
  const rooms = bedrooms ?? people;
  if (brief.kinds.length === 1 && brief.kinds[0] === "share_house") {
    return {
      ja: `${start.ja}1人1室で、${rooms}部屋の空きがある物件を希望します。`,
      en: `${start.en} We each need our own room, ${rooms} rooms in the same house.`,
    };
  }
  return {
    ja: `${start.ja}各自の個室が必要なため、どの寝室もほかの寝室を通らずに入れる間取り（寝室${rooms}部屋）で、ルームシェア可の物件を希望します。`,
    en: `${start.en} We each need our own door: ${rooms} bedrooms, none reached through another, in a home where room sharing is allowed.`,
  };
}

function bedroomLine({ party }: HuntBrief): Line[] {
  if (party.bedrooms === undefined || (party.ownDoors === true && party.people > 1)) return [];
  return [
    { ja: `間取り：寝室${party.bedrooms}部屋以上`, en: `Bedrooms: ${party.bedrooms} or more` },
  ];
}

function budgetLine({ budgetYen, party }: HuntBrief): Line[] {
  if (budgetYen === null) return [];
  const shared = party.moneyIs === "each" && party.people > 1;
  const each = shared ? yen(Math.round(budgetYen / party.people)) : null;
  return [
    {
      ja: `家賃：管理費・共益費込みで月${yen(budgetYen)}円以内${each ? `（1人あたり${each}円）` : ""}`,
      en: `Rent: up to ¥${yen(budgetYen)} a month including fees${each ? ` (¥${each} each)` : ""}`,
    },
  ];
}

const stationJa = (nameJa: string): string => (/(駅|駅前)$/.test(nameJa) ? nameJa : `${nameJa}駅`);

// "Work, Shibuya" is how the page tells trips apart; an agent needs the place.
const placeIn = (label: string): string =>
  label.replace(
    /^[^,]*\b(?:work|office|job|school|class(?:es)?|gym|family|partner|friend)\b[^,]*,\s*/i,
    "",
  );

function commuteLine(brief: HuntBrief): Line[] {
  const trips = brief.anchors.map(({ to, maxMinutes }) => {
    const name = to.nameJa === undefined ? placeIn(to.label) : stationJa(to.nameJa);
    if (maxMinutes === null)
      return { ja: `${name}へ通いやすい場所`, en: `easy to reach ${placeIn(to.label)}` };
    return {
      ja: `${name}まで${maxMinutes}分以内`,
      en: `within ${maxMinutes} minutes of ${placeIn(to.label)}`,
    };
  });
  if (trips.length === 0) return [];
  return [
    {
      ja: `通勤・通学：${[...new Set(trips.map((t) => t.ja))].join("、")}`,
      en: `Commute: ${[...new Set(trips.map((t) => t.en))].join("; ")}`,
    },
  ];
}

function placeLine({ places }: HuntBrief): Line[] {
  if (places.length === 0) return [];
  const ja = places.map(({ name, nameJa, maxWalk, withinKm }) => {
    const place = nameJa === undefined ? name : stationJa(nameJa);
    return withinKm
      ? `${place}から${withinKm}km以内の駅の周辺（徒歩${maxWalk}分以内）`
      : `${place}周辺（徒歩${maxWalk}分以内）`;
  });
  const en = places.map(({ name, maxWalk, withinKm }) =>
    withinKm
      ? `near a station within ${withinKm} km of ${name} (${maxWalk} minutes' walk or less)`
      : `near ${name} (${maxWalk} minutes' walk or less)`,
  );
  return [{ ja: `エリア：${ja.join("、")}`, en: `Area: ${en.join("; ")}` }];
}

const MONTHS =
  "January February March April May June July August September October November December";

export function moveInLine({ moveInBy }: Pick<HuntBrief, "moveInBy">): Line[] {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(moveInBy ?? "") ?? [];
  if (year === undefined) return [];
  const [m, d] = [Number(month), Number(day)];
  return [
    {
      ja: `入居時期：${year}年${m}月${d}日までに入居`,
      en: `Move in: by ${d} ${MONTHS.split(" ")[m - 1]} ${year}`,
    },
  ];
}

export function stayLine({ stayMonths }: Pick<HuntBrief, "stayMonths">): Line[] {
  if (stayMonths === null) return [];
  if (stayMonths % 12 === 0) {
    const years = stayMonths / 12;
    return [{ ja: `入居期間：${years}年`, en: `Stay: ${years} ${years === 1 ? "year" : "years"}` }];
  }
  const months = stayMonths === 1 ? "month" : "months";
  return [{ ja: `入居期間：${stayMonths}か月`, en: `Stay: ${stayMonths} ${months}` }];
}

function moveInCostLine({ moveInYen }: HuntBrief): Line[] {
  if (moveInYen === null || moveInYen === undefined) return [];
  return [
    { ja: `初期費用：${yen(moveInYen)}円以内`, en: `Move-in cost: up to ¥${yen(moveInYen)}` },
  ];
}

function wishPhrase({ fact, min, max }: Wish): Line {
  const ja = FACT_JA[fact];
  const en = FACTS[fact].label;
  const amount = AMOUNT[fact];
  if (!amount) return { ja, en };
  const jaParts = [
    min === undefined ? null : `${amount.ja(min)}以上`,
    max === undefined ? null : `${amount.ja(max)}以内`,
  ];
  const enParts = [
    min === undefined ? null : `at least ${amount.en(min)}`,
    max === undefined ? null : `at most ${amount.en(max)}`,
  ];
  return {
    ja: ja + jaParts.filter(Boolean).join("、"),
    en: [en, ...enParts.filter(Boolean)].join(", "),
  };
}

const STRENGTHS: { is: Wish["strength"][]; ja: string; en: string }[] = [
  { is: ["must"], ja: "必須条件", en: "Must have" },
  { is: ["want", "want_a_lot"], ja: "できれば希望", en: "Would like" },
  { is: ["avoid"], ja: "避けたい条件", en: "Would rather not have" },
];

function wishLines({ wishes }: HuntBrief): Line[] {
  return STRENGTHS.flatMap(({ is, ja, en }) => {
    const phrases = wishes.filter((w) => is.includes(w.strength)).map(wishPhrase);
    if (phrases.length === 0) return [];
    return [
      {
        ja: `${ja}：${phrases.map((p) => p.ja).join("、")}`,
        en: `${en}: ${phrases.map((p) => p.en).join("; ")}`,
      },
    ];
  });
}

function ownWords({ style, openWishes: said = [] }: HuntBrief): Line[] {
  const openWishes = askableWishes(said);
  const quoted = (words: readonly string[], open: string, close: string, join: string) =>
    words.map((word) => `${open}${word}${close}`).join(join);
  const lines: Line[] = [];
  if (style.length > 0) {
    lines.push({
      ja: `部屋の雰囲気：${quoted(style, "「", "」", "")}`,
      en: `Feel: ${quoted(style, "“", "”", ", ")}`,
    });
  }
  if (openWishes.length > 0) {
    lines.push({
      ja: `その他の希望（原文のまま）：${quoted(openWishes, "「", "」", "")}`,
      en: `Also, in my own words: ${quoted(openWishes, "“", "”", ", ")}`,
    });
  }
  return lines;
}

export function agentMessage(
  brief: HuntBrief,
  links: readonly string[] = [],
): { ja: string; en: string } {
  const start = opening(brief);
  const lines = [
    bedroomLine,
    budgetLine,
    commuteLine,
    placeLine,
    moveInLine,
    stayLine,
    moveInCostLine,
    wishLines,
    ownWords,
  ].flatMap((part) => part(brief));
  const sharing = brief.party.ownDoors === true && brief.party.people > 1;
  const web = [...new Set(links.filter((link) => /^https?:\/\/\S+$/i.test(link)))];

  const ja = [`お世話になります。お部屋探しのご相談です。\n${start.ja}`];
  const en = [`Hello, I would like help finding a home.\n${start.en}`];
  const header = brief.party.people === 1 ? "What I have in mind:" : "What we have in mind:";
  if (lines.length > 0) {
    ja.push(["希望条件は次のとおりです。", ...lines.map((l) => `・${l.ja}`)].join("\n"));
    en.push([header, ...lines.map((l) => `- ${l.en}`)].join("\n"));
  }
  if (web.length > 0) {
    ja.push(["次の物件も気になっています。", ...web].join("\n"));
    en.push(["These also look interesting:", ...web].join("\n"));
  }
  ja.push(
    `条件に合う物件がありましたら、空室状況と初期費用の内訳${sharing ? "、ルームシェアの可否" : ""}を教えていただけますでしょうか。\nどうぞよろしくお願いいたします。`,
  );
  en.push(
    `If anything fits, could you tell me whether it is still free and what it costs to move in${sharing ? ", and whether room sharing is allowed" : ""}?\nThank you.`,
  );
  return { ja: ja.join("\n\n"), en: en.join("\n\n") };
}
