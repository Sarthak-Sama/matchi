import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FetchRetryOptions {
  readonly attempts: number;
  readonly gapMs: number;
  readonly userAgent?: string;
  /** Query parameters added to the request only; messages and errors name the bare url. */
  readonly secretParams?: Readonly<Record<string, string>>;
}

function withParams(url: string, params: Readonly<Record<string, string>> | undefined): string {
  if (params === undefined) return url;
  const full = new URL(url);
  for (const [key, value] of Object.entries(params)) full.searchParams.set(key, value);
  return full.toString();
}

export async function fetchWithRetry(
  url: string,
  { attempts, gapMs, userAgent, secretParams }: FetchRetryOptions,
): Promise<Buffer | null> {
  const requestUrl = withParams(url, secretParams);
  for (let attempt = 1; ; attempt++) {
    const isLastAttempt = attempt >= attempts;
    let response: Response | undefined;
    try {
      response = await fetch(requestUrl, userAgent ? { headers: { "user-agent": userAgent } } : {});
    } catch (err) {
      if (isLastAttempt) throw err;
    }
    if (response) {
      if (response.status === 404) return null;
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      if (response.status < 500 || isLastAttempt) {
        throw new Error(`${url}: HTTP ${String(response.status)}`);
      }
    }
    await sleep(gapMs * attempt);
  }
}

export interface RetryOptions {
  readonly attempts: number;
  readonly gapMs: number;
  readonly onFailure?: (err: unknown, attempt: number) => void;
}

export async function retrying<T>(
  task: () => Promise<T>,
  { attempts, gapMs, onFailure }: RetryOptions,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task();
    } catch (err) {
      onFailure?.(err, attempt);
      if (attempt >= attempts) throw err;
      await sleep(gapMs * attempt);
    }
  }
}

export async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const item = items[nextIndex];
      if (item === undefined) return;
      nextIndex++;
      await task(item);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
}

async function readCached(file: string): Promise<Buffer | null> {
  try {
    const stored = await readFile(file);
    return file.endsWith(".gz") ? gunzipSync(stored) : stored;
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return null;
    throw err;
  }
}

async function writeCached(file: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, file.endsWith(".gz") ? gzipSync(bytes) : bytes);
}

export async function cachedFile(
  file: string,
  load: () => Promise<Buffer | null>,
): Promise<Buffer | null> {
  const stored = await readCached(file);
  if (stored) return stored;
  const loaded = await load();
  if (loaded) await writeCached(file, loaded);
  return loaded;
}

export async function cachedJson<T>(
  file: string,
  load: () => Promise<T>,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<T> {
  const stored = refresh ? null : await readCached(file);
  if (stored) return JSON.parse(stored.toString("utf8")) as T;
  const loaded = await load();
  await writeCached(file, Buffer.from(JSON.stringify(loaded)));
  return loaded;
}
