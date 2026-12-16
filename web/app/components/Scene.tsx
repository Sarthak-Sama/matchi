"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import Image from "next/image";
import { Railway } from "./Railway";

const SceneContext = createContext<{ night: boolean; setNight: (value: boolean) => void } | null>(
  null,
);

export function SceneProvider({
  children,
  initialNight,
}: {
  children: ReactNode;
  initialNight: boolean;
}) {
  const [night, update] = useState(initialNight);
  function setNight(value: boolean) {
    const theme = value ? "night" : "day";
    document.documentElement.dataset.theme = theme;
    document.cookie = `matchi-sky=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
    update(value);
  }
  return <SceneContext.Provider value={{ night, setNight }}>{children}</SceneContext.Provider>;
}

export function useScene() {
  const scene = useContext(SceneContext);
  if (!scene) throw new Error("Missing scene provider");
  return scene;
}

export function SceneToggle() {
  const { night, setNight } = useScene();
  return (
    <button
      type="button"
      aria-label={night ? "Show daytime" : "Show nighttime"}
      title={night ? "Show daytime" : "Show nighttime"}
      className="sky-control"
      onClick={() => setNight(!night)}
    >
      <svg aria-hidden="true" viewBox="0 0 104 44">
        <rect width="104" height="44" className="dial-sky" />
        <g className="dial-stars" fill="#ffefc1">
          <path d="M29 6l1 4 4 1-4 1-1 4-1-4-4-1 4-1zM49 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" />
          <circle cx="63" cy="11" r="1.2" />
          <circle cx="13" cy="16" r="1.4" />
          <circle cx="38" cy="19" r="1" />
        </g>
        <g className="dial-orb">
          <circle cx="23" cy="20" r="17" className="dial-disk" />
          <path
            d="M20 10a11 11 0 1 0 13 14A12 12 0 0 1 20 10"
            fill="#fff5c6"
            className="dial-stars"
          />
        </g>
        <path d="M0 35Q13 26 33 30L49 18L55 18L81 34L104 28V44H0" className="dial-fuji" />
        <path fill="#fff4d0" d="M39 26 49 18H55L65 25 56 23 55 26 51 22 47 25 46 23Z" />
        <path fill="#154859" d="M0 27Q26 30 47 37Q80 26 104 26V44H0Z" />
        <g className="dial-cloud" fill="#fff5d5">
          <path d="M60 15h32q-1-3-8-3-5-9-13-1-6-1-11 4M39 11h17q-7-6-17 0" />
        </g>
        <path d="M0 38L104 32V44H0Z" fill="#082e40" />
        <path d="M4 40L100 35" stroke="#ffb360" strokeWidth="1.6" strokeDasharray="3 5" />
      </svg>
    </button>
  );
}

export function Rooftops({
  train = false,
  panoramic = false,
}: {
  train?: boolean;
  panoramic?: boolean;
}) {
  const { night } = useScene();
  return (
    <div
      className={`relative isolate overflow-hidden bg-sage ${panoramic ? "panorama" : "aspect-[2.7] rounded-2xl"}`}
    >
      <Image
        src="/rooftops.webp"
        alt=""
        fill
        priority={!panoramic && !night}
        unoptimized
        className={`object-cover motion-safe:transition-opacity motion-safe:duration-500 ${night ? "opacity-0" : "opacity-100"}`}
      />
      <Image
        src="/rooftops-night.webp"
        alt=""
        fill
        priority={!panoramic && night}
        unoptimized
        className={`object-cover motion-safe:transition-opacity motion-safe:duration-500 ${night ? "opacity-100" : "opacity-0"}`}
      />
      {train && (
        <div className="absolute inset-x-0 bottom-0">
          <Railway arrive={!panoramic} />
        </div>
      )}
      {!panoramic && (
        <div className="absolute top-1 right-2">
          <SceneToggle />
        </div>
      )}
    </div>
  );
}
