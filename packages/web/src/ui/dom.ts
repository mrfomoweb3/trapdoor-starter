type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

/** Tiny element builder. Text goes through textContent only: chain data never touches innerHTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
    else if (k === "class") el.className = String(v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const overlay = () => document.getElementById("overlay")!;

export function show(node: Node | null) {
  const o = overlay();
  o.replaceChildren(...(node ? [node] : []));
  o.classList.toggle("open", !!node);
  if (!node && document.activeElement instanceof HTMLElement) document.activeElement.blur(); // Space must dash, not click
  // move focus into dialogs for keyboard / screen-reader users
  const focusable = o.querySelector<HTMLElement>("[autofocus]") ?? o.querySelector<HTMLElement>("button");
  focusable?.focus({ preventScroll: true });
}

export function link(href: string, text: string) {
  return h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}

export const short = (hex: string, n = 6) => (hex.length > 2 * n + 2 ? `${hex.slice(0, n + 2)}…${hex.slice(-n)}` : hex);
