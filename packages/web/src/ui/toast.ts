import { h } from "./dom";

export function toast(text: string, kind: "info" | "good" | "bad" = "info", ms = 3200) {
  const box = document.getElementById("toasts")!;
  const el = h("div", { class: `toast ${kind}`, role: "status" }, text);
  box.append(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 400);
  }, ms);
}
