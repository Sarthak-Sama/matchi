// pnpm eval:bakeoff [--photos folder]
// Would another photo model on this Mac see style better? Downloads nothing. Matchi keeps no
// pictures, only their numbers, so it needs two folders of room photos that differ in one look,
// "yes" and "no": in data/private/bakeoff unless --photos says otherwise.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { taughtScore, teachWord } from "@tokyo/shared";

import { createRandom } from "../../homes/sample/random.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { mean } from "../../lib/stats.js";
import { privatePath, repoPath } from "../repo.js";
import { likelyRange } from "./style-fit.js";
import { dot, mainDirections } from "./users.js";

const LEAST_OF_EACH = 8;
const DIMS = 12;
const PICTURE = /\.(jpe?g|png|webp)$/i;
// The picture half of a model that reads pictures and text, or a model that only reads pictures.
const VISION_FILE = /^(vision_)?model(_[a-z0-9]+)?\.onnx$/;

interface Model {
  name: string;
  folder: string;
  file: string;
  megabytes: number;
}

function filesUnder(folder: string, depth = 6): string[] {
  if (depth === 0 || !existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(path, depth - 1) : [path];
  });
}

export function modelsOnThisMac(): Model[] {
  const folders = [
    process.env["MATCHI_MODELS_DIR"] ?? join(homedir(), ".cache", "matchi", "models"),
    join(homedir(), ".cache", "huggingface", "hub"),
  ];
  return folders.flatMap((root) =>
    filesUnder(root).flatMap((path) => {
      const parts = path.split(sep);
      const file = parts.at(-1)!;
      const folder = parts.slice(0, parts.at(-2) === "onnx" ? -2 : -1).join(sep);
      if (!VISION_FILE.test(file) || !existsSync(join(folder, "preprocessor_config.json"))) {
        return [];
      }
      const name = `${folder.slice(root.length + 1)} ${file}`;
      return [{ name, folder, file, megabytes: statSync(path).size / 1e6 }];
    }),
  );
}

interface Tensor {
  dims: number[];
  data: Float32Array;
}
interface Transformers {
  env: { allowRemoteModels: boolean; localModelPath: string };
  AutoProcessor: { from_pretrained(name: string, options: object): Promise<Processor> };
  AutoModel: { from_pretrained(name: string, options: object): Promise<VisionModel> };
  SiglipVisionModel: Transformers["AutoModel"];
  RawImage: { fromBlob(blob: Blob): Promise<unknown> };
}
type Processor = (image: unknown) => Promise<object>;
type VisionModel = (input: object) => Promise<{
  pooler_output?: Tensor;
  image_embeds?: Tensor;
  last_hidden_state?: Tensor;
}>;

// The worker has the library; this package must not depend on it.
const LIBRARY = "worker/node_modules/@huggingface/transformers/dist/transformers.node.mjs";

async function readerOf({ folder, file }: Model): Promise<(path: string) => Promise<Float32Array>> {
  const library = (await import(pathToFileURL(repoPath(LIBRARY)).href)) as Transformers;
  library.env.allowRemoteModels = false;
  library.env.localModelPath = join(folder, "..");
  const name = folder.split(sep).at(-1)!;
  const [, base, dtype] = /^(.*?model)(?:_([a-z0-9]+))?\.onnx$/.exec(file)!;
  const { model_type: type } = JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as {
    model_type?: string;
  };
  const options = { local_files_only: true, dtype: dtype ?? "fp32", model_file_name: base };
  const kind = type?.startsWith("siglip") ? library.SiglipVisionModel : library.AutoModel;
  const processor = await library.AutoProcessor.from_pretrained(name, options);
  const model = await kind.from_pretrained(name, options);
  return async (path) => {
    const image = await library.RawImage.fromBlob(new Blob([readFileSync(path)]));
    const out = await model(await processor(image));
    const tensor = out.image_embeds ?? out.pooler_output ?? out.last_hidden_state;
    if (!tensor) throw new Error(`${name} gives no numbers for a picture`);
    const values = tensor.data.slice(0, tensor.dims.at(-1)!);
    const length = Math.sqrt(dot(values, values));
    return values.map((value) => value / length);
  };
}

// How often a look taught by all the other photos puts a "yes" ahead of a "no".
function scoreOf(photos: readonly Float32Array[], labels: readonly boolean[]) {
  const centre = photos[0]!.map((_, k) => mean(photos.map((photo) => photo[k]!)));
  const centred = photos.map((photo) => photo.map((value, k) => value - centre[k]!));
  const dims = Math.min(DIMS, photos.length - 1);
  const directions = mainDirections(createRandom(DIMS), centred, dims, 60);
  const styles = centred.map((photo) => directions.map((direction) => dot(photo, direction)));
  const at = [...labels.keys()];
  const pairs = at
    .filter((i) => labels[i])
    .flatMap((yes) =>
      at
        .filter((i) => !labels[i])
        .map((no) => {
          const others = at.filter((i) => i !== yes && i !== no);
          const word = teachWord(
            others.map((i) => styles[i]!),
            others.map((i) => labels[i]!),
          );
          const gap = taughtScore(word, styles[yes]!) - taughtScore(word, styles[no]!);
          return { homes: [String(yes), String(no)] as const, value: (Math.sign(gap) + 1) / 2 };
        }),
    );
  return { share: mean(pairs.map(({ value }) => value)), ...likelyRange(pairs) };
}

async function main(): Promise<void> {
  const models = modelsOnThisMac();
  console.log(`Photo models on this Mac: ${String(models.length)}`);
  for (const { name, megabytes } of models) console.log(`  ${name} (${megabytes.toFixed(0)} MB)`);
  const given = parseFlagValue(process.argv.slice(2), "--photos");
  const folder = given ?? privatePath("bakeoff");
  const [yes, no] = ["yes", "no"].map((side) =>
    filesUnder(join(folder, side)).filter((path) => PICTURE.test(path)),
  ) as [string[], string[]];
  const missing = [
    ...(models.length < 2 ? ["a second model to compare with"] : []),
    ...(Math.min(yes.length, no.length) < LEAST_OF_EACH
      ? [`at least ${String(LEAST_OF_EACH)} pictures each in ${folder}/yes and /no`]
      : []),
  ];
  if (missing.length > 0)
    console.log(`No comparison yet. Still needed: ${missing.join(", and ")}.`);
  if (Math.min(yes.length, no.length) < LEAST_OF_EACH) return;
  for (const model of models) {
    const read = await readerOf(model);
    const photos: Float32Array[] = [];
    for (const path of [...yes, ...no]) photos.push(await read(path));
    const labels = [...yes.map(() => true), ...no.map(() => false)];
    const { share, low, high } = scoreOf(photos, labels);
    const percent = (value: number): string => `${(100 * value).toFixed(0)}%`;
    console.log(`  ${model.name}: ${percent(share)} right (${percent(low)} to ${percent(high)})`);
  }
}

runIfMain(import.meta.url, main, "message-only");
