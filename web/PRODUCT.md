# Matchi

Matchi Agent helps people choose a neighborhood across Tokyo’s 23 wards. A conversation about routines, budget, commute and priorities leads to a shortlist. People can change details, ask about trade-offs and compare areas. Quick search offers a shorter, form-based route for one destination.

The Next.js client uses the Matchi API, the shared scoring model and a recorded Shibuya example. Rent figures are area estimates and travel times describe typical weekdays. The UI supports mobile, keyboard navigation, English and Japanese place names, reduced motion and connection recovery.

## The plan

Home search is sold as one monthly plan, and only while `BILLING_ENABLED=1` and `ACCOUNTS_ENABLED=1` on the site and the API. While billing is off, the plan and legal pages don't exist and nothing links to them. `/account/billing` then opens only for someone who already has a subscription, so they can still cancel.

- `/plans` states everything before payment on one page: price with tax, what is and isn't included, first and later payments with dates, cancelling, refunds and failed payments. Then it leads to Stripe's page.
- `/account/billing` shows the plan's state and what was used, and leads to Stripe's page to change or cancel.
- `/legal/terms`, `/legal/privacy` and `/legal/commerce` are in English and Japanese. They describe what the code does, so a change to storage, cookies or outside services changes them too. They are marked as drafts until a lawyer has read them (`web/app/legal/parts.tsx`).

### What the owner must supply

Each is one setting of the site. While one is missing, its place shows a marked gap and `/plans` lists it and sells nothing.

| Setting                                          | What                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `PLAN_PRICE_YEN`                                 | Price a month with tax, in yen, digits only. Must equal the Stripe price in `STRIPE_PRICE_ID` |
| `PLAN_REFUND_RULE_EN`, `PLAN_REFUND_RULE_JA`     | The refund rule, in both languages                                                            |
| `SELLER_NAME`                                    | Seller's full legal name                                                                      |
| `SELLER_RESPONSIBLE_PERSON`                      | Person responsible for sales. The seller again, if they work alone                            |
| `SELLER_ADDRESS`, `SELLER_PHONE`, `SELLER_EMAIL` | How to reach the seller                                                                       |
| `PRIVACY_MODEL_PROVIDER`                         | Company that runs the language model, and its country                                         |
| `PRIVACY_DATABASE_PROVIDER`                      | Company that keeps the database, and the country it is in                                     |

The site also reads the API's `HOMES_ENABLED` (nothing is sold without it), `ALERTS_ENABLED` and `VAPID_PUBLIC_KEY` (browser alerts are only mentioned with both). Set them to the same values there.
