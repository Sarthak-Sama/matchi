"use client";

import { motion } from "motion/react";
import Image from "next/image";
import { useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PendingBrief } from "../ExperienceFrame";
import { useScene } from "../Scene";
import { QuickSearch } from "./StartButton";
import { ArrowRightIcon } from "../icons";
import { EXAMPLE_SEARCH } from "./tokyo-localities";

const stops = [
  ["Fresh groceries", "青果店", "a grocery store", "Pick up dinner on the walk home."],
  ["Parks", "公園", "a park", "Somewhere to read under the trees on Sundays."],
  ["Quiet streets", "路地", "quiet streets", "A little distance from the tracks."],
  ["Cafés & dining", "食堂", "restaurants and cafés", "A counter where you can eat on your own."],
  ["Late nights", "居酒屋", "places open after 11 pm", "A hot meal after a late shift."],
  [
    "Convenience stores",
    "コンビニ",
    "a convenience store",
    "Milk, batteries and an umbrella at midnight.",
  ],
  ["Food variety", "屋台", "a variety of cuisines", "A different place to eat every Friday."],
  ["Everyday care", "薬局", "clinics and pharmacies", "A pharmacy close enough to walk to."],
] as const;

const morning = [
  {
    ja: "渋谷",
    time: "08:30",
    image: "crossing",
    headline: "I need to be in Shibuya by 8:30.",
    body: "“I want time for coffee before I leave. How close can I get without going over budget?”",
    action: "Set the limits",
  },
  {
    ja: "通勤",
    time: "07:45",
    image: "commute",
    headline: "I can travel up to 45 minutes.",
    body: "For this example, allow ¥200,000 a month for a 1LDK and travel. That puts the earliest departure at 7:45.",
    action: "See the best match",
  },
  {
    ja: EXAMPLE_SEARCH.topResult.nameJa,
    time: "08:14",
    image: "gohongi",
    headline: "You could leave at 8:14.",
    body: `${EXAMPLE_SEARCH.topResult.nameEn} in Meguro came first in this recorded search. The estimated trip takes ${EXAMPLE_SEARCH.topResult.commuteMinutes} minutes with no transfers. Quietness was its weakest measure.`,
    action: "Start again",
  },
];

function Morning({ details, open }: { details: ReactNode; open: (text: string) => void }) {
  const [stage, set] = useState(0);
  const item = morning[stage]!;
  return (
    <section id="method" className="weekday" aria-labelledby="morning-title">
      <div className="wrap">
        <div className="morning-grid">
          <div className="station-print">
            {morning.map((m, i) => (
              <Image
                key={m.image}
                src={"/" + m.image + ".webp"}
                fill
                unoptimized
                alt=""
                className="object-cover"
                data-active={stage === i}
              />
            ))}
            <div className="station-time">
              <span key={item.time}>{item.time}</span>
              <b lang="ja">{item.ja}</b>
            </div>
          </div>
          <div className="itinerary">
            <p className="route-label">A weekday · Example search</p>
            <h2 className="day-title" id="morning-title">
              Where could you live?
            </h2>
            <div className="route-track">
              <span aria-hidden style={{ transform: `scaleX(${stage / 2})` }} />
              {["Arrival", "Limits", "Home"].map((s, i) => (
                <button key={s} aria-pressed={stage === i} onClick={() => set(i)}>
                  {s}
                </button>
              ))}
            </div>
            <div aria-live="polite" className="trip-text">
              <div key={stage}>
                <h3>{item.headline}</h3>
                <p>{item.body}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-5">
              <button className="ticket" onClick={() => set((stage + 1) % 3)}>
                {item.action}
                <ArrowRightIcon className="size-5" />
              </button>
              <button
                className="rail-link"
                onClick={() =>
                  open(
                    "I need to reach Shibuya by 8:30 on weekdays. " +
                      (stage
                        ? "I want a 1LDK within 45 minutes and have ¥200,000 per month for rent and travel. "
                        : "") +
                      "Which neighborhoods should I compare?",
                  )
                }
              >
                Edit in Matchi Agent ↗
              </button>
            </div>
          </div>
        </div>
        <details className="source-fold">
          <summary>Explore the Quick search map and scores</summary>
          {details}
        </details>
      </div>
    </section>
  );
}

function Walk({ selection, toggle }: { selection: number[]; toggle: (i: number) => void }) {
  const { night } = useScene();
  const [focus, setFocus] = useState(-1);
  const stop = stops[focus];
  const [touch, setTouch] = useState<{ x: number; y: number } | null>(null);
  return (
    <div className="wrap walk-grid">
      <div className="walk-list">
        <p className="route-label">On foot · Your priorities</p>
        <h2 id="measures-heading" className="day-title">
          Around the corner.
        </h2>
        <p>Pick what you’d like near home. Matchi will include your choices in your draft.</p>
        <div className="stop-list">
          {stops.map(([name, ja], i) => (
            <button
              key={ja}
              aria-pressed={selection.includes(i)}
              data-current={focus === i}
              onFocus={() => setFocus(i)}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setFocus(i);
              }}
              onClick={() => {
                setFocus(i);
                toggle(i);
              }}
            >
              <span>{name}</span>
              <span aria-hidden lang="ja">
                {ja}
              </span>
              <b aria-hidden>{selection.includes(i) ? "✓" : "+"}</b>
            </button>
          ))}
        </div>
        <a href="#brief" className="rail-link">
          Review my draft ({selection.length}) ↓
        </a>
      </div>
      <div
        className="walk-print"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) setTouch({ x: t.clientX, y: t.clientY });
        }}
        onTouchEnd={(e) => {
          const end = e.changedTouches[0]?.clientX;
          if (
            touch !== null &&
            end !== undefined &&
            Math.abs(end - touch.x) > Math.max(45, Math.abs(e.changedTouches[0]!.clientY - touch.y))
          )
            setFocus(((focus + (end < touch.x ? 1 : 8) + 1) % 9) - 1);
          setTouch(null);
        }}
      >
        <Image
          src={night ? "/lane-night.webp" : "/lane.webp"}
          data-active={focus === -1}
          fill
          unoptimized
          alt=""
          className="object-cover"
        />
        {stops.map(([, ja], i) => (
          <Image
            key={ja}
            src={"/walk/" + (i + 1) + ".webp"}
            fill
            alt=""
            unoptimized
            data-active={focus === i}
            className="object-cover"
          />
        ))}
        {focus === 1 && (
          <div className="sakura" aria-hidden>
            {Array.from({ length: 14 }, (_, i) => (
              <i key={i} style={{ left: ((i * 43) % 98) + "%", animationDelay: -i * 0.45 + "s" }} />
            ))}
          </div>
        )}
        {stop && (
          <button
            className="street-sign"
            aria-pressed={selection.includes(focus)}
            onClick={() => toggle(focus)}
          >
            <span lang="ja">{stop[1]}</span>
            {stop[0]} {selection.includes(focus) ? "✓" : "+"}
          </button>
        )}
        <div className="walk-inscription">
          <button
            aria-label="Previous view"
            onClick={() => setFocus(focus < 0 ? stops.length - 1 : focus - 1)}
          >
            ←
          </button>
          <div aria-live="polite">{stop?.[3] ?? "A walk through the shopping street."}</div>
          <button
            aria-label="Next view"
            onClick={() => setFocus(focus === stops.length - 1 ? -1 : focus + 1)}
          >
            →
          </button>
        </div>
      </div>
    </div>
  );
}

function DepartureRail({
  minutes,
  change,
}: {
  minutes: number;
  change: (minutes: number) => void;
}) {
  return (
    <div className="departure">
      <div className="tracks" aria-hidden>
        <motion.div
          className="railcar"
          initial={false}
          animate={{ left: ((minutes - 5) / 25) * 100 + "%" }}
          transition={{ type: "spring", stiffness: 360, damping: 30 }}
        >
          <svg viewBox="0 0 100 42" fill="#ffe6b3">
            <path d="M13 8h74v5H13zM3 34V19q0-6 7-6h77q5 0 7 5l5 16z" />
            <path fill="#ec582e" d="M3 28h94l1 4H3z" />
            <path d="m43 8-6-4 6-3h14l6 3-6 4" stroke="#ffe6b3" fill="none" />
            {[9, 21, 33, 45, 57, 69, 81].map((x) => (
              <rect key={x} x={x} y="16" rx="1" width="9" height="9" fill="#12475a" />
            ))}
            <path stroke="#0a3245" d="M19 14v20M31 14v20M67 14v20M79 14v20" />
            <circle cx="17" cy="36" r="4" />
            <circle cx="84" cy="36" r="4" />
            <circle cx="94" cy="28" r="2" fill="white" />
          </svg>
        </motion.div>
      </div>
      <input
        id="minutes"
        aria-valuetext={minutes + " extra minutes each way"}
        type="range"
        min="5"
        max="30"
        step="5"
        value={minutes}
        onChange={(e) => change(Number(e.target.value))}
      />
    </div>
  );
}
function Balance({ choice, choose }: { choice: string; choose: (v: string) => void }) {
  const [minutes, set] = useState(15);
  const saving = "I’d travel " + minutes + " extra minutes each way to save ¥20,000 a month.";
  const time =
    "I’d rather keep my commute short than travel " +
    minutes +
    " extra minutes each way to save ¥20,000 a month.";
  return (
    <section className="balance">
      <div className="wrap">
        <p className="route-label">Your commute · Example</p>
        <div className="balance-grid">
          <div>
            <h2 className="day-title">What’s a shorter ride worth?</h2>
            <p>
              Imagine two homes. One is 20 minutes from work. The other costs ¥20,000 less per
              month. How much earlier would you leave?
            </p>
          </div>
          <div className="timetable">
            <div className="time-row">
              <span>Leave home</span>
              <span>Arrive at work</span>
            </div>
            {[20, 20 + minutes].map((duration, i) => (
              <div className="time-row schedule" key={i}>
                <strong>
                  {duration > 30
                    ? "07:" + (90 - duration)
                    : "08:" + String(30 - duration).padStart(2, "0")}
                </strong>
                <span style={{ width: duration * 1.1 + "%" }}>{duration} min</span>
                <strong>08:30</strong>
              </div>
            ))}
            <label htmlFor="minutes">
              Drag the train <output>{minutes} min extra</output>
            </label>
            <DepartureRail
              minutes={minutes}
              change={(v) => {
                set(v);
                choose("");
              }}
            />
            <div className="flex flex-wrap gap-3">
              {[saving, time].map((s, i) => (
                <button
                  key={i}
                  aria-pressed={choice === s}
                  onClick={() => choose(choice === s ? "" : s)}
                >
                  {choice === s ? "✓ " : ""}
                  {i ? "Keep the time" : "Take the savings"}
                </button>
              ))}
            </div>
            <p aria-live="polite" className="mt-3 text-sm">
              {choice
                ? "Added to your draft. Tap again to undo."
                : "Choose one to tell Matchi what matters to you."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Daybook({
  details,
  coverage,
  children,
}: {
  details: ReactNode;
  coverage: ReactNode;
  children: ReactNode;
}) {
  const [selection, set] = useState<number[]>([]);
  const [choice, choose] = useState("");
  const [notes, write] = useState("");
  const pending = useContext(PendingBrief);
  const router = useRouter();
  function open(text: string) {
    if (pending) pending.current = text;
    router.push("/agent");
  }
  function toggle(i: number) {
    set((old) => (old.includes(i) ? old.filter((n) => n !== i) : [...old, i]));
  }
  const nearby = selection.length
    ? "I’d like " +
      new Intl.ListFormat("en").format(selection.map((i) => stops[i]![2])) +
      " nearby."
    : "";
  const draft = [notes.trim(), nearby, choice].filter(Boolean).join(" ");
  return (
    <>
      <Morning details={details} open={open} />
      <section id="data" className="bg-paper-soft street-scene" aria-labelledby="measures-heading">
        <Walk selection={selection} toggle={toggle} />
        <details className="source-fold wrap">
          <summary>Explore the data behind all eight priorities</summary>
          {coverage}
        </details>
      </section>
      <Balance choice={choice} choose={choose} />
      <section id="brief" className="closing wrap">
        <h2 className="day-title">Tell me about your week.</h2>
        <div className="my-5">{children}</div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open(draft);
          }}
        >
          <textarea
            aria-label="Your week"
            placeholder="I work near Shibuya three days a week…"
            rows={2}
            value={notes}
            onChange={(e) => write(e.target.value)}
          />
          {selection.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {selection.map((i) => (
                <button key={i} type="button" onClick={() => toggle(i)}>
                  × {stops[i]![0]}
                </button>
              ))}
            </div>
          )}
          {choice && (
            <button type="button" onClick={() => choose("")}>
              × {choice}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-x-6">
            <button type="submit" className="ticket">
              {draft ? "Continue with my draft" : "Start with Matchi Agent"}{" "}
              <ArrowRightIcon className="size-5" />
            </button>
            <QuickSearch />
          </div>
        </form>
      </section>
    </>
  );
}
