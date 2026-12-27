// Cuts each home's photos out of one picture of the screen. The picture never leaves this script.
import { SCREEN_CROPS } from "@tokyo/shared";

import type { HomeCrops, Shot } from "./messages";

const QUALITIES = [0.85, 0.7, 0.5];

async function base64Of(blob: Blob): Promise<string> {
  return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
}

// The scale comes from the picture's own width over the window's, never from the screen's stated
// pixel ratio, which is wrong once the page is zoomed.
async function cut(picture: ImageBitmap, scale: number, shot: Shot): Promise<string | null> {
  const x = Math.round(shot.x * scale);
  const y = Math.round(shot.y * scale);
  const width = Math.min(Math.round(shot.width * scale), picture.width - x);
  const height = Math.min(Math.round(shot.height * scale), picture.height - y);
  if (width <= 0 || height <= 0) return null;
  const shrink = Math.min(1, SCREEN_CROPS.side / Math.max(width, height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(width * shrink)),
    Math.max(1, Math.round(height * shrink)),
  );
  const drawing = canvas.getContext("2d");
  if (!drawing) return null;
  drawing.drawImage(picture, x, y, width, height, 0, 0, canvas.width, canvas.height);
  for (const quality of QUALITIES) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size <= SCREEN_CROPS.bytes) return base64Of(blob);
  }
  return null;
}

export async function cutHomes(
  picture: ImageBitmap,
  viewportWidth: number,
  shots: readonly Shot[],
): Promise<HomeCrops[]> {
  const scale = picture.width / viewportWidth;
  const homes = new Map<string, string[]>();
  for (const shot of shots) {
    const crop = await cut(picture, scale, shot);
    if (crop) homes.set(shot.url, [...(homes.get(shot.url) ?? []), crop]);
  }
  return [...homes].map(([url, crops]) => ({ url, crops }));
}
