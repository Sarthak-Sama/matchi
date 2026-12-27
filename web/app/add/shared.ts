// What a phone can send to /add: a whole page from the iPhone Shortcut, in the address's fragment
// so no server ever sees it, or a bare link from Android's share menu.

const MAX_BYTES = 5 * 1024 * 1024;

export type Shared =
  | { kind: "page"; url: string; html: string }
  | { kind: "link"; url: string }
  | { kind: "broken" }
  | null;

async function unzipped(packed: string): Promise<string | null> {
  const binary = atob(packed.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts).text();
    size += value.byteLength;
    // A small link must not unpack into something that stops the phone.
    if (size > MAX_BYTES) return null;
    parts.push(value);
  }
}

const isWebAddress = (url: unknown): url is string =>
  typeof url === "string" && /^https?:\/\/\S+$/i.test(url) && URL.canParse(url);

async function pageFrom(packed: string): Promise<Shared> {
  try {
    const text = await unzipped(packed);
    const { u, h } = JSON.parse(text ?? "") as { u?: unknown; h?: unknown };
    if (isWebAddress(u) && typeof h === "string") return { kind: "page", url: u, html: h };
  } catch {
    // Cut short on the way, or not ours.
  }
  return { kind: "broken" };
}

export async function sharedWith(hash: string, search: string): Promise<Shared> {
  const packed = new URLSearchParams(hash.slice(1)).get("page");
  if (packed !== null) return pageFrom(packed);
  const params = new URLSearchParams(search);
  // Android often puts the link among the words.
  const words = [params.get("url"), params.get("text"), params.get("title")].join(" ");
  const url = words.match(/https?:\/\/\S+/i)?.[0];
  return isWebAddress(url) ? { kind: "link", url } : null;
}
