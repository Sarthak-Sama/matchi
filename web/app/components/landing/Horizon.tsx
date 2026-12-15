"use client";
import { useEffect } from "react";
import { motion, useMotionValue, useTransform, useReducedMotion, animate } from "motion/react";

// Half-size coordinates of the railway prints. Leave Fuji, the tower and the rooftops in front.
const sky =
  "M462 0H836V188L780 232V262L756 282V226L739 221L718 228V269H707V264H699V277H692L678 238L675 218H682V204L671 200L666 122L669 119L665 102L662 100L660 38H657L655 101L651 108L652 126L646 199L636 204L639 218H644L634 266L624 266V258H606V264L580 258L526 230L508 228L462 255Z";

export function Horizon({ night, paused }: { night: boolean; paused: boolean }) {
  const reduced = useReducedMotion();
  const time = useMotionValue(night ? 1 : 0);
  useEffect(() => {
    const end = night ? 1 : 0;
    if (reduced || paused) {
      time.set(end);
      return;
    }
    const playback = animate(time, end, {
      duration: 1.5 * Math.abs(end - time.get()),
      ease: "linear",
    });
    return () => playback.stop();
  }, [night, paused, reduced, time]);
  const sun = useTransform(
    time,
    [0, 0.2, 0.434],
    ["translate(0px,0px)", "translate(-21px,58px)", "translate(-37px,189px)"],
  );
  const moon = useTransform(
    time,
    [0.566, 0.8, 1],
    ["translate(36px,189px)", "translate(20px,58px)", "translate(0px,0px)"],
  );
  const dark = useTransform(time, [0.18, 0.82], [0, 1]);
  const moving = useTransform(time, [0, 0.04, 0.96, 1], [0, 1, 1, 0]);
  const amber = useTransform(time, [0, 0.5, 1], [0, 0.68, 0]);
  return (
    <svg
      className="absolute inset-0 size-full"
      viewBox="0 0 836 470"
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <clipPath id="horizon">
          <path d={sky} />
        </clipPath>
        <clipPath id="orb">
          <ellipse cx="622" cy="175" rx="91" ry="85" />
        </clipPath>
        <clipPath id="west">
          <rect x="530" y="85" width="93" height="180" />
        </clipPath>
        <radialGradient id="dusk">
          <stop stopColor="#ff9c41" />
          <stop offset="1" stopColor="#fc6a21" stopOpacity="0" />
        </radialGradient>
      </defs>
      <image href="/tokyo.webp" width="836" height="470" preserveAspectRatio="none" />
      <motion.image
        data-night-print=""
        href="/tokyo-night.webp"
        width="836"
        height="470"
        preserveAspectRatio="none"
        style={{ opacity: dark }}
      />
      <motion.g style={{ opacity: moving }}>
        <g clipPath="url(#horizon)">
          {[false, true].map((isNight) => (
            <motion.image
              key={String(isNight)}
              href={isNight ? "/tokyo-night.webp" : "/tokyo.webp"}
              x="440"
              width="836"
              height="470"
              preserveAspectRatio="none"
              style={{ opacity: isNight ? dark : 1 }}
            />
          ))}
          <motion.ellipse
            cx="622"
            cy="270"
            rx="155"
            ry="230"
            fill="url(#dusk)"
            style={{ opacity: amber }}
          />
          {[sun, moon].map((transform, i) => (
            <motion.g key={i} style={{ transform }}>
              <g clipPath="url(#orb)">
                <ellipse cx="622" cy="175" rx="91" ry="85" fill={i ? "#ffdf95" : "#ee4114"} />
                {/* Reflect the unobstructed half of each print to exclude the tower. */}
                {[false, true].map((mirror) => (
                  <g
                    key={String(mirror)}
                    transform={mirror ? "translate(1244 0) scale(-1 1)" : undefined}
                  >
                    <g clipPath="url(#west)">
                      <image
                        href={i ? "/tokyo-night.webp" : "/tokyo.webp"}
                        width="836"
                        height="470"
                        preserveAspectRatio="none"
                      />
                    </g>
                  </g>
                ))}
              </g>
            </motion.g>
          ))}
        </g>
      </motion.g>
    </svg>
  );
}
