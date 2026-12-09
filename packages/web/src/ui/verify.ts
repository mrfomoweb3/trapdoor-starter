import { addressUrl, EXPLORER, PLAYER_COLORS, REPO_URL, txUrl } from "../config";
import { fellMaskFor, rowBitsOf, type MatchLog, type RoundLog } from "../chain/log";
import { h, link, short } from "./dom";

const txLink = (hash: string | undefined, label: string) =>
  hash ? h("li", {}, `${label}: `, link(txUrl(hash), short(hash)), " ↗") : null;

const secs = (ms?: number) => (ms === undefined ? "–" : `${(ms / 1000).toFixed(1)}s`);

function floorGrid(r: RoundLog, log: MatchLog) {
  const floor = r.revealedFloor ? BigInt(r.revealedFloor) : null;
  const cells: HTMLElement[] = [];
  for (let t = 0; t < 64; t++) {
    const trap = floor !== null && ((floor >> BigInt(t)) & 1n) === 1n;
    const who = (r.positions ?? []).map((p, i) => (p === t ? i : -1)).filter((i) => i >= 0);
    cells.push(
      h(
        "div",
        { class: `cell ${floor === null ? "unknown" : trap ? "trap" : "safe"}`, title: `tile ${t}${trap ? " · trapdoor" : ""}` },
        ...who.map((i) =>
          h("span", { class: "pos", style: `--c:${PLAYER_COLORS[i].fill}`, title: log.playerNames[i] ?? "" }, PLAYER_COLORS[i].mark),
        ),
      ),
    );
  }
  return h("div", { class: "grid8", role: "img", "aria-label": "revealed floor; red tiles are trapdoors" }, ...cells);
}

function roundCard(r: RoundLog, log: MatchLog) {
  const floor = r.revealedFloor ? BigInt(r.revealedFloor) : null;
  const local = floor !== null && r.positions ? fellMaskFor(floor, r.positions) : null;
  const chainMask = r.fellMaskChain;
  const fallers = (mask: number) =>
    (r.positions ?? []).map((_, i) => ((mask >> i) & 1 ? log.playerNames[i] : null)).filter(Boolean).join(", ") || "nobody";

  let verdict: Node;
  if (log.mode === "practice") verdict = h("p", { class: "warn" }, "Practice round: local floor, not onchain.");
  else if (r.settleTx && local !== null && chainMask === local)
    verdict = h("p", { class: "ok" }, `✓ Verified onchain. Fell: ${fallers(local)}. The contract's fellMask (${chainMask}) matches what this page recomputes from the revealed floor.`);
  else if (r.settleTx && local !== null) verdict = h("p", { class: "bad" }, `✗ Mismatch: chain fellMask ${chainMask}, recomputed ${local}.`);
  else if (r.settleError) verdict = h("p", { class: "bad" }, `Settlement pending (last error: ${r.settleError}). Anyone can settle this round with the KMS proof.`);
  else if (r.lockTx) verdict = h("p", { class: "warn" }, "Locked. Waiting for the KMS proof and settlement…");
  else verdict = h("p", { class: "muted" }, r.armTx ? "Armed. The floor is encrypted and nobody can read it." : "Not armed yet.");

  return h(
    "section",
    { class: "vround" },
    h("h3", {}, `Round ${r.index + 1}`, r.roundId ? h("span", { class: "muted" }, ` · roundId ${r.roundId}`) : null),
    h(
      "div",
      { class: "vbody" },
      floorGrid(r, log),
      h(
        "div",
        {},
        verdict,
        h(
          "ul",
          { class: "txs" },
          txLink(r.armTx, "Arm (encrypted floor generated onchain)"),
          h("li", {}, `Sabotaged: ${r.sabotaged ? "yes (tiles stay secret forever)" : "no"}`),
          txLink(r.sabotageTx, "Sabotage"),
          ...r.scans.map((s) =>
            h(
              "li",
              {},
              `Scan row ${s.row + 1}: `,
              s.bits === undefined ? (s.error ? `failed (${s.error})` : "pending…") : s.bits.toString(2).padStart(8, "0").split("").reverse().join(""),
              floor !== null && s.bits !== undefined ? (rowBitsOf(floor, s.row) === s.bits ? " ✓ matches floor" : " ✗ differs") : "",
              s.tx ? " · " : "",
              s.tx ? link(txUrl(s.tx), short(s.tx)) : null,
            ),
          ),
          txLink(r.lockTx, "Lock (positions committed before the floor became decryptable)"),
          r.positions ? h("li", {}, `Positions: [${r.positions.join(", ")}] · coins [${(r.coins ?? []).join(", ")}] (coins are host-reported, capped at 20)`) : null,
          txLink(r.settleTx, "Settle (KMS proof checked by FHE.checkSignatures)"),
          floor !== null ? h("li", { class: "mono" }, `Revealed floor: 0x${floor.toString(16).padStart(16, "0")}`) : null,
          h(
            "li",
            { class: "muted" },
            `Timings: arm ${secs(r.timings.armMs)} · lock ${secs(r.timings.lockMs)} · decrypt ${secs(r.timings.decryptMs)} · settle ${secs(r.timings.settleMs)} · buzzer→drop ${secs(r.timings.buzzerToDropMs)}`,
          ),
        ),
      ),
    ),
  );
}

export function verifyPanel(log: MatchLog | null, onClose: () => void) {
  const body: Node[] = [];
  if (!log) body.push(h("p", {}, "No match yet. Play a round, then come back here."));
  else {
    body.push(
      h(
        "div",
        { class: "vhead" },
        log.mode === "chain" && log.contract
          ? h("p", {}, "Contract: ", link(addressUrl(log.contract), short(log.contract)), " on Sepolia ↗", log.matchId ? ` · matchId ${log.matchId}` : "", log.createTx ? " · " : "", log.createTx ? link(txUrl(log.createTx), "createMatch tx") : null)
          : h("p", { class: "warn" }, "This match was played in practice mode. Nothing here is onchain."),
      ),
      ...log.rounds.map((r) => roundCard(r, log)),
    );
    if (log.mode === "chain" && log.contract) {
      const first = log.rounds.find((r) => r.roundId);
      body.push(
        h(
          "section",
          { class: "vround" },
          h("h3", {}, "Check it yourself"),
          h("p", {}, "Open the contract's Read Contract tab on Etherscan and call:"),
          h("pre", { class: "mono" }, `getRound(${first?.roundId ?? "<roundId>"})  →  state 3 = Settled, revealedFloor, fellMask, positions`),
          h(
            "p",
            { class: "muted" },
            "settleRound only accepts the floor together with a KMS decryption proof (FHE.checkSignatures). A forged floor makes it revert, so the fellMask onchain is the real result. The floor was only made decryptable inside lockRound, after positions were stored.",
          ),
          h("p", {}, link(`${EXPLORER}/address/${log.contract}#readContract`, "Read Contract on Etherscan ↗"), REPO_URL ? " · " : "", REPO_URL ? link(REPO_URL, "Source on GitHub ↗") : null),
        ),
      );
    }
  }
  return h(
    "div",
    { class: "panel verify", role: "dialog", "aria-modal": "true", "aria-label": "Verify this match" },
    h("div", { class: "panel-head" }, h("h2", {}, "Verify"), h("button", { class: "ghost", onclick: onClose, autofocus: true }, "Close (Esc)")),
    ...body,
  );
}
