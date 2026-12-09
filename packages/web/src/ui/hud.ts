import { PLAYER_COLORS } from "../config";
import type { Player } from "../game/world";
import { h } from "./dom";

export type HudState = {
  visible: boolean;
  round: number;
  rounds: number;
  timeLeft: number | null;
  banner: string;
  slow: boolean;
  onchain: boolean;
  players: Player[];
  onVerify: () => void;
};

let lastKey = "";

/** Rebuilt only when something visible changed (cheap enough at 60 fps). */
export function renderHud(s: HudState) {
  const el = document.getElementById("hud")!;
  const key = JSON.stringify([
    s.visible,
    s.round,
    s.rounds,
    s.timeLeft === null ? null : Math.ceil(s.timeLeft),
    s.banner,
    s.slow,
    s.onchain,
    s.players.map((p) => [p.total, p.coinsRound, p.scanner, p.name]),
  ]);
  if (key === lastKey) return;
  lastKey = key;
  if (!s.visible) return void el.replaceChildren();

  const time = s.timeLeft === null ? "" : String(Math.max(0, Math.ceil(s.timeLeft)));
  const parts: (Node | null)[] = [
    h(
      "div",
      { class: "hud-top" },
      h("div", { class: "hud-round" }, `Round ${s.round}/${s.rounds}`),
      h("div", { class: `hud-time ${s.timeLeft !== null && s.timeLeft <= 5 ? "urgent" : ""}`, "aria-label": "seconds left" }, time),
      h(
        "div",
        { class: "hud-mode" },
        s.onchain ? h("span", { class: "badge chain" }, "Sepolia referee") : h("span", { class: "badge practice" }, "PRACTICE · not onchain"),
        h("button", { class: "ghost small", onclick: s.onVerify, title: "Verify this match onchain" }, "Verify"),
      ),
    ),
    h(
      "div",
      { class: "hud-players" },
      ...s.players.map((p) =>
        h(
          "div",
          { class: "chip", style: `--c:${PLAYER_COLORS[p.slot].fill}` },
          h("span", { class: "mark", "aria-hidden": "true" }, PLAYER_COLORS[p.slot].mark),
          h("span", { class: "name" }, p.name),
          h("span", { class: "score", title: "total score" }, String(p.total)),
          h("span", { class: "coins", title: "coins this round" }, `● ${p.coinsRound}`),
          p.scanner ? h("span", { class: "scan" }, "◆ scanner") : null,
        ),
      ),
    ),
    s.banner ? h("div", { class: "hud-banner" }, s.banner) : null,
    s.slow ? h("div", { class: "hud-slow" }, "The chain is slow. Hang tight, the result is still coming.") : null,
  ];
  el.replaceChildren(...parts.filter((n): n is Node => n !== null));
}
