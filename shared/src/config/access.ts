export interface AccessHub {
  readonly key: string;
  readonly nameJa: string;
  readonly nameEn: string;
}

// Adding or removing a key needs a migration: agent.area_features has one column per hub.
export const ACCESS_HUBS: readonly AccessHub[] = [
  { key: "shinjuku", nameJa: "新宿", nameEn: "Shinjuku" },
  { key: "shibuya", nameJa: "渋谷", nameEn: "Shibuya" },
  { key: "ikebukuro", nameJa: "池袋", nameEn: "Ikebukuro" },
  { key: "tokyo", nameJa: "東京", nameEn: "Tokyo" },
  { key: "shinagawa", nameJa: "品川", nameEn: "Shinagawa" },
  { key: "ueno", nameJa: "上野", nameEn: "Ueno" },
  { key: "otemachi", nameJa: "大手町", nameEn: "Otemachi" },
  { key: "roppongi", nameJa: "六本木", nameEn: "Roppongi" },
];

export const DIRECT_REACH_MINUTES = 30;

export const DEFAULT_REACH_DECAY_MINUTES = 10;
