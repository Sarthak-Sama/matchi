"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { Street } from "./Street";
import { NarrowingPlate } from "./NarrowingPlate";

const shops = ["Groceries", "Green spaces", "Late-night shops", "Pharmacies"];
const trade = "I’d travel another 15 minutes each way to save ¥20,000 a month.";
const example =
  "I work in Shibuya three days a week. My partner lives near Ueno. I get home late but want a quiet street.";
const Brief = createContext<{
  choices: string[];
  toggle: (value: string) => void;
  start: (text: string) => void;
}>({
  choices: [] as string[],
  toggle: () => {},
  start: () => {},
});
export function Journey({ children }: { children: ReactNode }) {
  const [choices, set] = useState<string[]>([]);
  const router = useRouter();
  function toggle(value: string) {
    set((old) => (old.includes(value) ? old.filter((x) => x !== value) : [...old, value]));
  }
  function start(text: string) {
    sessionStorage.setItem("matchi-intro", text);
    router.push("/agent");
  }
  return <Brief.Provider value={{ choices, toggle, start }}>{children}</Brief.Provider>;
}

export function Listen() {
  const { start } = useContext(Brief);
  const [budget, set] = useState("");
  return (
    <div className="atlas-pair mt-8">
      <div>
        <blockquote className="font-serif text-2xl leading-snug sm:text-3xl">
          “I work in <mark>Shibuya</mark> three days a week. My partner lives near <mark>Ueno</mark>
          . I get home late but want a <mark>quiet street</mark>.”
        </blockquote>
        <dl className="my-6 divide-y divide-line border-y border-line">
          {["Work", "Visits", "Priority", "Rent limit"].map((label, i) => (
            <div className="flex justify-between py-3" key={label}>
              <dt>{label}</dt>
              <dd className="font-semibold">
                {["Shibuya · 3 days", "Ueno", "Quiet streets", budget || "Open"][i]}
              </dd>
            </div>
          ))}
        </dl>
        <p>How much could you spend on rent each month?</p>
        <div className="my-3 flex flex-wrap gap-2">
          {["¥100,000", "¥150,000", "¥200,000"].map((x) => (
            <button
              className="choice"
              key={x}
              aria-pressed={budget === x}
              onClick={() => set(budget === x ? "" : x)}
            >
              {x}
            </button>
          ))}
        </div>
        <button
          className="rail-link"
          onClick={() =>
            start(example + (budget ? " My rent limit is " + budget + " a month." : ""))
          }
        >
          Use this example in the Agent ↗
        </button>
      </div>
      <NarrowingPlate step={0} visits />
    </div>
  );
}

export function Shops() {
  const { choices, toggle } = useContext(Brief);
  const active = shops.map((s) => choices.includes(s));
  return (
    <>
      <p className="mb-4">Choose what you want nearby. Your picks go into your draft.</p>
      <Street active={active} select={(i) => toggle(shops[i]!)} />
      <div className="flex flex-wrap gap-2 py-4">
        {shops.map((s, i) => (
          <button key={s} className="choice" aria-pressed={active[i]} onClick={() => toggle(s)}>
            {active[i] ? "✓ " : "+ "}
            {s}
          </button>
        ))}
      </div>
      <a href="#brief" className="rail-link self-start">
        Review my draft ({active.filter(Boolean).length}) ↓
      </a>
    </>
  );
}

export function Tradeoff() {
  const { choices, toggle } = useContext(Brief);
  const accepted = choices.includes(trade);
  const reduced = useReducedMotion();
  return (
    <section className="atlas-stop">
      <div className="wrap">
        <p className="route-label">A weekday in Tokyo · Illustrative comparison</p>
        <h2 className="display-heading mt-4 max-w-[21ch]">What’s a shorter morning worth?</h2>
        <div className="my-10 border-y border-line divide-y divide-line">
          {(accepted ? [35, 20] : [20, 35]).map((duration, index) => (
            <motion.div
              layout={!reduced}
              transition={{ duration: 0.25 }}
              key={duration}
              className="grid gap-4 py-6 sm:grid-cols-[30%_1fr]"
            >
              <div>
                <p className="font-serif text-3xl">
                  {duration === 20 ? "More time" : "Lower rent"}
                </p>
                <p className="font-mono">{duration === 20 ? "¥140,000" : "¥120,000"} / month</p>
              </div>
              <div className="flex items-center gap-3 font-mono text-sm">
                <span>{duration === 20 ? "08:10" : "07:55"}</span>
                <div className="flex-1">
                  <div
                    className={
                      "ml-auto flex h-10 items-center justify-end rounded-full px-3 " +
                      (index === 0 ? "bg-ink text-paper" : "bg-sage text-ink")
                    }
                    style={{ width: (duration / 35) * 100 + "%" }}
                  >
                    {duration} min
                  </div>
                </div>
                08:30
              </div>
            </motion.div>
          ))}
        </div>
        <p className="max-w-xl font-serif text-2xl" aria-live="polite">
          {accepted
            ? "Added to your draft. " + trade
            : "Would you leave 15 minutes earlier to save ¥20,000 a month?"}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-6">
          <button className="ticket" onClick={() => toggle(trade)}>
            {accepted ? "Undo" : "I’d take the savings"}
          </button>
          <a className="rail-link" href="#brief">
            Review my draft ↓
          </a>
        </div>
      </div>
    </section>
  );
}

export function Composer() {
  const { choices, toggle, start } = useContext(Brief);
  const [text, set] = useState("");
  const nearby = choices.filter((s) => s !== trade);
  const draft = [
    text.trim(),
    nearby.length ? "I want these nearby: " + nearby.join(", ") + "." : "",
    choices.includes(trade) ? trade : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <form
      className="mt-5 max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        start(draft);
      }}
    >
      <div className="flex flex-wrap gap-2">
        {choices.map((s) => (
          <button key={s} type="button" className="choice" onClick={() => toggle(s)}>
            × {s}
          </button>
        ))}
      </div>
      <textarea
        className="mt-3 w-full rounded-xl border border-line-strong bg-paper p-4 text-lg"
        rows={3}
        value={text}
        onChange={(e) => set(e.target.value)}
        aria-label="Your week"
        placeholder="I work near Shibuya and I’d love to live somewhere…"
      />
      <button className="ticket mt-3" type="submit">
        {draft ? "Continue with my draft" : "Start with Matchi Agent"} ↗
      </button>
    </form>
  );
}
