import { accountSettings } from "./accountSettings";

// What only the owner knows. Each is typed once, in the site's settings, and shown from there.
// None is ever guessed: without all of them nothing is sold.
const OWNER_FACTS = {
  sellerName: {
    setting: "SELLER_NAME",
    what: "Seller’s full legal name",
    ja: "販売事業者の氏名または名称",
  },
  responsiblePerson: {
    setting: "SELLER_RESPONSIBLE_PERSON",
    what: "Name of the person responsible for sales (the seller again, if they work alone)",
    ja: "販売責任者の氏名",
  },
  sellerAddress: { setting: "SELLER_ADDRESS", what: "Seller’s address", ja: "所在地" },
  sellerPhone: { setting: "SELLER_PHONE", what: "Seller’s phone number", ja: "電話番号" },
  sellerEmail: { setting: "SELLER_EMAIL", what: "Contact email address", ja: "メールアドレス" },
  refundRule: {
    setting: "PLAN_REFUND_RULE_EN",
    what: "Refund rule, in English",
    ja: "返金の条件（英語）",
  },
  refundRuleJa: {
    setting: "PLAN_REFUND_RULE_JA",
    what: "Refund rule, in Japanese",
    ja: "返金の条件",
  },
  modelProvider: {
    setting: "PRIVACY_MODEL_PROVIDER",
    what: "Company that runs the language model, and its country",
    ja: "言語モデルの提供会社と所在国",
  },
  databaseProvider: {
    setting: "PRIVACY_DATABASE_PROVIDER",
    what: "Company that keeps the database, and the country it is in",
    ja: "データベースの提供会社と保管先の国",
  },
} as const;

export type OwnerFact = keyof typeof OWNER_FACTS;
export const FACT_NAMES: Record<OwnerFact, { what: string; ja: string }> = OWNER_FACTS;

export interface BillingSettings {
  facts: Record<OwnerFact, string | null>;
  // A month, tax included.
  priceYen: number | null;
  hasAlerts: boolean;
  // Anything here means nothing may be sold.
  missing: { setting: string; what: string }[];
}

const isOn = (setting: string): boolean => process.env[setting] === "1";
const textOf = (setting: string): string | null => process.env[setting]?.trim() || null;

function factOf(fact: OwnerFact): string | null {
  const text = textOf(OWNER_FACTS[fact].setting);
  if (fact === "sellerEmail" && text !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    return null;
  }
  return text;
}

// Digits only, so that "1,480" or "14.80" is refused and never read as another price.
function priceOf(): number | null {
  const text = textOf("PLAN_PRICE_YEN");
  return text !== null && /^[1-9]\d{1,5}$/.test(text) ? Number(text) : null;
}

// Null while billing is off. Read by the site's server on every page, like accountSettings. The
// switches have the same names as the API's, which decides for itself whether to sell.
export function billingSettings(): BillingSettings | null {
  if (!accountSettings() || !isOn("BILLING_ENABLED")) return null;
  const keys = Object.keys(OWNER_FACTS) as OwnerFact[];
  const facts = Object.fromEntries(keys.map((key) => [key, factOf(key)])) as Record<
    OwnerFact,
    string | null
  >;
  const priceYen = priceOf();
  const missing: BillingSettings["missing"] = keys
    .filter((key) => facts[key] === null)
    .map((key) => ({ setting: OWNER_FACTS[key].setting, what: OWNER_FACTS[key].what }));
  if (priceYen === null) {
    missing.unshift({
      setting: "PLAN_PRICE_YEN",
      what: "Price a month with tax, in yen, digits only",
    });
  }
  if (!isOn("HOMES_ENABLED")) {
    missing.push({ setting: "HOMES_ENABLED", what: "Home search itself, which is switched off" });
  }
  const hasAlerts = isOn("ALERTS_ENABLED") && textOf("VAPID_PUBLIC_KEY") !== null;
  return { facts, priceYen, hasAlerts, missing };
}
