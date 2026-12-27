// How long home search goes on after the last paid day. The same as GRACE_DAYS in
// api/src/billing/stripe.ts, which decides it.
export const GRACE_DAYS = 7;

type Language = "en" | "ja";

const DAYS: Record<Language, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Asia/Tokyo" }),
  ja: new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeZone: "Asia/Tokyo" }),
};

export const tokyoDay = (date: Date | string, language: Language = "en"): string =>
  DAYS[language].format(new Date(date));

export const yen = (amount: number): string => `¥${amount.toLocaleString("en-US")}`;

// When a plan begun at `start` is paid, first payment included. Stripe counts months in UTC from
// the first payment, and uses a month's last day when it has no such day.
export function chargeDates(start: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, months) => {
    const month = start.getUTCMonth() + months;
    const lastDay = new Date(Date.UTC(start.getUTCFullYear(), month + 1, 0)).getUTCDate();
    const date = new Date(start);
    date.setUTCMonth(month, Math.min(start.getUTCDate(), lastDay));
    return date;
  });
}
