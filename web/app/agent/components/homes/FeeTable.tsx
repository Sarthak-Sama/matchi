import type { Fee, Fees, StayCost } from "@tokyo/shared";
import { yen } from "../../lib/format";
import { ALL_FEES, feeAmount, moneyLines, staySum, type SumLine } from "../../lib/homes";

const FEE_ORIGINS = { listing: null, flyer: "from the flyer", reply: "from the agent’s reply" };

const SAID_BY = { listing: "listing", flyer: "flyer", reply: "agent’s reply" };

// Two papers, two figures: the higher one counts, and the person should ask.
function disagreement(fee: Fee): string | null {
  if (fee.state !== "known" || !fee.other) return null;
  const other = fee.other.yen === 0 ? "none" : yen(fee.other.yen);
  return `The ${SAID_BY[fee.other.from]} says ${other}, the ${SAID_BY[fee.from]} ${yen(fee.yen)}. Ask which is right.`;
}

export function FeeTable({ fees }: { fees: Fees }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-2 text-left text-xl font-semibold tracking-tight">Fees</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Fee</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line border-y border-line">
        {ALL_FEES.map(({ key, name }) => {
          const fee = fees[key];
          const known = fee.state !== "unknown";
          const twoFigures = disagreement(fee);
          const origin = known ? FEE_ORIGINS[fee.from] : null;
          return (
            <tr key={key}>
              <th scope="row" className="py-2.5 text-left font-normal">
                {name}
                {origin && <span className="ml-2 text-xs text-ink-muted">{origin}</span>}
                {twoFigures && <span className="block text-xs text-brick">{twoFigures}</span>}
              </th>
              <td className={`tnum py-2.5 text-right ${known ? "font-semibold" : "text-brick"}`}>
                {feeAmount(fee)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SumRow({ line }: { line: SumLine }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt>
        {line.label}
        {line.note && <span className="ml-2 text-xs text-ink-muted">{line.note}</span>}
      </dt>
      <dd>{yen(line.yen)}</dd>
    </div>
  );
}

export function StaySum({ stay }: { stay: StayCost }) {
  const { lines, back, total } = staySum(stay);
  const { overStay } = moneyLines(stay);
  return (
    <details className="group mt-2 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 [&::-webkit-details-marker]:hidden">
        <span className="tnum">{overStay}</span>
        <span className="text-[12.5px] text-ink-muted underline decoration-line-strong underline-offset-[3px]">
          <span className="group-open:hidden">See the sum</span>
          <span className="hidden group-open:inline">Hide the sum</span>
        </span>
      </summary>
      <div className="mb-2 rounded-xl border border-line p-3">
        <dl className="tnum">
          {lines.map((line, i) => (
            <SumRow key={i} line={line} />
          ))}
          <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-line-strong pt-2 font-semibold">
            <dt>Over {stay.months} months</dt>
            <dd>{yen(total)}</dd>
          </div>
        </dl>
        {back.map((line, i) => (
          <p key={i} className="tnum mt-2 text-xs text-ink-muted">
            {line.label}, {yen(line.yen)}, should come back, so it isn’t counted.
          </p>
        ))}
        {stay.unknown.length > 0 && (
          <p className="mt-2 text-xs text-brick">
            Not counted, because the advert doesn’t say:{" "}
            {ALL_FEES.filter(({ key }) => stay.unknown.includes(key))
              .map(({ name }) => name.toLowerCase())
              .join(", ")}
            .
          </p>
        )}
        {stay.monthsAssumed && (
          <p className="mt-2 text-xs text-ink-muted">
            You haven’t said how long you’ll stay, so I assumed {stay.months} months.
          </p>
        )}
      </div>
    </details>
  );
}
