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

// The 3D board (three.js, ~140 KB gz) loads on the first sign of a person (mouse move, tap, key, gamepad) or
// after 10 s, so first paint stays instant; the 2D board draws until then. It stays 2D without a hardware GPU
// (software GL runs the 3D scene at ~3 fps), with ?flat=1, or if WebGL fails; ?3d=1 forces 3D.
const q3d = new URLSearchParams(location.search);
if (!q3d.has("flat")) {
  const WAKE = ["pointermove", "pointerdown", "keydown", "touchstart", "gamepadconnected"];
  let started = false;
  const load3d = () => {
    if (started) return;
    started = true;
    for (const ev of WAKE) removeEventListener(ev, load3d);
    if (!q3d.has("3d") && !hasHardwareGL()) return;
    import("./game/render3d")
      .then((m) => {
        director.renderer3d = m.create3D(canvas.parentElement!, canvas);
      })
      .catch(() => undefined);
  };
  for (const ev of WAKE) addEventListener(ev, load3d, { passive: true });
  addEventListener("load", () => setTimeout(load3d, 10_000));
}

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

function hasHardwareGL() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2") ?? document.createElement("canvas").getContext("webgl");
    if (!gl) return false;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}
