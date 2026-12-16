// Local coordinates within the 1672 × 941 prints. Only this patch needs unpacking.
const left = 960,
  top = 70,
  width = 540,
  height = 500;
const horizon =
  "M0 0H540V375L515 372L488 376V386H475V467H454V460H449V423H445V460H438V466H424L419 454H300V454H289V445L283 444V426H281V444H267V425H264V444H261V454H249V457Q179 451 85 388L71 391L48 390L0 421Z";
const tower =
  "M356 7H359L362 31L364 96L367 99V131L374 136L375 180L372 186L379 246L385 251L388 284H384L394 336L407 341L403 367H392Q401 432 440 505H288Q319 430 327 367H317L313 340L326 337L336 284H331L336 250L343 246L347 184L343 178V136L351 131V99L354 95Z";
function surface(w = width, h = height) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d")!;
}

function separate(print: HTMLImageElement, night: boolean) {
  const sky = surface();
  const disc = surface();
  // Ellipses fitted to the unobstructed rim of each original print, in patch pixels.
  const [x, y, rx, ry, angle] = night
    ? ([282.26, 279.11, 183.09, 176.48, -0.04664] as const)
    : ([286.09, 283.7, 189.01, 174.76, -0.26316] as const);
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  // Sample unoccupied sky from the same print, retaining the paper texture.
  sky.drawImage(print, 268, top, width, height, 0, 0, width, height);
  disc.drawImage(print, -left, -top);
  const pixels = disc.getImageData(0, 0, width, height);
  const source = pixels.data.slice();
  // Borrow pigment inside the disc only. Never carry a piece of sky, cloud or steel with it.
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const k = (j * width + i) * 4;
      const dx = i - x,
        dy = j - y;
      const r = Math.hypot((dx * cos + dy * sin) / rx, (dy * cos - dx * sin) / ry);
      const alpha = Math.min(1, Math.max(0, 0.5 + (1 - r) * 118));
      pixels.data[k + 3] = 255 * alpha;
      if (!alpha) continue;
      // Keep every exposed part of the print, including the moon's dark patches.
      // The tower and roofline stay in front throughout the vertical translation.
      // Only fill cloud strokes and projecting tower details.
      const deck =
        (j >= 317 && j <= 369 && i >= 310 && i <= 409) ||
        (j >= 243 && j <= 286 && i >= 329 && i <= 391) ||
        (j >= 130 && j <= 185 && i >= 340 && i <= 378);
      const cloudRow =
        j >= 236 && j <= 254 && i > 378
          ? 235
          : j >= 266 && j <= 296 && i < 246
            ? 265
            : j >= 335 && j <= 354 && i < 315
              ? 334
              : 0;
      const rim = smooth((r - 0.967) / 0.017);
      if (!deck && !cloudRow && !rim) continue;
      // Use the nearest unobscured horizontal strip for narrow cloud strokes.
      let sampleX = i;
      let sampleY = cloudRow ? cloudRow - Math.round((j - cloudRow) * 0.62) : j;
      if (deck) {
        sampleX = 255 + (i % 47);
        sampleY = j >= 317 ? 302 + (j % 29) : j;
      }
      if (rim && !deck) {
        sampleX = Math.round(x + (i - x) * 0.91);
        sampleY = Math.round(y + (j - y) * 0.91);
        if (sampleY >= 235 && sampleY <= 252 && sampleX > 377) sampleY -= 19;
        if (sampleY >= 265 && sampleY <= 296 && sampleX < 250) sampleY -= 35;
        if (sampleY >= 335 && sampleY <= 355) sampleY = 331;
      }
      const cloudWeight = cloudRow
        ? night
          ? smooth((99 - (source[k]! - source[k + 2]!)) / 30)
          : smooth((source[k + 1]! - 90) / 75)
        : 0;
      const weight = deck ? 1 : Math.max(cloudWeight, rim);
      const sample = (sampleY * width + sampleX) * 4;
      for (let c = 0; c < 3; c++)
        pixels.data[k + c] = source[k + c]! * (1 - weight) + source[sample + c]! * weight;
    }
  disc.putImageData(pixels, 0, 0);
  return { sky: sky.canvas, disc: disc.canvas };
}

// Feather the patch into the surrounding print. Preserve the painted clouds in place.
function skyMask(day: HTMLImageElement, night: HTMLImageElement) {
  const mask = surface();
  mask.drawImage(day, -left, -top);
  const data = mask.getImageData(0, 0, width, height);
  mask.drawImage(night, -left, -top);
  const moon = mask.getImageData(0, 0, width, height).data;
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const k = (j * width + i) * 4;
      const cloud =
        (j >= 238 && j <= 252 && i > 400) ||
        (j >= 269 && j <= 296 && i < 244) ||
        (j >= 337 && j <= 353 && i < 314);
      const overDisc = Math.hypot((i - 286) / 189, (j - 282) / 174) < 0.993;
      const cloudOpacity = cloud
        ? overDisc
          ? smooth((data.data[k + 1]! - 139) / 83)
          : smooth((moon[k + 1]! - 48) / 85)
        : 0;
      // The small wisp east of the moon continues outside the animated patch.
      // Let the original prints supply both halves, including the faint edges.
      const eastCloud = smooth((i - 475) / 10) * smooth((j - 274) / 9) * smooth((308 - j) / 10);
      const leftEdge = 28 + 55 * smooth((246 - j) / 50);
      data.data[k + 3] =
        255 *
        (1 - eastCloud) *
        (1 - cloudOpacity) *
        smooth(Math.min((i - leftEdge) / 28, (width - i) / 56, (j - 15) / 76));
    }
  mask.putImageData(data, 0, 0);
  mask.globalCompositeOperation = "destination-in";
  mask.fill(new Path2D(horizon));
  mask.globalCompositeOperation = "destination-out";
  mask.fill(new Path2D(tower));
  return mask.canvas;
}

function smooth(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function compositor(
  canvas: HTMLCanvasElement,
  day: HTMLImageElement,
  night: HTMLImageElement,
) {
  const ctx = canvas.getContext("2d")!;
  const sun = separate(day, false),
    moon = separate(night, true);
  const patch = surface();
  const mask = skyMask(day, night);
  const amber = patch.createRadialGradient(270, 403, 10, 270, 403, 245);
  amber.addColorStop(0, "rgba(255,146,44,.82)");
  amber.addColorStop(1, "rgba(248,98,28,0)");
  // The halo leads the moon over the ridge, then yields to the printed glow.
  const halo = patch.createRadialGradient(282, 279, 166, 282, 279, 270);
  halo.addColorStop(0, "rgba(255,230,164,.48)");
  halo.addColorStop(0.44, "rgba(255,228,165,.14)");
  halo.addColorStop(1, "rgba(255,228,165,0)");
  const sunset = ctx.createLinearGradient(0, 0, 0, 745);
  sunset.addColorStop(0, "rgba(40,47,80,.32)");
  sunset.addColorStop(0.72, "rgba(255,131,62,.51)");
  sunset.addColorStop(1, "rgba(255,143,49,0)");
  const shade = ctx.createLinearGradient(0, 0, 1020, 0);
  shade.addColorStop(0, "#13243c");
  shade.addColorStop(0.7, "#25314a");
  shade.addColorStop(1, "rgba(35,40,60,0)");
  return (t: number) => {
    const blend = smooth((t - 0.1) / 0.74);
    // Transfer texture at the original coordinates only. Never expose the printed
    // rim underneath a translated disc, even on a mid-flight reversal.
    const travel = Math.min(t, 1 - t);
    const handoff = 0.025;
    const edge = smooth(travel / handoff);
    ctx.drawImage(day, 0, 0);
    ctx.globalAlpha = blend;
    ctx.drawImage(night, 0, 0);
    ctx.globalAlpha = Math.sin(t * Math.PI) ** 4;
    ctx.fillStyle = sunset;
    ctx.fillRect(0, 0, 1672, 745);
    ctx.globalAlpha = 0.68 * smooth((t - 0.32) / 0.16) * (1 - smooth((t - 0.48) / 0.36));
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 1020, 941);
    ctx.globalAlpha = 1;
    patch.drawImage(sun.sky, 0, 0);
    patch.globalAlpha = blend;
    patch.drawImage(moon.sky, 0, 0);
    patch.globalAlpha = Math.sin(t * Math.PI) ** 4;
    patch.save();
    patch.translate(-left, -top);
    patch.fillStyle = sunset;
    patch.fillRect(left, top, width, height);
    patch.restore();
    patch.globalAlpha = Math.sin(t * Math.PI) ** 3;
    patch.fillStyle = amber;
    patch.fillRect(0, 0, width, height);
    patch.globalAlpha = 1;
    // The two prints have slightly different centres. Each disc keeps its own
    // native x coordinate throughout, with zero vertical velocity at rest.
    const distance = Math.max(0, travel - handoff) / (0.49 - handoff);
    const drop = 410 * distance * distance * (2 - distance);
    if (t > 0.45) {
      patch.save();
      patch.translate(0, Math.min(drop, 354));
      patch.globalAlpha = smooth((t - 0.45) / 0.115) * (0.23 + 0.77 * smooth(drop / 140));
      patch.fillStyle = halo;
      patch.fillRect(0, -280, width, 840);
      patch.restore();
    }
    patch.drawImage(t < 0.5 ? sun.disc : moon.disc, 0, drop);
    patch.globalCompositeOperation = "destination-in";
    patch.drawImage(mask, 0, 0);
    patch.globalCompositeOperation = "source-over";
    // Keep the outer sky, birds and print grain intact beyond the swept area.
    ctx.save();
    ctx.translate(left, top);

    ctx.globalAlpha = edge;
    ctx.drawImage(patch.canvas, 0, 0);
    ctx.restore();
    return smooth((t - 0.17) / 0.45);
  };
}
