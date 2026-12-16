"use client";

import { useRef } from "react";
import Image from "next/image";
import { SkyTransition } from "./SkyTransition";
import { SceneToggle, useScene } from "../Scene";
import { Masthead } from "../Masthead";
import { ChevronDownIcon } from "../icons";
import { StartButton } from "./StartButton";
import { LOCALITY_COUNT } from "./tokyo-localities";

// The illustration and its light layers share the original print's coordinate space.
function Skyline() {
  const { night } = useScene();
  return (
    <div className="skyline" aria-hidden="true">
      <Image
        src="/tokyo.webp"
        alt=""
        fill
        priority={!night}
        unoptimized
        className={`motion-safe:transition-opacity motion-safe:duration-500 ${night ? "opacity-0" : "opacity-100"}`}
      />
      <Image
        data-night-print=""
        src="/tokyo-night.webp"
        alt=""
        fill
        unoptimized
        loading="eager"
        fetchPriority={night ? "high" : "low"}
        className="night-lights"
      />
      <SkyTransition night={night} />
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
  return (
    <>
      <div className="rail-window" ref={windowFrame} aria-hidden="true" />
      <section data-enter className="poster" data-night={night}>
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
            <Skyline />
            <div className="poster-switch">
              <SceneToggle />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
