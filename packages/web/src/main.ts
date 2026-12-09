import "./styles.css";
import { Director } from "./director";
import { Gate } from "./gate";
import { installKeyboard } from "./game/input";
import { startLoop } from "./game/loop";
import { loadLog } from "./chain/log";
import { toast } from "./ui/toast";
import { toggleMute } from "./game/audio";

installKeyboard();
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const gate = new Gate();
const director = new Director(canvas, gate);
if (import.meta.env.DEV) (window as unknown as { __td: Director }).__td = director; // debugging only
startLoop(
  (dt) => director.update(dt),
  () => director.draw(),
);

addEventListener("keydown", (e) => {
  if (e.code === "KeyM" && !(e.target instanceof HTMLInputElement)) toast(toggleMute() ? "Sound off (M)" : "Sound on (M)");
});

// Lazy-load the chain + FHE SDK (~1.1 MB JS + WASM) after the title screen: on the first input, or after 3s,
// whichever comes first. Parsing it during load blocked the main thread (Lighthouse TBT 440 ms, perf 56).
let booted = false;
const bootOnce = () => {
  if (booted) return;
  booted = true;
  for (const ev of ["keydown", "pointerdown", "gamepadconnected"]) removeEventListener(ev, bootOnce);
  bootChain();
};
for (const ev of ["keydown", "pointerdown", "gamepadconnected"]) addEventListener(ev, bootOnce, { passive: true });
addEventListener("load", () => setTimeout(bootOnce, 3000));

function bootChain() {
  gate.start();
  // After a refresh, finish anything that was locked but not yet settled (settlement is permissionless).
  const prev = loadLog();
  if (prev?.mode === "chain" && prev.rounds.some((r) => r.lockTx && !r.settleTx)) {
    gate
      .ready()
      .then((boot) => boot.resumeSettlement(prev, () => undefined))
      .then((n) => n && toast(`Settled ${n} round${n > 1 ? "s" : ""} from your last session ✓`, "good"))
      .catch(() => undefined);
  }
}
