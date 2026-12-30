/**
 * The few parts of a browser's page that React needs to draw into it, so that a test can follow a part of the
 * dashboard while it changes: which elements stay, which are made anew, and where the focus is. No layout, no styles.
 */
export class TinyNode {
  parentNode: TinyNode | null = null;
  childNodes: TinyNode[] = [];
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty: () => {} };
  attributes = new Map<string, string>();
  private words = "";
  private readonly heard = new Map<string, Set<(event: unknown) => void>>();

  constructor(
    readonly ownerDocument: TinyDocument | null,
    readonly nodeType: number,
    readonly nodeName: string,
    words = "",
  ) {
    this.words = words;
  }
  get tagName() {
    return this.nodeName;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling() {
    const beside = this.parentNode?.childNodes ?? [];
    return beside[beside.indexOf(this) + 1] ?? null;
  }
  get nodeValue() {
    return this.words;
  }
  set nodeValue(words: string) {
    this.words = words;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.words : this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(words: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (words !== "") this.appendChild(new TinyNode(this.ownerDocument, 3, "#text", words));
  }
  appendChild(child: TinyNode) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: TinyNode, before: TinyNode | null) {
    // A browser that moves an element takes it out first, which drops the focus in it, as here.
    child.parentNode?.removeChild(child);
    this.childNodes.splice(before === null ? this.childNodes.length : this.childNodes.indexOf(before), 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: TinyNode) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    const page = this.ownerDocument;
    if (page?.activeElement && child.contains(page.activeElement)) page.activeElement = page.body;
    return child;
  }
  contains(other: TinyNode | null): boolean {
    for (let at = other; at !== null; at = at.parentNode) if (at === this) return true;
    return false;
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  closest() {
    return null;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  /** What a press does: the element's own handler, as React keeps it on the element. */
  press() {
    const props = Object.entries(this).find(([name]) => name.startsWith("__reactProps"))?.[1] as { onClick?: (event: { detail: number }) => void } | undefined;
    props?.onClick?.({ detail: 1 });
  }
  addEventListener(name: string, hear: (event: unknown) => void) {
    this.heard.set(name, (this.heard.get(name) ?? new Set()).add(hear));
  }
  removeEventListener(name: string, hear: (event: unknown) => void) {
    this.heard.get(name)?.delete(hear);
  }
  /** Tell everything that listens here, as the browser does. */
  tell(name: string, event: Record<string, unknown> = {}) {
    for (const hear of this.heard.get(name) ?? []) hear({ type: name, ...event });
  }
  /** Every element under this one that `is` says yes to, in the order of the page. */
  all(is: (node: TinyNode) => boolean): TinyNode[] {
    return this.childNodes.flatMap((child) => [...(is(child) ? [child] : []), ...child.all(is)]);
  }
}

export class TinyDocument extends TinyNode {
  body: TinyNode;
  activeElement: TinyNode;
  defaultView: unknown = null;

  constructor() {
    super(null, 9, "#document");
    this.body = this.activeElement = this.createElement("body");
    this.appendChild(this.body);
  }
  createElement(name: string) {
    return new TinyNode(this, 1, name.toUpperCase());
  }
  createElementNS(space: string, name: string) {
    return Object.assign(new TinyNode(this, 1, name), { namespaceURI: space });
  }
  createTextNode(words: string) {
    return new TinyNode(this, 3, "#text", words);
  }
}
