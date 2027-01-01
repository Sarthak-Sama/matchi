import { defineConfig } from "vitest/config";

const project = (name: string, include: string[]) => ({
  test: {
    name,
    root: `./${name}`,
    environment: "node" as const,
    globals: false,
    setupFiles: ["../vitest.setup.database-guard.ts"],
    include,
  },
});

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    // The scripts suites share one live database, so test files must not run in parallel.
    fileParallelism: false,
    projects: [
      project("shared", ["src/**/*.test.ts"]),
      project("api", ["src/**/*.test.ts"]),
      project("scripts", ["src/**/*.test.ts"]),
      project("worker", ["src/**/*.test.ts"]),
      project("web", ["lib/**/*.test.ts", "app/agent/**/*.test.ts"]),
    ],
  },
});
