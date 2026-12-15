"use client";

import { useState, useRef } from "react";
import { Horizon } from "./Horizon";
import { SceneToggle, useScene } from "../Scene";
import { Masthead } from "../Masthead";
import { ChevronDownIcon } from "../icons";
import { StartButton } from "./StartButton";
import { LOCALITY_COUNT } from "./tokyo-localities";

// The illustration and its light layers share the original print's coordinate space.
function Skyline({ paused }: { paused: boolean }) {
  const { night } = useScene();
  return (
    <div className="skyline" aria-hidden="true">
      <Horizon night={night} paused={paused} />
      <svg
        viewBox="100.32 0 1471.36 941"
        preserveAspectRatio="none"
        className="absolute inset-y-0 left-[6%] h-full w-[88%] overflow-visible"
      >
        <defs>
          <radialGradient id="lamp">
            <stop stopColor="#ffffd0" />
            <stop offset="1" stopColor="#ffb337" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="night-lights">
          <path className="meteor" d="M775 177l112-52-106 55Z" fill="#fff1ca" />
          {Array.from({ length: 54 }, (_, i) => (
            <circle
              key={i}
              cx={822 + ((i * 197) % 825)}
              cy={18 + ((i * i * 71) % 369)}
              r={1 + (i % 3) * 0.55}
              fill="#ffecb5"
              className="twinkle"
              style={{ animationDelay: -i * 0.41 + "s" }}
            />
          ))}
          {[
            [120, 830],
            [179, 830],
            [1490, 628],
            [1393, 695],
            [944, 836],
            [1205, 858],
          ].map(([x, y], index) => (
            <circle
              className="twinkle"
              style={{ animationDelay: -index * 0.75 + "s" }}
              key={x}
              cx={x}
              cy={y}
              r="14"
              fill="url(#lamp)"
            />
          ))}
        </g>
        <g className="swallows" fill="currentColor">
          {[
            [900, 204],
            [954, 175],
            [987, 194],
          ].map(([x, y], i) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <path
                className="wing"
                style={{ animationDelay: -i * 0.26 + "s" }}
                d="M-18 -6Q-6 -8 0 0Q7 -6 18 -3Q7 -3 0 4Q-9 -4 -18 -6"
              />
            </g>
          ))}
        </g>
        <circle className="beacon" cx="1317" cy="79" r="10" fill="url(#lamp)" />
      </svg>
    </div>
  );
}

export function Poster() {
  const { night } = useScene();
  const windowFrame = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  return (
    <>
      <div className="rail-window" ref={windowFrame} aria-hidden="true" />
      <section data-enter className="poster" data-night={night} data-paused={paused}>
        <div className="wrap relative z-1 flex flex-1 flex-col">
          <div className="hero-text flex flex-1 flex-col">
            <Masthead variant="landing" />
            <div className="poster-copy">
              <p className="route-label">Tokyo neighborhood finder</p>
              <h1>
                Tokyo is big.
                <br />
                <span>
                  Let’s make it <em>yours.</em>
                </span>
              </h1>
              <p className="poster-description">
                Tell Matchi Agent about your week. It compares {LOCALITY_COUNT} Tokyo neighborhoods
                by commute, rent and daily life.
              </p>
              <div className="flex flex-wrap items-center gap-x-6">
                <StartButton />
                <a
                  onClick={(event) => {
                    if (
                      !event.detail ||
                      event.metaKey ||
                      event.ctrlKey ||
                      paused ||
                      matchMedia("(prefers-reduced-motion: reduce)").matches
                    )
                      return;
                    windowFrame.current?.animate(
                      [
                        { transform: "translateX(220vmax) scale(1)", opacity: 1 },
                        { transform: "translateX(0) scale(1)", opacity: 1, offset: 0.38 },
                        { transform: "translateX(0) scale(1)", opacity: 1, offset: 0.56 },
                        { transform: "translateX(0) scale(3.6)", opacity: 1 },
                      ],
                      { duration: 820, easing: "cubic-bezier(.48,0,.44,1)" },
                    );
                  }}
                  href="#method"
                  className="rail-link group inline-flex gap-1.5"
                >
                  Try an example{" "}
                  <ChevronDownIcon className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-y-1" />
                </a>
              </div>
            </div>
            <Skyline paused={paused} />
            <div className="absolute z-10 right-0 bottom-6 flex [&_button:focus-visible]:outline-white rounded-full border border-white/30 bg-harbor/90 p-0.5 text-cream">
              <SceneToggle />
              <button
                type="button"
                className="sky-control motion-reduce:hidden"
                aria-label={paused ? "Play illustration" : "Pause illustration"}
                title={paused ? "Play illustration" : "Pause illustration"}
                onClick={() => setPaused(!paused)}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="currentColor"
                >
                  <path d={paused ? "M4 2L16 9L4 16Z" : "M4 2h3v14H4zm7 0h3v14h-3z"} />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
