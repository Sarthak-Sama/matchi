// Builds extension/dist, the folder Chrome loads. Run after shared is built.
import { build } from "esbuild";
import { readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const out = process.env.MATCHI_EXTENSION_OUT ?? `${root}dist`;

// Shared's modules only declare things, so the ones a script never uses can be left out of it.
const leaveOutUnused = {
  name: "leave-out-unused",
  setup({ onResolve, resolve }) {
    onResolve({ filter: /./ }, async ({ path, pluginData, ...from }) => {
      if (pluginData === "seen") return null;
      const found = await resolve(path, { ...from, pluginData: "seen" });
      return found.path.includes("/shared/dist/") ? { ...found, sideEffects: false } : found;
    });
  },
};

await rm(out, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: ["src/site.ts", "src/matchi.ts", "src/background.ts"],
  outdir: out,
  bundle: true,
  format: "iife",
  target: "chrome120",
  logLevel: "warning",
  plugins: [leaveOutUnused],
});

const manifest = JSON.parse(await readFile(`${root}manifest.json`, "utf8"));
// For tests only: a stand-in for a closed site, already allowed because nobody can click
// Chrome's permission box in a headless browser.
if (process.env.MATCHI_STAND_IN) manifest.host_permissions = [process.env.MATCHI_STAND_IN];
await writeFile(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
