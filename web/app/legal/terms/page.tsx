import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { billingSettings, type BillingSettings } from "../../../lib/billingSettings";
import { GRACE_DAYS, yen } from "../../../lib/charges";
import { Fact, LegalPage, List, Missing, Part, textLink } from "../parts";

export const metadata: Metadata = { title: "Terms · Matchi", robots: { index: false } };

function English({ settings }: { settings: BillingSettings }) {
  const { priceYen } = settings;
  return (
    <>
      <Part title="Who these terms are with">
        <p>
          Matchi is run by <Fact settings={settings} fact="sellerName" />. You can write to{" "}
          <Fact settings={settings} fact="sellerEmail" />. The other details are in the{" "}
          <Link href="/legal/commerce" className={textLink}>
            seller’s details
          </Link>
          .
        </p>
      </Part>
      <Part title="What Matchi does">
        <p>
          Matchi helps you compare neighborhoods in Tokyo’s 23 wards. With a plan, it also searches
          rental adverts, compares the homes and links to where each one came from.
        </p>
        <p>
          You contact whoever advertises a home yourself. Matchi doesn’t send your questions,
          arrange viewings, or take part in a rental contract.
        </p>
      </Part>
      <Part title="What Matchi can get wrong">
        <List>
          <li>
            Homes come from other people’s adverts. An advert can be wrong or out of date, and the
            home may be taken. Matchi doesn’t guarantee any listing. Check everything with whoever
            advertises it before you decide or pay.
          </li>
          <li>Rent figures for neighborhoods, and many travel times, are estimates.</li>
          <li>
            Chat replies and readings of screenshots come from a language model, and photos are
            judged by software. Both make mistakes.
          </li>
        </List>
      </Part>
      <Part title="Your account">
        <p>
          You can compare neighborhoods without an account. A plan needs one. Keep your email
          account and passkeys safe, because they open your Matchi account. A conversation that is
          not in an account can be opened by anyone who has its link.
        </p>
      </Part>
      <Part title="The plan">
        <List>
          <li>
            It costs {priceYen === null ? <Missing>[Price not set]</Missing> : yen(priceYen)} a
            month, tax included, and renews by itself every month until you cancel.
          </li>
          <li>
            You can cancel at any time under “Plan and payment”. Cancel before the next payment is
            due to avoid it. Home search stays open until the end of the days you paid for.
          </li>
          <li>
            If a payment fails, home search stays open for {GRACE_DAYS} days after the last day you
            paid for, then closes until a payment goes through.
          </li>
          <li>Deleting your account ends the plan at once. Any days left end with it.</li>
          <li>
            Refunds: <Fact settings={settings} fact="refundRule" />
          </li>
          <li>
            Each account has limits on how much it can use in a day or an hour. Your numbers are
            under “Plan and payment”.
          </li>
        </List>
      </Part>
      <Part title="Still to be settled with a lawyer">
        <p>
          <Missing>
            [Not written yet: who is liable for what, how these terms may change, when an account
            may be closed, whether a minor may buy, and which law and court apply]
          </Missing>
        </p>
      </Part>
    </>
  );
}

function Japanese({ settings }: { settings: BillingSettings }) {
  const { priceYen } = settings;
  return (
    <>
      <Part title="運営者">
        <p>
          Matchiの運営者は
          <Fact settings={settings} fact="sellerName" ja />
          です。ご連絡先：
          <Fact settings={settings} fact="sellerEmail" ja />
          。そのほかの情報は
          <Link href="/legal/commerce" className={textLink}>
            特定商取引法に基づく表記
          </Link>
          をご覧ください。
        </p>
      </Part>
      <Part title="Matchiでできること">
        <p>
          Matchiは、東京23区の街を比べるお手伝いをします。プランに加入すると、賃貸物件の広告を探して比較し、それぞれの掲載元へのリンクを表示します。
        </p>
        <p>
          物件の掲載元へのお問い合わせは、ご自身で行っていただきます。Matchiは、質問の送信、内見の手配、賃貸借契約への関与を行いません。
        </p>
      </Part>
      <Part title="情報の正確さについて">
        <List>
          <li>
            物件の情報は、第三者の広告に基づきます。内容が誤っていたり古かったりすることや、すでに入居者が決まっていることがあります。Matchiは掲載内容を保証しません。お決めになる前やお支払いの前に、必ず掲載元にご確認ください。
          </li>
          <li>街ごとの家賃と、多くの移動時間は推定値です。</li>
          <li>
            チャットの返答と、スクリーンショットの読み取りには言語モデルを、写真の判定にはソフトウェアを使っています。どちらも誤ることがあります。
          </li>
        </List>
      </Part>
      <Part title="アカウント">
        <p>
          街の比較はアカウントなしで利用できます。プランにはアカウントが必要です。メールアカウントとパスキーはMatchiのアカウントを開く鍵になるため、安全に管理してください。アカウントに保存されていない会話は、リンクを知っている人なら誰でも開けます。
        </p>
      </Part>
      <Part title="プラン">
        <List>
          <li>
            料金は月額
            {priceYen === null ? <Missing>［価格未設定］</Missing> : yen(priceYen)}
            （税込）です。解約されるまで、1か月ごとに自動で更新されます。
          </li>
          <li>
            「Plan and
            payment」からいつでも解約できます。次回のお支払いを止めるには、お支払日より前に解約してください。解約後も、お支払い済みの期間の終わりまで住まい探しを利用できます。
          </li>
          <li>
            お支払いができなかった場合、お支払い済みの最終日から{GRACE_DAYS}
            日間は住まい探しを利用できます。その後は、お支払いが完了するまで利用できません。
          </li>
          <li>アカウントを削除すると、残りの日数があっても、プランはその時点で終了します。</li>
          <li>
            返金について：
            <Fact settings={settings} fact="refundRuleJa" ja />
          </li>
          <li>
            1日または1時間あたりの利用回数に上限があります。上限は「Plan and
            payment」で確認できます。
          </li>
        </List>
      </Part>
      <Part title="弁護士と決める予定の事項">
        <p>
          <Missing>
            ［未記入：責任の範囲、規約の変更方法、アカウントを停止する場合、未成年者の購入、準拠法と裁判所］
          </Missing>
        </p>
      </Part>
    </>
  );
}

export default function Page() {
  const settings = billingSettings();
  if (!settings) notFound();
  return (
    <LegalPage
      title="Terms"
      titleJa="利用規約"
      english={<English settings={settings} />}
      japanese={<Japanese settings={settings} />}
    />
  );
}
