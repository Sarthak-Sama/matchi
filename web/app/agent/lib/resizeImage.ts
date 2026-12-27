// What the API takes: at most 512 pixels a side and 80 KB.
const MAX_SIDE = 512;
const MAX_BYTES = 80 * 1024;
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

const bytesIn = (base64: string) => Math.floor((base64.length * 3) / 4);

// Drawn again as a small JPEG, which leaves out everything else the file says, such as where and
// when the photo was taken. Base64 with no "data:" in front. Null when it isn't a picture this
// browser can open.
export async function resizeImage(file: Blob): Promise<string | null> {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return null;
  const canvas = document.createElement("canvas");
  const shrink = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  canvas.width = Math.max(1, Math.round(picture.width * shrink));
  canvas.height = Math.max(1, Math.round(picture.height * shrink));
  const drawing = canvas.getContext("2d");
  if (!drawing) return null;
  drawing.fillStyle = "white";
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.imageSmoothingQuality = "high";
  drawing.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  for (const quality of QUALITIES) {
    const url = canvas.toDataURL("image/jpeg", quality);
    const base64 = url.slice(url.indexOf(",") + 1);
    if (bytesIn(base64) <= MAX_BYTES) return base64;
  }
  return null;
}
