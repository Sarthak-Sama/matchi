import { defineConfig, devices } from "@playwright/test";

// Browser smoke test for /agent against a stubbed API (see e2e/agent.spec.ts).
// No API, database or model is started: the spec answers every API request
// itself, so the origin below only has to be a string that is never resolved.
const PORT = Number(process.env.E2E_PORT ?? 3199);
const STUB_API_ORIGIN = "http://api.e2e.invalid";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Guards the reduced-motion hydration fix in ExperienceFrame.
    { name: "chromium-reduced-motion", use: { ...devices["Desktop Chrome"], reducedMotion: "reduce" } },
  ],
  webServer: {
    // The public base URL is inlined at build time, so it is set for both steps.
    command: `pnpm exec next build && pnpm exec next start --port ${PORT}`,
    url: `http://localhost:${PORT}/agent`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: { NEXT_PUBLIC_API_BASE_URL: STUB_API_ORIGIN, NEXT_TELEMETRY_DISABLED: "1" },
  },
});
