import { z } from "zod";

export type FactKind = "boolean" | "number";
export type FactGroup =
  "bath_kitchen" | "room" | "building" | "allowed" | "rule" | "contract" | "size";

interface FactDef {
  group: FactGroup;
  label: string;
  kind: FactKind;
  // An advert that says nothing usually means no. For some facts only a flat's does: one let with
  // furniture says so, while a share house takes it for granted.
  silenceMeansNo: boolean | "in_flats";
  yes: readonly string[];
  no: readonly string[];
}

const stated = (
  group: FactGroup,
  label: string,
  yes: readonly string[],
  no: readonly string[] = [],
): FactDef => ({ group, label, kind: "boolean", silenceMeansNo: false, yes, no });

const allowed = (label: string, yes: readonly string[], no: readonly string[]): FactDef => ({
  ...stated("allowed", label, yes, no),
  silenceMeansNo: true,
});

const saidOfFlats = (def: FactDef): FactDef => ({ ...def, silenceMeansNo: "in_flats" });

const amount = (label: string): FactDef => ({
  group: "size",
  label,
  kind: "number",
  silenceMeansNo: false,
  yes: [],
  no: [],
});

const ruleNumber = (label: string): FactDef => ({ ...amount(label), group: "rule" });

const FACT_DEFS = {
  separate_bath_toilet: stated(
    "bath_kitchen",
    "Separate bath and toilet",
    ["バストイレ別", "バス・トイレ別", "風呂トイレ別", "BT別", "separate bath", "separate toilet"],
    ["ユニットバス", "3点ユニット", "三点ユニット", "unit bath"],
  ),
  washstand: stated("bath_kitchen", "Separate washstand", [
    "独立洗面",
    "洗面所独立",
    "洗髪洗面化粧台",
    "洗面化粧台",
    "washstand",
  ]),
  reheating_bath: stated("bath_kitchen", "Reheating bath", [
    "追焚",
    "追い焚き",
    "追いだき",
    "reheating bath",
  ]),
  bathroom_dryer: stated("bath_kitchen", "Bathroom dryer", ["浴室乾燥", "bathroom dryer"]),
  system_kitchen: stated("bath_kitchen", "Fitted kitchen", ["システムキッチン", "system kitchen"]),
  two_burners: stated("bath_kitchen", "Two or more burners", [
    "2口コンロ",
    "二口コンロ",
    "コンロ2口",
    "コンロ二口",
    "3口コンロ",
    "三口コンロ",
    "コンロ3口",
    "two burners",
  ]),
  gas_stove: stated("bath_kitchen", "Gas stove", ["ガスコンロ", "ガスキッチン", "gas stove"]),
  induction: stated("bath_kitchen", "Induction stove", [
    "IHコンロ",
    "IHクッキングヒーター",
    "IHヒーター",
    "induction",
  ]),
  aircon: stated("room", "Air conditioner", [
    "エアコン",
    "air conditioner",
    "air-conditioner",
    "aircon",
  ]),
  wood_floor: stated("room", "Wood floor", ["フローリング", "wood floor", "wooden floor"]),
  floor_heating: stated("room", "Floor heating", ["床暖房", "floor heating"]),
  balcony: stated(
    "room",
    "Balcony",
    ["バルコニー", "ベランダ", "balcony"],
    ["バルコニー無", "バルコニーなし"],
  ),
  south_facing: stated("room", "South facing", [
    "南向き",
    "南西向き",
    "南東向き",
    "south facing",
    "south-facing",
  ]),
  corner: stated("room", "Corner room", ["角部屋", "角住戸", "corner room"]),
  top_floor: stated("room", "Top floor", ["最上階", "top floor"]),
  loft: stated("room", "Loft", ["ロフト", "loft bed", "with loft"]),
  closet: stated("room", "Closet", ["クローゼット", "クロゼット", "closet"]),
  walk_in_closet: stated("room", "Walk-in closet", [
    "ウォークインクローゼット",
    "ウォークインクロゼット",
    "walk-in closet",
  ]),
  indoor_washer: stated(
    "room",
    "Washer space indoors",
    ["室内洗濯機置場", "室内洗濯機置き場", "室内洗濯置", "洗濯機置場室内", "indoor washer"],
    ["室外洗濯機置場", "室外洗濯置"],
  ),
  furnished: saidOfFlats(
    stated(
      "room",
      "Furnished",
      ["家具付", "家具家電付", "家具・家電付", "家具備付", "furnished"],
      ["unfurnished"],
    ),
  ),
  appliances: saidOfFlats(
    stated("room", "Appliances included", ["家電付", "家具・家電付", "appliances included"]),
  ),
  renovated: stated("room", "Renovated", ["リノベーション", "リフォーム済", "renovated"]),
  designer: stated("room", "Designer building", ["デザイナーズ", "designer"]),
  free_internet: stated("room", "Free internet", [
    "インターネット無料",
    "ネット無料",
    "インターネット使用料無料",
    "Wi-Fi無料",
    "WiFi無料",
    "無料Wi-Fi",
    "free internet",
    "free wifi",
    "free wi-fi",
  ]),
  lift: stated(
    "building",
    "Lift",
    ["エレベーター", "エレベータ", "elevator"],
    ["エレベーターなし", "エレベーター無", "no elevator"],
  ),
  auto_lock: stated(
    "building",
    "Auto-lock entrance",
    ["オートロック", "auto-lock", "auto lock", "autolock"],
    ["オートロックなし", "オートロック無"],
  ),
  video_intercom: stated("building", "Video intercom", [
    "TVインターホン",
    "TVモニタ",
    "モニター付インターホン",
    "モニター付きインターホン",
    "テレビインターホン",
    "TVドアホン",
    "モニタ付オートロック",
    "video intercom",
  ]),
  cameras: stated("building", "Security cameras", ["防犯カメラ", "監視カメラ", "security camera"]),
  delivery_box: stated("building", "Delivery box", ["宅配ボックス", "宅配BOX", "delivery box"]),
  smart_key: stated("building", "Smart key", [
    "スマートキー",
    "スマートロック",
    "電子キー",
    "カードキー",
    "smart lock",
    "smart key",
  ]),
  bicycle_parking: stated(
    "building",
    "Bicycle parking",
    ["駐輪場", "自転車置場", "自転車置き場", "bicycle parking"],
    ["駐輪場なし", "駐輪場無"],
  ),
  motorbike_parking: stated(
    "building",
    "Motorbike parking",
    ["バイク置場", "バイク置き場", "バイク駐車場", "motorbike parking"],
    ["バイク置場なし", "バイク置き場なし", "バイク置場無"],
  ),
  car_parking: stated(
    "building",
    "Car parking",
    ["駐車場あり", "駐車場有", "敷地内駐車場", "駐車場付", "car parking"],
    ["駐車場なし", "駐車場無"],
  ),
  barrier_free: stated("building", "Barrier-free", [
    "バリアフリー",
    "barrier-free",
    "barrier free",
  ]),
  // Derived: from the lift and the floor. No advert's words set it.
  ground_or_lift: stated("building", "Ground floor or lift", []),
  quake_resistant: stated("building", "Earthquake-resistant", [
    "耐震構造",
    "免震構造",
    "制震構造",
    "新耐震",
    "earthquake-resistant",
  ]),
  city_gas: stated("building", "City gas", ["都市ガス", "city gas"]),
  pets_ok: allowed(
    "Pets allowed",
    [
      "ペット可",
      "ペット相談",
      "ペット飼育可",
      "ペットOK",
      "猫可",
      "犬可",
      "pets allowed",
      "pets ok",
      "pet friendly",
    ],
    ["ペット不可", "ペット飼育不可", "ペット禁止", "no pets"],
  ),
  instruments_ok: allowed(
    "Instruments allowed",
    ["楽器可", "楽器相談", "楽器使用可", "楽器OK", "instruments allowed"],
    ["楽器不可", "楽器使用不可", "楽器禁止", "楽器等の使用不可", "no instruments"],
  ),
  piano_ok: allowed(
    "Piano allowed",
    ["ピアノ可", "ピアノ相談", "ピアノOK", "piano allowed"],
    ["ピアノ不可", "no piano"],
  ),
  office_ok: allowed(
    "Office use allowed",
    [
      "事務所可",
      "事務所使用可",
      "事務所利用可",
      "事務所相談",
      "SOHO可",
      "SOHO相談",
      "office use allowed",
    ],
    ["事務所不可", "事務所使用不可", "事務所利用不可", "SOHO不可"],
  ),
  friends_may_share: stated(
    "rule",
    "Friends may share",
    [
      "ルームシェア可",
      "ルームシェア相談",
      "ルームシェアOK",
      "友人同士可",
      "友人同士入居可",
      "シェア可",
      "room sharing allowed",
      "room share ok",
    ],
    ["ルームシェア不可", "シェア不可", "友人同士不可"],
  ),
  two_people_ok: stated(
    "rule",
    "Two people accepted",
    ["二人入居可", "2人入居可", "二人入居相談", "2人入居相談", "2名入居可", "two people ok"],
    ["二人入居不可", "2人入居不可", "2名入居不可", "単身者限定", "一人限定"],
  ),
  couples_ok: stated(
    "rule",
    "Couples accepted",
    ["カップル可", "カップルOK", "カップル入居可", "couples ok", "couples welcome"],
    ["カップル不可"],
  ),
  children_ok: stated(
    "rule",
    "Children accepted",
    ["子供可", "子ども可", "お子様可", "ファミリー可", "children ok"],
    ["子供不可", "子ども不可", "お子様不可"],
  ),
  foreigners_ok: stated(
    "rule",
    "Foreign residents accepted",
    [
      "外国人可",
      "外国籍可",
      "外国人入居可",
      "外国人相談",
      "外国籍相談",
      "外国人歓迎",
      "foreigners ok",
      "foreigners welcome",
      "foreigner friendly",
    ],
    ["外国人不可", "外国籍不可"],
  ),
  students_ok: stated(
    "rule",
    "Students accepted",
    [
      "学生可",
      "学生歓迎",
      "学生相談",
      "学生入居可",
      "留学生可",
      "留学生歓迎",
      "students welcome",
      "students ok",
    ],
    ["学生不可"],
  ),
  older_people_ok: stated(
    "rule",
    "Older people accepted",
    ["高齢者可", "高齢者相談", "高齢者歓迎", "シニア可", "older people welcome"],
    ["高齢者不可"],
  ),
  women_only: stated(
    "rule",
    "Women only",
    ["女性専用", "女性限定", "女性のみ", "women only", "female only", "ladies only"],
    ["男女可", "男女入居可", "性別不問", "男性可"],
  ),
  men_only: stated(
    "rule",
    "Men only",
    ["男性専用", "男性限定", "男性のみ", "men only", "male only", "gentlemen only"],
    ["男女可", "男女入居可", "性別不問", "女性可"],
  ),
  min_age: ruleNumber("Youngest age accepted"),
  max_age: ruleNumber("Oldest age accepted"),
  japanese_needed: stated("rule", "Japanese needed", [
    "日本語必須",
    "日本語が話せる",
    "日本語会話必須",
    "japanese required",
  ]),
  no_guarantor_person: stated("contract", "No personal guarantor needed", [
    "保証人不要",
    "連帯保証人不要",
    "保証人なし可",
    "no guarantor",
  ]),
  fixed_term: stated(
    "contract",
    "Fixed-term lease",
    ["定期借家", "定期建物賃貸借", "fixed-term", "fixed term"],
    ["普通借家"],
  ),
  monthly_ok: saidOfFlats(
    stated(
      "contract",
      "Monthly stays",
      ["マンスリー可", "マンスリー相談", "monthly stays"],
      ["マンスリー不可"],
    ),
  ),
  online_viewing: stated("contract", "Online viewing", [
    "オンライン内見",
    "オンライン内覧",
    "IT内見",
    "online viewing",
  ]),
  move_in_now: stated("contract", "Ready to move in", [
    "即入居可",
    "即入居",
    "即日入居",
    "available now",
    "move in now",
  ]),
  free_rent: stated("contract", "Free first rent", ["フリーレント", "free rent"]),
  card_payment: stated("contract", "Card payment", [
    "クレジットカード決済",
    "カード決済可",
    "クレジットカード利用可",
    "カード払い",
    "credit card",
  ]),
  size_sqm: amount("Size in m²"),
  bedrooms: amount("Bedrooms"),
  floor: amount("Floor"),
  built_year: amount("Year built"),
  walk_minutes: amount("Walk to a station in minutes"),
} as const satisfies Record<string, FactDef>;

export type FactKey = keyof typeof FACT_DEFS;
export const FACTS: Readonly<Record<FactKey, FactDef>> = FACT_DEFS;
export const FACT_KEYS = Object.keys(FACT_DEFS) as [FactKey, ...FactKey[]];
export const FactKeySchema = z.enum(FACT_KEYS);

export type FactValue = boolean | number;
export type FactValues = Partial<Record<FactKey, FactValue>>;
export const FactValuesSchema = z.partialRecord(FactKeySchema, z.union([z.boolean(), z.number()]));

const tidy = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・,、/／]+/g, "");

const LEXICON = FACT_KEYS.map((key) => ({
  key,
  yes: FACTS[key].yes.map(tidy),
  no: FACTS[key].no.map(tidy),
}));

const hasAny = (text: string, words: readonly string[]): boolean =>
  words.some((word) => text.includes(word));

// A stated "no" wins, because its words often contain the "yes" words.
export function factsIn(words: string): FactValues {
  const text = tidy(words);
  // "Women only" holds the words "men only".
  const aboutMen = text.replace(/women|female/g, "*");
  const facts: FactValues = {};
  for (const { key, yes, no } of LEXICON) {
    const read = key === "men_only" ? aboutMen : text;
    if (hasAny(read, no)) facts[key] = false;
    else if (hasAny(read, yes)) facts[key] = true;
  }
  return facts;
}

type Stated = (fact: FactKey) => boolean | undefined;

// Facts that follow from others. The floor is NaN when nobody stated it.
export const DERIVED_FACTS: Partial<
  Record<FactKey, (stated: Stated, floor: number) => boolean | undefined>
> = {
  // A basement is not the ground floor.
  ground_or_lift: (stated, floor) => {
    const lift = stated("lift");
    if (lift === true || floor === 1) return true;
    return lift === false && floor >= 2 ? false : undefined;
  },
  // A house for one sex is not one for the other.
  women_only: (stated) => stated("women_only") ?? (stated("men_only") ? false : undefined),
  men_only: (stated) => stated("men_only") ?? (stated("women_only") ? false : undefined),
};

// What a home's facts say once the derived ones are worked out.
export function withDerivedFacts(facts: FactValues, floor: number | null): FactValues {
  const level = floor ?? (typeof facts.floor === "number" ? facts.floor : NaN);
  const stated: Stated = (fact) => facts[fact] as boolean | undefined;
  const all = { ...facts };
  for (const [key, derive] of Object.entries(DERIVED_FACTS)) {
    const value = derive(stated, level);
    if (value === undefined) delete all[key as FactKey];
    else all[key as FactKey] = value;
  }
  return all;
}

export const WishStrengthSchema = z.enum(["must", "want", "want_a_lot", "avoid"]);
export const WishSchema = z.object({
  fact: FactKeySchema,
  strength: WishStrengthSchema,
  min: z.number().optional(),
  max: z.number().optional(),
});
export type Wish = z.infer<typeof WishSchema>;

export function silenceIsNo(fact: FactKey, isShareHouse: boolean): boolean {
  const { silenceMeansNo } = FACTS[fact];
  return silenceMeansNo === "in_flats" ? !isShareHouse : silenceMeansNo;
}
