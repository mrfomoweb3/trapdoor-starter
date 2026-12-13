import { PLAYER_COLORS } from "../config";
import { deviceLabel, type Device } from "../game/input";
import type { Player } from "../game/world";
import { h } from "./dom";

export type Stash = { state: "hidden" | "loading" | "shown" | "error"; value?: bigint; onReveal: () => void } | null;

/** The device's ERC-7984 Trapdoor Coin balance: encrypted onchain, decryptable by this key only. */
export function stashLine(s: Stash) {
  if (!s) return null;
  const text =
    s.state === "shown"
      ? `Your stash: ${s.value} TDC. Only you can see this number.`
      : s.state === "loading"
        ? "Decrypting your stash privately…"
        : s.state === "error"
          ? "Couldn't decrypt your stash. Try again."
          : "Your Trapdoor Coin stash is encrypted onchain.";
  return h(
    "p",
    { class: "stash", role: "status" },
    "🔒 ",
    text,
    s.state === "hidden" || s.state === "error" ? h("button", { class: "ghost small", onclick: s.onReveal }, "Reveal privately") : null,
  );
}

export function titleScreen(o: { status: string; onSolo: () => void; onCouch: () => void; onHow: () => void; onVerify: (() => void) | null; stash: Stash }) {
  return h(
    "div",
    { class: "panel title", role: "dialog", "aria-label": "Trapdoor" },
    h("h1", {}, "TRAPDOOR"),
    h("p", { class: "tag" }, "Run. Shove. Grab coins. At the buzzer, the floor decides."),
    h("p", { class: "sub" }, "The trapdoors are encrypted onchain. Nobody can see them: not you, not the host, not the dev."),
    h(
      "div",
      { class: "buttons" },
      h("button", { class: "primary", onclick: o.onSolo, autofocus: true }, "Play solo vs bots", h("small", {}, "A / Space / Enter")),
      h("button", { onclick: o.onCouch }, "Couch: 2–4 players", h("small", {}, "X / E")),
      h("button", { class: "ghost", onclick: o.onHow }, "How to play"),
      o.onVerify ? h("button", { class: "ghost", onclick: o.onVerify }, "Verify last match") : null,
    ),
    stashLine(o.stash),
    h("p", { class: "status", role: "status" }, o.status),
  );
}

export function howTo(extra?: Node | string) {
  return h(
    "div",
    { class: "panel howto", role: "dialog", "aria-label": "How to play" },
    h("h2", {}, "How to play"),
    h(
      "ol",
      {},
      h("li", {}, "45 seconds on an 8×8 floor. Grab coins (+1 each)."),
      h("li", {}, "Dash into people to shove them (A · Space · Right Ctrl)."),
      h("li", {}, "Pick up a green scanner and press X · E · Right Shift: your row lights up red ✕ (trap) or green ✓ (safe)."),
      h("li", {}, "BUZZER: everyone freezes. Stand on a trapdoor and you drop. Survivors get +3 plus their coins."),
      h("li", {}, "Lose a round and you secretly add 3 trapdoors to the next floor."),
      h("li", {}, "Every floor also hides an encrypted coin chest. If player 1 survives, it goes into your Trapdoor Coin stash, which only you can decrypt."),
    ),
    h("p", { class: "muted" }, "Move: left stick · WASD · Arrow keys. Pause: Start · Esc."),
    extra ? h("div", { class: "howto-extra", role: "status" }, extra) : null,
  );
}

export function lobbyScreen(o: {
  slots: (Device | null)[];
  totalPlayers: number;
  rounds: number;
  onPlayers: (d: number) => void;
  onRounds: (d: number) => void;
  onStart: () => void;
  onBack: () => void;
}) {
  const humans = o.slots.filter(Boolean).length;
  return h(
    "div",
    { class: "panel lobby", role: "dialog", "aria-label": "Couch lobby" },
    h("h2", {}, "Couch lobby"),
    h("p", {}, "Press A on a gamepad (or Space / Right Ctrl on the keyboard) to join. B / Backspace to leave."),
    h(
      "div",
      { class: "slots" },
      ...[0, 1, 2, 3].map((i) => {
        const d = o.slots[i];
        const bot = !d && i < o.totalPlayers;
        return h(
          "div",
          { class: `slot ${d ? "joined" : bot ? "bot" : "empty"}`, style: `--c:${PLAYER_COLORS[i].fill}` },
          h("div", { class: "mark" }, PLAYER_COLORS[i].mark),
          h("div", { class: "who" }, PLAYER_COLORS[i].name),
          h("div", { class: "dev" }, d ? deviceLabel(d) : bot ? "Bot" : "—"),
        );
      }),
    ),
    h(
      "div",
      { class: "settings" },
      h("span", {}, "Players"),
      h("button", { class: "small", onclick: () => o.onPlayers(-1), "aria-label": "fewer players" }, "−"),
      h("strong", {}, String(o.totalPlayers)),
      h("button", { class: "small", onclick: () => o.onPlayers(1), "aria-label": "more players" }, "+"),
      h("span", {}, "Rounds"),
      h("button", { class: "small", onclick: () => o.onRounds(-1), "aria-label": "fewer rounds" }, "−"),
      h("strong", {}, String(o.rounds)),
      h("button", { class: "small", onclick: () => o.onRounds(1), "aria-label": "more rounds" }, "+"),
    ),
    h(
      "div",
      { class: "buttons row" },
      h("button", { class: "ghost", onclick: o.onBack }, "Back"),
      h("button", { class: "primary", onclick: o.onStart, disabled: humans === 0 }, "Start (Start / Enter)"),
    ),
  );
}

export function modal(o: { title: string; body: string; primary: [string, () => void]; secondary?: [string, () => void] }) {
  return h(
    "div",
    { class: "panel modal", role: "alertdialog", "aria-label": o.title },
    h("h2", {}, o.title),
    h("p", {}, o.body),
    h(
      "div",
      { class: "buttons row" },
      o.secondary ? h("button", { class: "ghost", onclick: o.secondary[1] }, `${o.secondary[0]} (B)`) : null,
      h("button", { class: "primary", onclick: o.primary[1], autofocus: true }, `${o.primary[0]} (A)`),
    ),
  );
}

export function card(title: string, body: string, cls = "") {
  return h("div", { class: `panel card ${cls}`, role: "status" }, h("h2", {}, title), body ? h("p", {}, body) : null);
}

export function lookAway(saboteur: Player, onReady: () => void) {
  return h(
    "div",
    { class: "panel lookaway", role: "dialog", style: `--c:${PLAYER_COLORS[saboteur.slot].fill}` },
    h("h2", {}, "SABOTAGE"),
    h("p", { class: "big" }, `Everyone except ${saboteur.name}: look away!`),
    h("p", {}, `${saboteur.name}, you lost the last round. Hide 3 extra trapdoors in the next floor. They get encrypted and merged, so nobody will ever know which traps were yours.`),
    h("button", { class: "primary", onclick: onReady, autofocus: true }, "I'm ready (A / Space)"),
  );
}

export function resultsScreen(o: {
  round: number;
  rounds: number;
  players: Player[];
  verified: "pending" | "yes" | "no" | "practice" | "error";
  onNext: () => void;
  onVerify: () => void;
  last: boolean;
  chest: "won" | "pending" | null;
}) {
  const badge =
    o.verified === "yes"
      ? h("span", { class: "badge chain" }, "✓ Verified onchain")
      : o.verified === "pending"
        ? h("span", { class: "badge pending" }, "Settling onchain…")
        : o.verified === "practice"
          ? h("span", { class: "badge practice" }, "Practice · not onchain")
          : o.verified === "error"
            ? h("span", { class: "badge bad" }, "Settlement retrying…")
            : h("span", { class: "badge bad" }, "✗ Mismatch");
  const sorted = [...o.players].sort((a, b) => b.total - a.total);
  return h(
    "div",
    { class: "panel results", role: "dialog", "aria-label": `Round ${o.round} results` },
    h("h2", {}, `Round ${o.round} of ${o.rounds}`, " ", badge),
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, h("th", {}, "Player"), h("th", {}, "Round"), h("th", {}, "Total"))),
      h(
        "tbody",
        {},
        ...sorted.map((p) =>
          h(
            "tr",
            { class: p.fell ? "fell" : "" },
            h("td", { style: `color:${PLAYER_COLORS[p.slot].fill}` }, `${PLAYER_COLORS[p.slot].mark} ${p.name}`),
            h("td", {}, p.fell ? "fell 🕳️" : `+3 +${p.coinsRound}`),
            h("td", {}, String(p.total)),
          ),
        ),
      ),
    ),
    o.chest === "won"
      ? h("p", { class: "stash" }, "🔒 Player 1 survived: this floor's hidden chest (1–16 TDC) went into your encrypted stash.")
      : o.chest === "pending"
        ? h("p", { class: "stash muted" }, "🔒 Player 1 survived: the hidden chest is added when the round settles onchain.")
        : null,
    h(
      "div",
      { class: "buttons row" },
      h("button", { class: "ghost", onclick: o.onVerify }, "Verify this round"),
      h("button", { class: "primary", onclick: o.onNext, autofocus: true }, o.last ? "Final scores (A / Enter)" : "Next round (A / Enter)"),
    ),
  );
}

export function matchEndScreen(o: { players: Player[]; winners: number[]; onAgain: () => void; onTitle: () => void; onVerify: () => void; stash: Stash }) {
  const names = o.winners.map((i) => o.players[i].name).join(" & ");
  const sorted = [...o.players].sort((a, b) => b.total - a.total);
  return h(
    "div",
    { class: "panel results", role: "dialog", "aria-label": "Match over" },
    h("h1", {}, o.winners.length > 1 ? `${names} share the win!` : `${names} wins!`),
    h("ol", { class: "final" }, ...sorted.map((p) => h("li", { style: `color:${PLAYER_COLORS[p.slot].fill}` }, `${PLAYER_COLORS[p.slot].mark} ${p.name}: ${p.total}`))),
    stashLine(o.stash),
    h(
      "div",
      { class: "buttons row" },
      h("button", { class: "ghost", onclick: o.onTitle }, "Title (B)"),
      h("button", { class: "ghost", onclick: o.onVerify }, "Verify match"),
      h("button", { class: "primary", onclick: o.onAgain, autofocus: true }, "Rematch (A)"),
    ),
  );
}
