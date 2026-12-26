// Every name here is invented, and says "sample" so it can't pass for a real business.
export interface SampleOperator {
  sourceId: string;
  name: string;
  nameJa: string;
}

const operator = (slug: string, name: string, nameJa: string): SampleOperator => ({
  sourceId: `sample-${slug}`,
  name: `Sample ${name}`,
  nameJa: `サンプル${nameJa}`,
});

export const SHARE_OPERATORS: readonly SampleOperator[] = [
  operator("tsumugi", "Tsumugi Living", "つむぎリビング"),
  operator("hoshikage", "Hoshikage Homes", "ほしかげホームズ"),
  operator("kumorebi", "Kumorebi House", "くもれびハウス"),
  operator("shiosai", "Shiosai Share", "しおさいシェア"),
];

export const FLAT_AGENTS: readonly SampleOperator[] = [
  operator("mizunowa", "Mizunowa Estate", "みずのわ不動産"),
  operator("akatsuki", "Akatsuki Rentals", "あかつき賃貸"),
  operator("yamabiko", "Yamabiko Housing", "やまびこ住宅"),
  operator("nagisa", "Nagisa Homes", "なぎさホームズ"),
  operator("kazahana", "Kazahana Realty", "かざはな地所"),
];

export const BUILDING_WORDS: readonly (readonly [string, string])[] = [
  ["Komorebi", "こもれび"],
  ["Hinata", "ひなた"],
  ["Suzukake", "すずかけ"],
  ["Tsukimi", "つきみ"],
  ["Asanagi", "あさなぎ"],
  ["Wakaba", "わかば"],
  ["Shirakumo", "しらくも"],
  ["Kogarashi", "こがらし"],
  ["Uguisu", "うぐいす"],
  ["Momiji", "もみじ"],
];

export const BUILDING_KINDS: Record<
  "share_house" | "apartment" | "house",
  readonly (readonly [string, string])[]
> = {
  share_house: [
    ["House", "ハウス"],
    ["Commons", "コモンズ"],
  ],
  apartment: [
    ["Court", "コート"],
    ["Residence", "レジデンス"],
    ["Heights", "ハイツ"],
  ],
  house: [["Cottage", "の家"]],
};
