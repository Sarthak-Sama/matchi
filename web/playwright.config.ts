import { defineConfig, devices } from "@playwright/test";

// The spec answers every API request itself, so the stub origin is never resolved.
const PORT = Number(process.env.E2E_PORT ?? 3199);
const STUB_API_ORIGIN = "http://api.e2e.invalid";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "chromium-reduced-motion",
      use: { ...devices["Desktop Chrome"], reducedMotion: "reduce" },
    },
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
