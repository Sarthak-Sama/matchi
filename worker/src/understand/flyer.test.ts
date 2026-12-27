import { UNKNOWN_FEES, type Fees } from "@tokyo/shared";
import { expect, it } from "vitest";

import { checkedReading, withFlyer } from "./flyer.js";

const READ_AT = new Date("2026-12-28T00:00:00Z");
const LISTED_AT = "2026-12-27T00:00:00.000Z";

it("drops a figure that is not in its own quote", () => {
  const { fees } = checkedReading({
    rent: null,
    fees: [
      { fee: "common", amount: 5000, unit: "yen", quote: "管理費 5,000円" },
      { fee: "cleaning", amount: 33_000, unit: "yen", quote: "クリーニング代 38,500円" },
      { fee: "agency", amount: 1, unit: "months_of_rent", quote: "敷金/仲介手数料 1ヶ月/2ヶ月" },
      { fee: "key_money", amount: 5000, unit: "yen", quote: "管理費 5,000円" },
    ],
  });
  expect(fees).toEqual([{ fee: "common", yen: 5000, quote: "管理費 5,000円" }]);
});

it("keeps both figures when flyer and listing disagree, and uses the higher", () => {
  const listed: Fees = {
    ...UNKNOWN_FEES,
    common: { state: "known", yen: 8000, from: "listing", at: LISTED_AT },
    key_money: { state: "zero", from: "listing", at: LISTED_AT },
  };
  const reading = checkedReading({
    rent: { yen: 90_000, quote: "賃料 90,000円" },
    fees: [
      { fee: "common", amount: 5000, unit: "yen", quote: "管理費 5,000円" },
      { fee: "key_money", amount: 1, unit: "months_of_rent", quote: "礼金 1ヶ月" },
      { fee: "contract", amount: 11_000, unit: "yen", quote: "事務手数料 11,000円" },
    ],
  });
  const at = READ_AT.toISOString();
  const fees = withFlyer(listed, 90_000, reading, READ_AT);
  expect(fees).toEqual({
    ...UNKNOWN_FEES,
    common: {
      state: "known",
      yen: 8000,
      from: "listing",
      at: LISTED_AT,
      other: { yen: 5000, from: "flyer", at },
    },
    key_money: {
      state: "known",
      yen: 90_000,
      from: "flyer",
      at,
      other: { yen: 0, from: "listing", at: LISTED_AT },
    },
    contract: { state: "known", yen: 11_000, from: "flyer", at },
  });
  expect(withFlyer(fees, 90_000, reading, READ_AT)).toEqual(fees);
});
