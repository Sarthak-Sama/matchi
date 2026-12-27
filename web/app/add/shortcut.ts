// The script an iPhone Shortcut runs on a page the person has open in Safari. It copies what is on
// the page, without scripts, styles or anything typed into it, and hands it back to the Shortcut.
// It fetches nothing.
export const SHORTCUT_SCRIPT = `(async () => {
  const copy = document.body.cloneNode(true);
  copy.querySelectorAll("script,style,noscript,svg,iframe,template,input,select,textarea,video,canvas")
    .forEach((element) => element.remove());
  const keep = ["class", "href", "src", "data-src", "data-original", "data-lazy", "alt", "title",
    "colspan", "rowspan", "datetime"];
  copy.querySelectorAll("*").forEach((element) => {
    [...element.attributes].forEach(({ name }) => {
      if (!keep.includes(name)) element.removeAttribute(name);
    });
    if (element.hasAttribute("href")) element.setAttribute("href", element.href);
  });
  const page = JSON.stringify({ u: location.href, h: copy.innerHTML });
  const zipped = new Blob([page]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(zipped).arrayBuffer());
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768)
    text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  completion(btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""));
})();`;
