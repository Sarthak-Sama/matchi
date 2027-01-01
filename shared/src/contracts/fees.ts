import { z } from "zod";

export const FEE_KEYS = [
  "common",
  "utilities",
  "deposit",
  "key_money",
  "agency",
  "guarantor",
  "cleaning",
  "contract",
  "renewal",
] as const;
export const FeeKeySchema = z.enum(FEE_KEYS);
export type FeeKey = z.infer<typeof FeeKeySchema>;

export const FeeOriginSchema = z.enum(["listing", "flyer", "reply"]);
export type FeeOrigin = z.infer<typeof FeeOriginSchema>;
const IsoSchema = z.string().min(10);

// "unknown" is a state you can see, never a missing key and never 0.
export const FeeSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("known"),
    yen: z.number().int().positive(),
    from: FeeOriginSchema,
    at: IsoSchema,
    // Set when the listing and a flyer disagree: the lower figure and who says it. `yen` is the higher.
    other: z
      .object({ yen: z.number().int().nonnegative(), from: FeeOriginSchema, at: IsoSchema })
      .optional(),
  }),
  z.object({ state: z.literal("zero"), from: FeeOriginSchema, at: IsoSchema }),
  z.object({ state: z.literal("unknown") }),
]);
export type Fee = z.infer<typeof FeeSchema>;

export const FeesSchema = z.record(FeeKeySchema, FeeSchema);
export type Fees = z.infer<typeof FeesSchema>;

export const UNKNOWN_FEES: Fees = Object.fromEntries(
  FEE_KEYS.map((key) => [key, { state: "unknown" }]),
) as Fees;

export const RentTermSchema = z.object({
  fromMonths: z.number().int().nonnegative(),
  toMonths: z.number().int().positive().nullable(),
  rentYen: z.number().int().positive(),
  monthlyFeesYen: z.number().int().nonnegative().nullable(),
});
export type RentTerm = z.infer<typeof RentTermSchema>;
