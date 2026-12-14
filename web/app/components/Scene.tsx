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
      <svg
        aria-hidden="true"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      >
        {night ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
          </>
        ) : (
          <path d="M20.6 14.6A9 9 0 0 1 9.4 3.4a9 9 0 1 0 11.2 11.2Z" />
        )}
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
        <div className="absolute top-2 right-2 rounded-full bg-harbor/85 text-cream">
          <SceneToggle />
        </div>
      )}
    </div>
  );
}
