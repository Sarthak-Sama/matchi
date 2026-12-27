import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { billingSettings, type BillingSettings } from "../../../lib/billingSettings";
import { GRACE_DAYS, yen } from "../../../lib/charges";
import { Fact, LegalPage, Missing, Row, Rows } from "../parts";

export const metadata: Metadata = {
  title: "Seller’s details (特定商取引法に基づく表記) · Matchi",
  robots: { index: false },
};

function English({ settings }: { settings: BillingSettings }) {
  const { priceYen } = settings;
  return (
    <>
      <p className="mt-6 leading-relaxed">
        What Japan’s Act on Specified Commercial Transactions asks an online seller to state, for
        the home search plan.
      </p>
      <Rows>
        <Row name="Seller">
          <Fact settings={settings} fact="sellerName" />
        </Row>
        <Row name="Responsible for sales">
          <Fact settings={settings} fact="responsiblePerson" />
        </Row>
        <Row name="Address">
          <Fact settings={settings} fact="sellerAddress" />
        </Row>
        <Row name="Phone">
          <Fact settings={settings} fact="sellerPhone" />
        </Row>
        <Row name="Email">
          <Fact settings={settings} fact="sellerEmail" />
        </Row>
        <Row name="Price">
          {priceYen === null ? <Missing>[Price not set]</Missing> : yen(priceYen)} a month, tax
          included
        </Row>
        <Row name="Other costs">
          Your internet connection. Rent and fees for a home are not part of this sale.
        </Row>
        <Row name="Ways to pay">A card, or another way that Stripe’s payment page offers you</Row>
        <Row name="When you pay">
          The first month when you start. Each later month by itself, on the same day of the month,
          or on its last day when it has no such day.
        </Row>
        <Row name="When it starts">As soon as the first payment is confirmed</Row>
        <Row name="Length and renewal">One month, renewed by itself until you cancel</Row>
        <Row name="Cancelling">
          At any time before the next payment is due: sign in, open “Plan and payment”, press
          “Change or cancel”, and cancel on Stripe’s page. The plan then stays on until the end of
          the days you paid for. Deleting your account ends it at once.
        </Row>
        <Row name="Refunds">
          <Fact settings={settings} fact="refundRule" />
        </Row>
        <Row name="Failed payments">
          Home search stays open for {GRACE_DAYS} days after the last day paid for, then closes
          until a payment goes through.
        </Row>
        <Row name="What you need">A web browser with JavaScript on, and an email address</Row>
      </Rows>
    </>
  );
}

function Japanese({ settings }: { settings: BillingSettings }) {
  const { priceYen } = settings;
  return (
    <>
      <p className="mt-6 leading-relaxed">「住まい探しプラン」（Home search plan）の販売について</p>
      <Rows>
        <Row name="販売事業者">
          <Fact settings={settings} fact="sellerName" ja />
        </Row>
        <Row name="販売責任者">
          <Fact settings={settings} fact="responsiblePerson" ja />
        </Row>
        <Row name="所在地">
          <Fact settings={settings} fact="sellerAddress" ja />
        </Row>
        <Row name="電話番号">
          <Fact settings={settings} fact="sellerPhone" ja />
        </Row>
        <Row name="メールアドレス">
          <Fact settings={settings} fact="sellerEmail" ja />
        </Row>
        <Row name="販売価格">
          月額 {priceYen === null ? <Missing>［価格未設定］</Missing> : yen(priceYen)}（税込）
        </Row>
        <Row name="販売価格以外の費用">
          インターネット接続にかかる通信料はお客様のご負担です。物件の賃料や諸費用は、この販売には含まれません。
        </Row>
        <Row name="支払方法">
          クレジットカードなど、決済会社Stripeの支払いページに表示される方法
        </Row>
        <Row name="支払時期">
          初回はお申し込み時。2回目以降は毎月、初回と同じ日に自動でお支払いいただきます。同じ日がない月は、その月の末日です。
        </Row>
        <Row name="サービスの提供時期">初回のお支払いを確認した時点から</Row>
        <Row name="契約期間と更新">1か月。解約されるまで、1か月ごとに自動で更新されます。</Row>
        <Row name="解約の方法と期限">
          次回のお支払日より前であれば、いつでも解約できます。サインインし、「Plan and
          payment」を開いて「Change or
          cancel」を押し、Stripeのページで解約してください。解約後も、お支払い済みの期間の終わりまで利用できます。アカウントを削除した場合は、その時点で終了します。
        </Row>
        <Row name="返金について">
          <Fact settings={settings} fact="refundRuleJa" ja />
        </Row>
        <Row name="お支払いができなかった場合">
          お支払い済みの最終日から{GRACE_DAYS}
          日間は住まい探しを利用できます。その後は、お支払いが完了するまで利用できません。
        </Row>
        <Row name="動作環境">JavaScriptが有効なウェブブラウザと、メールアドレス</Row>
      </Rows>
    </>
  );
}

export default function Page() {
  const settings = billingSettings();
  if (!settings) notFound();
  return (
    <LegalPage
      title="Seller’s details"
      titleJa="特定商取引法に基づく表記"
      english={<English settings={settings} />}
      japanese={<Japanese settings={settings} />}
    />
  );
}
