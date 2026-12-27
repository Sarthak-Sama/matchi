// scrollIntoView would also shift the clipped page shell around it, so move only its scroller.
export function scrollInPane(target: HTMLElement, behavior: ScrollBehavior) {
  let scroller = target.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
    scroller = scroller.parentElement;
  if (!scroller) return;
  const dock = scroller.querySelector<HTMLElement>(".homes-map-dock");
  const covered = dock && getComputedStyle(dock).position === "sticky" ? dock.offsetHeight : 0;
  const distance = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollBy({ top: distance - covered - 8, behavior });
}
