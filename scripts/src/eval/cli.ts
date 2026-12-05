import { fileURLToPath } from 'node:url';

/** Runs `main` only when the module is the entry point, and exits 1 with the error message if it fails. */
export function runMain(importMetaUrl: string, main: () => Promise<void>): void {
  if (process.argv[1] !== fileURLToPath(importMetaUrl)) return;
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
