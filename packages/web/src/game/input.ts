export type Device = "kb1" | "kb2" | `pad${0 | 1 | 2 | 3}`;

export type PlayerInput = {
  x: number;
  y: number;
  dash: boolean; // edge
  scan: boolean; // edge
  start: boolean; // edge
  pause: boolean; // edge
  back: boolean; // edge
  /** discrete direction edges for menu / sabotage cursor */
  stepX: -1 | 0 | 1;
  stepY: -1 | 0 | 1;
};

export const IDLE: PlayerInput = { x: 0, y: 0, dash: false, scan: false, start: false, pause: false, back: false, stepX: 0, stepY: 0 };

const DEADZONE = 0.18;
const dz = (v: number) => (Math.abs(v) < DEADZONE ? 0 : v);

const KB = {
  kb1: { up: ["KeyW"], down: ["KeyS"], left: ["KeyA"], right: ["KeyD"], dash: ["Space"], scan: ["KeyE"], start: ["Enter"], pause: ["Escape"], back: ["Backspace"] },
  kb2: { up: ["ArrowUp"], down: ["ArrowDown"], left: ["ArrowLeft"], right: ["ArrowRight"], dash: ["ControlRight"], scan: ["ShiftRight"], start: ["NumpadEnter"], pause: ["Pause"], back: ["Delete"] },
} as const;

const held = new Set<string>();
const pressedSinceTick = new Set<string>();

export function installKeyboard() {
  addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    // a focused button handles its own Enter/Space (native click), so the game doesn't double-activate
    if (e.target instanceof HTMLButtonElement && (e.code === "Enter" || e.code === "Space" || e.code === "NumpadEnter")) return;
    // Arrow keys / space would scroll the page; Tab and modifiers stay native for accessibility.
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace"].includes(e.code)) e.preventDefault();
    if (!e.repeat) pressedSinceTick.add(e.code);
    held.add(e.code);
  });
  addEventListener("keyup", (e) => held.delete(e.code));
  addEventListener("blur", () => held.clear());
}

/** Call once per update tick after reading all devices. */
export function endTick() {
  pressedSinceTick.clear();
  tickCache.clear();
}

// Reads are memoized per tick: pad edges are computed against the previous poll, so reading a pad
// twice in one tick (menu + player) would otherwise swallow button presses.
const tickCache = new Map<Device, PlayerInput>();

const anyHeld = (codes: readonly string[]) => codes.some((c) => held.has(c));
const anyPressed = (codes: readonly string[]) => codes.some((c) => pressedSinceTick.has(c));

function readKeyboard(which: "kb1" | "kb2"): PlayerInput {
  const m = KB[which];
  let x = (anyHeld(m.right) ? 1 : 0) - (anyHeld(m.left) ? 1 : 0);
  let y = (anyHeld(m.down) ? 1 : 0) - (anyHeld(m.up) ? 1 : 0);
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  return {
    x,
    y,
    dash: anyPressed(m.dash),
    scan: anyPressed(m.scan),
    start: anyPressed(m.start),
    pause: anyPressed(m.pause),
    back: anyPressed(m.back),
    stepX: anyPressed(m.right) ? 1 : anyPressed(m.left) ? -1 : 0,
    stepY: anyPressed(m.down) ? 1 : anyPressed(m.up) ? -1 : 0,
  };
}

const padPrev = new Map<number, boolean[]>();
const padStickPrev = new Map<number, { x: number; y: number }>();

function readPad(index: number): PlayerInput | null {
  const pad = navigator.getGamepads?.()[index];
  if (!pad || !pad.connected) return null;
  const b = pad.buttons.map((x) => x.pressed);
  const last = padPrev.get(index) ?? [];
  const edge = (i: number) => !!b[i] && !last[i];
  padPrev.set(index, b);
  let x = dz(pad.axes[0] ?? 0);
  let y = dz(pad.axes[1] ?? 0);
  if (b[14]) x = -1;
  if (b[15]) x = 1;
  if (b[12]) y = -1;
  if (b[13]) y = 1;
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  // discrete steps: stick crossing 0.6 or d-pad edge
  const prevStick = padStickPrev.get(index) ?? { x: 0, y: 0 };
  const sx = x > 0.6 ? 1 : x < -0.6 ? -1 : 0;
  const sy = y > 0.6 ? 1 : y < -0.6 ? -1 : 0;
  padStickPrev.set(index, { x: sx, y: sy });
  return {
    x,
    y,
    dash: edge(0),
    scan: edge(2),
    start: edge(9),
    pause: edge(9),
    back: edge(1),
    stepX: (sx !== prevStick.x ? sx : 0) as -1 | 0 | 1,
    stepY: (sy !== prevStick.y ? sy : 0) as -1 | 0 | 1,
  };
}

export function read(device: Device): PlayerInput {
  const hit = tickCache.get(device);
  if (hit) return hit;
  const v = device === "kb1" || device === "kb2" ? readKeyboard(device) : (readPad(Number(device.slice(3))) ?? IDLE);
  tickCache.set(device, v);
  return v;
}

export function connectedPads(): Device[] {
  const pads = navigator.getGamepads?.() ?? [];
  const out: Device[] = [];
  for (let i = 0; i < 4; i++) if (pads[i]?.connected) out.push(`pad${i as 0 | 1 | 2 | 3}`);
  return out;
}

export function deviceLabel(d: Device): string {
  if (d === "kb1") return "Keyboard (WASD)";
  if (d === "kb2") return "Keyboard (Arrows)";
  const pad = navigator.getGamepads?.()[Number(d.slice(3))];
  const id = pad?.id ?? "";
  return /054c|playstation|dualsense|dualshock/i.test(id) ? "PlayStation pad" : /xbox|045e/i.test(id) ? "Xbox pad" : "Gamepad";
}

export function rumble(device: Device | null, ms = 220, strong = 0.8) {
  if (!device?.startsWith("pad")) return;
  const pad = navigator.getGamepads?.()[Number(device.slice(3))] as
    | (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } })
    | null;
  pad?.vibrationActuator?.playEffect?.("dual-rumble", { duration: ms, strongMagnitude: strong, weakMagnitude: strong / 2 }).catch(() => undefined);
}
