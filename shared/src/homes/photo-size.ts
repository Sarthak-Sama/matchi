// Able's adverts carry thumbnails. Its picture server makes any width from the same address, so
// each place on the page asks for the width it needs.
const ABLE_SIZED = /^(https:\/\/img\.able\.co\.jp\/[^?]*\?(?:[^#]*&)?resize=)\d+(?=:)/;

export function photoAt(url: string, width: number): string {
  return url.replace(ABLE_SIZED, `$1${width}`);
}
