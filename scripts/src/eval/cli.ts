import { fileURLToPath } from 'node:url';

/** The value after `name` in argv, or undefined when the flag is absent or last. */
export function arg(name: string, argv: readonly string[]): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** Runs `main` only when the module is the entry point, and exits 1 with the error message if it fails. */
export function runMain(importMetaUrl: string, main: () => Promise<void>): void {
  if (process.argv[1] !== fileURLToPath(importMetaUrl)) return;
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
