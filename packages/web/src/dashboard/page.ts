/**
 * What the page itself needs on a phone. The account service serves the page with a plain viewport, so the rest is
 * asked for here: the whole screen up to its round corners, a page that gets smaller with the keyboard, and a bar of
 * the browser in the colour of the page.
 */
export function fitScreen(): void {
  const head = (name: string) => {
    const found = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (found) return found;
    const made = document.createElement("meta");
    made.name = name;
    document.head.append(made);
    return made;
  };
  head("viewport").content = "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content";
  // A number or a date in a reply is not a telephone number.
  head("format-detection").content = "telephone=no, date=no, address=no, email=no";

  const root = document.documentElement;
  const colour = () => (head("theme-color").content = getComputedStyle(root).getPropertyValue("--color-canvas").trim());
  colour();
  new MutationObserver(colour).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  // Safari on an iPhone lays its keyboard over the page and moves the page under it. The dashboard then takes the part
  // that is left. A page that the person made larger with two fingers is left as it is.
  const seen = window.visualViewport;
  if (!seen) return;
  let waits = 0;
  const fit = () => {
    waits = 0;
    const covered = seen.scale < 1.02 && innerHeight - seen.height > 60;
    root.style.setProperty("--desk-height", covered ? `${seen.height}px` : "100dvh");
    root.style.setProperty("--desk-top", covered ? `${seen.offsetTop}px` : "0px");
    root.toggleAttribute("data-keyboard", covered);
    // The field that the person writes in stays in sight when the keyboard takes its place.
    if (document.activeElement?.matches("textarea, input:not([type=radio], [type=checkbox])")) document.activeElement.scrollIntoView({ block: "nearest" });
  };
  const soon = () => (waits ||= requestAnimationFrame(fit));
  seen.addEventListener("resize", soon);
  seen.addEventListener("scroll", soon);
  fit();
}
