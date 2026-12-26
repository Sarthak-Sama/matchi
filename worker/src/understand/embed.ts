// SigLIP 2 on this computer: a picture or a phrase becomes 768 numbers of length 1.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  AutoProcessor,
  AutoTokenizer,
  env,
  RawImage,
  SiglipTextModel,
  SiglipVisionModel,
  type Tensor,
} from "@huggingface/transformers";

const REPO = "onnx-community/siglip2-base-patch16-224-ONNX";
const REVISION = "dedd1e35000301332db9d8d769b3c0f9d5af72ad";
export const EMBEDDING_MODEL = `siglip2-base-patch16-224@${REVISION.slice(0, 8)}/int8`;
export const EMBEDDING_DIMS = 768;
const TEXT_TOKENS = 64;
const PHASH_SIDE = 8;

// Not the repository's default 8-bit file ("quantized"): on Apple chips that one agrees only 0.78 with
// the full model, this one 0.99, at the same size.
const VISION_FILES = {
  "config.json": "e43a9f7692d3819886a82cb2097048258d444f123c67d37ec825f9345b019cf2",
  "preprocessor_config.json": "9b36b57ebaf20f09bf4c22100ccc21877ea6bfe5aead0c00c59f8af8ccefacfc",
  "onnx/vision_model_int8.onnx": "0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70",
};
const TEXT_FILES = {
  "config.json": VISION_FILES["config.json"],
  "tokenizer.json": "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322",
  "tokenizer_config.json": "7c3a247599e741bceba1a3fe0285aea88d1044dc1fad2caa1e48cdd9fd25f630",
  "onnx/text_model_int8.onnx": "3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400",
};

const modelsFolder = (): string =>
  process.env.MATCHI_MODELS_DIR ?? join(homedir(), ".cache", "matchi", "models");
const MODEL_NAME = `siglip2-base-patch16-224-${REVISION}`;

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

// A file gets its final name only once its checksum matched, so a file that is there is right.
async function fetchFile(file: string, sha256: string): Promise<void> {
  const path = join(modelsFolder(), MODEL_NAME, file);
  if (existsSync(path)) return;
  await mkdir(dirname(path), { recursive: true });
  const part = `${path}.${randomUUID()}.part`;
  try {
    const response = await fetch(`https://huggingface.co/${REPO}/resolve/${REVISION}/${file}`);
    if (!response.ok || !response.body) throw new Error(`${file}: answered ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(part));
    if ((await sha256Of(part)) !== sha256) throw new Error(`${file}: the checksum is wrong`);
    await rename(part, path);
  } finally {
    await rm(part, { force: true });
  }
}

async function useLocalFiles(files: Record<string, string>) {
  for (const [file, sha256] of Object.entries(files)) await fetchFile(file, sha256);
  env.allowRemoteModels = false;
  env.localModelPath = modelsFolder();
  return { dtype: "int8", local_files_only: true } as const;
}

function unitRows(tensor: Tensor): Float32Array[] {
  const [rows = 0, width = 0] = tensor.dims;
  if (width !== EMBEDDING_DIMS) throw new Error(`Expected ${EMBEDDING_DIMS} numbers, got ${width}`);
  const data = tensor.data as Float32Array;
  return Array.from({ length: rows }, (_, r) =>
    toUnit(data.slice(r * EMBEDDING_DIMS, (r + 1) * EMBEDDING_DIMS)),
  );
}

function toUnit(vector: Float32Array): Float32Array {
  const length = Math.hypot(...vector);
  if (!(length > 0)) throw new Error("The model returned no numbers");
  return vector.map((value) => value / length);
}

async function loadVision() {
  const options = await useLocalFiles(VISION_FILES);
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(MODEL_NAME, options),
    SiglipVisionModel.from_pretrained(MODEL_NAME, options),
  ]);
  return { processor, model };
}
let vision: ReturnType<typeof loadVision> | null = null;

// A failed download must not stay failed for as long as the process lives.
function visionModel(): ReturnType<typeof loadVision> {
  vision ??= loadVision().catch((error: unknown) => {
    vision = null;
    throw error;
  });
  return vision;
}

export interface PhotoNumbers {
  sha256: string;
  // A 64-bit fingerprint that survives resizing, as a signed whole number.
  phash: string;
  width: number;
  height: number;
  embedding: Float32Array;
}

async function fingerprint(image: RawImage): Promise<string> {
  const small = await image
    .clone()
    .grayscale()
    .resize(PHASH_SIDE + 1, PHASH_SIDE);
  let bits = 0n;
  for (let y = 0; y < PHASH_SIDE; y++) {
    for (let x = 0; x < PHASH_SIDE; x++) {
      const at = (y * (PHASH_SIDE + 1) + x) * small.channels;
      bits = (bits << 1n) | BigInt(small.data[at]! > small.data[at + small.channels]!);
    }
  }
  return BigInt.asIntN(64, bits).toString();
}

// Null when the bytes are not a picture that can be read.
export async function readPhoto(bytes: Uint8Array): Promise<PhotoNumbers | null> {
  const { processor, model } = await visionModel();
  const image = await RawImage.fromBlob(new Blob([Uint8Array.from(bytes)])).catch(() => null);
  if (!image) return null;
  const { pooler_output: output } = (await model(await processor(image))) as {
    pooler_output: Tensor;
  };
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    phash: await fingerprint(image),
    width: image.width,
    height: image.height,
    embedding: unitRows(output)[0]!,
  };
}

async function embedPhrases(phrases: readonly string[]): Promise<Float32Array[]> {
  const options = await useLocalFiles(TEXT_FILES);
  const tokenizer = await AutoTokenizer.from_pretrained(MODEL_NAME, options);
  const model = await SiglipTextModel.from_pretrained(MODEL_NAME, options);
  try {
    // SigLIP 2 was trained on lower-case text padded to 64 tokens.
    const inputs = tokenizer(
      phrases.map((phrase) => phrase.toLowerCase()),
      { padding: "max_length", truncation: true, max_length: TEXT_TOKENS },
    ) as { input_ids: Tensor };
    const { pooler_output: output } = (await model({ input_ids: inputs.input_ids })) as {
      pooler_output: Tensor;
    };
    return unitRows(output);
  } finally {
    await model.dispose();
  }
}

const known = new Map<string, Float32Array>();

// Kept beside the weights: the text half of the model is large and the phrases rarely change.
export async function phraseVectors(phrases: readonly string[]): Promise<Float32Array[]> {
  const file = join(modelsFolder(), MODEL_NAME, "phrases-int8.json");
  if (phrases.some((phrase) => !known.has(phrase)) && existsSync(file)) {
    const kept = JSON.parse(await readFile(file, "utf8")) as Record<string, string>;
    for (const [phrase, text] of Object.entries(kept)) {
      known.set(phrase, floatsFrom(Buffer.from(text, "base64")));
    }
  }
  const missing = [...new Set(phrases.filter((phrase) => !known.has(phrase)))];
  if (missing.length > 0) {
    const vectors = await embedPhrases(missing);
    missing.forEach((phrase, i) => known.set(phrase, vectors[i]!));
    const all = Object.fromEntries(
      [...known].map(([phrase, vector]) => [phrase, bytesOf(vector).toString("base64")]),
    );
    const part = `${file}.${randomUUID()}.part`;
    await writeFile(part, JSON.stringify(all));
    await rename(part, file);
  }
  return phrases.map((phrase) => known.get(phrase)!);
}

// Numbers are stored as little-endian 32-bit floats.
export function bytesOf(values: Float32Array): Buffer {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeFloatLE(value, i * 4));
  return bytes;
}

export function floatsFrom(bytes: Buffer): Float32Array {
  return Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

export function meanOf(vectors: readonly ArrayLike<number>[]): Float32Array {
  const mean = new Float32Array(vectors[0]?.length ?? 0);
  for (const vector of vectors) {
    for (let i = 0; i < mean.length; i++) mean[i] = mean[i]! + vector[i]! / vectors.length;
  }
  return mean;
}
