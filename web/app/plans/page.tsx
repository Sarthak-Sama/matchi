import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { billingSettings } from "../../lib/billingSettings";
import { chargeDates, GRACE_DAYS, tokyoDay, yen } from "../../lib/charges";
import { AccountFrame } from "../agent/components/account/AccountFrame";
import { Section } from "../agent/components/account/Section";
import { LegalLinks } from "../legal/LegalLinks";
import { Fact, List, Missing, Row, Rows, textLink } from "../legal/parts";
import { Purchase } from "./Purchase";

export const metadata: Metadata = {
  title: "Plan and price · Matchi",
  description: "What the home search plan includes, what it costs and how to cancel.",
};

function NotForSale({ missing }: { missing: { setting: string; what: string }[] }) {
  return (
    <div className="mt-3 rounded-2xl bg-warning p-4">
      <p className="font-semibold">This plan isn’t on sale yet.</p>
      <p className="mt-1 text-sm">For Matchi’s owner, these are still missing:</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">
        {missing.map(({ setting, what }) => (
          <li key={setting}>
            {what} <code className="font-mono text-xs break-all">{setting}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Page() {
  const settings = billingSettings();
  if (!settings) notFound();
  const { priceYen, missing, hasAlerts } = settings;
  const dates = chargeDates(new Date(), 3);
  const [first, second, third] = dates.map((date) => tokyoDay(date)) as [string, string, string];
  const mayDrift = dates[0]!.getUTCDate() > 28;
  const price = priceYen === null ? <Missing>[Price not set]</Missing> : <b>{yen(priceYen)}</b>;

  return (
    <AccountFrame>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Home search plan</h1>
      <p className="tnum mt-4 text-2xl">{price} a month, tax included</p>
      <p className="mt-1 leading-relaxed">It renews by itself every month until you cancel.</p>

      <Section id="included" title="What it includes">
        <div className="mt-3 space-y-3 leading-relaxed">
          <List>
            <li>
              Search of real rental adverts. Say in the chat what you need, and Matchi compares
              homes by monthly cost for your stay, travel time and your wishes.
            </li>
            <li>A link from each home it finds to the advert or page it came from.</li>
            <li>
              {hasAlerts
                ? "Watching: Matchi can alert you in your browser when a home you may like opens."
                : "Watching: the conversation shows it when a home you may like opens."}
            </li>
          </List>
          <p>
            Messages, choices between homes and fresh looks at the sites have a limit a day or an
            hour. Sign in to see the numbers at the bottom of this page.
          </p>
        </div>
      </Section>

      <Section id="not-included" title="What it doesn’t include">
        <div className="mt-3 space-y-3 leading-relaxed">
          <List>
            <li>A home. Rent, deposits, fees and all other costs of a home are separate.</li>
            <li>
              Contact with whoever lets the home. Matchi doesn’t send your questions, arrange
              viewings or take part in the contract.
            </li>
            <li>
              A promise that an advert is right, or that a home is still free. Check with whoever
              advertises it.
            </li>
            <li>Every home in Tokyo. Matchi can’t read every site.</li>
          </List>
          <p>Finding and comparing neighborhoods needs no plan.</p>
        </div>
      </Section>

      <Section id="paying" title="What you pay, and when">
        <Rows>
          <Row name="Price">
            <p>{price} a month, tax included. There is no other charge from Matchi.</p>
            {priceYen !== null && <p>Twelve months at this price come to {yen(priceYen * 12)}.</p>}
          </Row>
          <Row name="First payment">
            <p>
              {price} on the day you pay. If you pay today, that is {first}.
            </p>
          </Row>
          <Row name="Later payments">
            <p>
              {price} each month by itself, until you cancel. If you pay today: {second}, then{" "}
              {third}, and so on every month.
            </p>
            {mayDrift && <p>In a month without that day, you pay on its last day.</p>}
          </Row>
          <Row name="How you pay">
            <p>
              On a page of Stripe, the payment company, with a card or another way it offers there.
              Matchi never sees your card number.
            </p>
          </Row>
          <Row name="When it starts">
            <p>As soon as Stripe tells Matchi that the first payment went through.</p>
          </Row>
          <Row name="Your own costs">
            <p>Your internet connection.</p>
          </Row>
        </Rows>
      </Section>

      <Section id="cancelling" title="Cancelling">
        <div className="mt-3 space-y-3 leading-relaxed">
          <p>
            You can cancel at any time. Sign in, open{" "}
            <Link href="/account/billing" className={textLink}>
              Plan and payment
            </Link>
            , press “Change or cancel”, and cancel on Stripe’s page.
          </p>
          <p>
            To avoid the next payment, cancel before the day it is due. If you pay today, that means
            before {second}. Home search then stays open until the end of the days you paid for.
          </p>
          <p>
            Deleting your Matchi account also ends the plan, at once. Any days left end with it.
          </p>
          <p>
            <b>Refunds:</b> <Fact settings={settings} fact="refundRule" />
          </p>
        </div>
      </Section>

      <Section id="failed" title="If a payment fails">
        <p className="mt-3 leading-relaxed">
          Home search stays open for {GRACE_DAYS} days after the last day you paid for, while Stripe
          tries again. After that it closes until a payment goes through. You can change your card
          from{" "}
          <Link href="/account/billing" className={textLink}>
            Plan and payment
          </Link>
          . If the first payment fails, the plan doesn’t start.
        </p>
      </Section>

      <Section id="start" title="Start the plan">
        {missing.length > 0 || priceYen === null ? (
          <NotForSale missing={missing} />
        ) : (
          <>
            <p className="mt-3 leading-relaxed">
              Sold by <Fact settings={settings} fact="sellerName" />. The{" "}
              <Link href="/legal/commerce" className={textLink}>
                seller’s details
              </Link>
              ,{" "}
              <Link href="/legal/terms" className={textLink}>
                terms
              </Link>{" "}
              and{" "}
              <Link href="/legal/privacy" className={textLink}>
                privacy notice
              </Link>{" "}
              apply.
            </p>
            <Purchase price={yen(priceYen)} first={first} second={second} />
          </>
        )}
      </Section>
      <LegalLinks className="mt-14 border-t border-line pt-3" />
    </AccountFrame>
  );
}
