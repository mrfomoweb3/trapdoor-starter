import { GRID, PLAYER_COLORS, RADIUS, TILE_PX } from "../config";
import type { World } from "./world";

export type View = {
  tremble: boolean; // REVEAL_WAIT
  dropT: number; // seconds since DROP began, -1 if not dropping
  cursor: number | null; // sabotage cursor tile
  picks: number[]; // sabotage picks (only shown to the saboteur)
  dim: boolean; // board behind a menu
  confetti: boolean;
};

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const BOARD = GRID * TILE_PX;

let confetti: { x: number; y: number; vx: number; vy: number; c: string; r: number; vr: number }[] = [];

export function fitCanvas(canvas: HTMLCanvasElement) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  return { w: canvas.width, h: canvas.height, dpr };
}

export function render(canvas: HTMLCanvasElement, w: World, v: View) {
  const ctx = canvas.getContext("2d")!;
  const { w: cw, h: ch, dpr } = fitCanvas(canvas);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0f1630";
  ctx.fillRect(0, 0, cw, ch);

  // board fits the space under the HUD
  const top = 84 * dpr;
  const pad = 16 * dpr;
  const size = Math.max(100, Math.min(cw - pad * 2, ch - top - pad * 2));
  const s = size / BOARD;
  let ox = (cw - size) / 2;
  let oy = top + (ch - top - size) / 2;
  if (!reducedMotion.matches && w.shake > 0) {
    ox += (Math.random() - 0.5) * w.shake * 14 * dpr;
    oy += (Math.random() - 0.5) * w.shake * 14 * dpr;
  }
  ctx.setTransform(s, 0, 0, s, ox, oy);
  const T = TILE_PX;

  // frame
  ctx.fillStyle = "#1b2550";
  roundRect(ctx, -14, -14, BOARD + 28, BOARD + 28, 18);
  ctx.fill();

  const floor = w.revealFloor;
  const open = v.dropT >= 0 ? Math.min(1, v.dropT / 0.35) : 0;
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const t = r * GRID + c;
      let x = c * T;
      let y = r * T;
      if (v.tremble && !reducedMotion.matches) {
        x += (Math.random() - 0.5) * 3;
        y += (Math.random() - 0.5) * 3;
      }
      const trap = floor !== null && ((floor >> BigInt(t)) & 1n) === 1n;
      if (trap && v.dropT >= 0) {
        // open trapdoor: dark pit with two flaps swinging down
        ctx.fillStyle = "#05070f";
        ctx.fillRect(x + 2, y + 2, T - 4, T - 4);
        ctx.fillStyle = "#b9a77f";
        const fw = (T / 2 - 2) * (1 - open);
        ctx.fillRect(x + 2, y + 2, fw, T - 4);
        ctx.fillRect(x + T - 2 - fw, y + 2, fw, T - 4);
        continue;
      }
      ctx.fillStyle = (r + c) % 2 ? "#f3e9d2" : "#ede1c4";
      ctx.fillRect(x + 2, y + 2, T - 4, T - 4);
      if (trap && v.dropT < 0) {
        // revealed but not yet dropping: outline
        ctx.strokeStyle = "#ff5a5a";
        ctx.lineWidth = 4;
        ctx.strokeRect(x + 5, y + 5, T - 10, T - 10);
      }
    }
  }

  // scanned rows (shape + colour for colour-blind safety)
  for (const sc of w.scans) {
    const y = sc.row * T;
    if (sc.bits === null) {
      const sweep = ((w.clock - sc.startedAt) * 1.2) % 1;
      ctx.fillStyle = "rgba(57,255,136,0.18)";
      ctx.fillRect(0, y, BOARD, T);
      ctx.fillStyle = "rgba(57,255,136,0.55)";
      ctx.fillRect(sweep * BOARD - 10, y, 20, T);
      continue;
    }
    for (let c = 0; c < GRID; c++) {
      const trap = (sc.bits >> c) & 1;
      const x = c * T;
      ctx.fillStyle = trap ? "rgba(255,70,70,0.55)" : "rgba(40,200,110,0.45)";
      ctx.fillRect(x + 2, y + 2, T - 4, T - 4);
      ctx.strokeStyle = trap ? "#7a0d0d" : "#0b5a2f";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      const cx = x + T / 2;
      const cy = y + T / 2;
      if (trap) {
        ctx.moveTo(cx - 12, cy - 12);
        ctx.lineTo(cx + 12, cy + 12);
        ctx.moveTo(cx + 12, cy - 12);
        ctx.lineTo(cx - 12, cy + 12);
      } else {
        ctx.moveTo(cx - 13, cy);
        ctx.lineTo(cx - 3, cy + 10);
        ctx.lineTo(cx + 14, cy - 10);
      }
      ctx.stroke();
    }
  }

  // sabotage picker
  if (v.cursor !== null) {
    for (const t of v.picks) {
      const x = (t % GRID) * T;
      const y = Math.floor(t / GRID) * T;
      ctx.fillStyle = "rgba(160,40,200,0.55)";
      ctx.fillRect(x + 2, y + 2, T - 4, T - 4);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 30px system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("☠", x + T / 2, y + T / 2);
    }
    const x = (v.cursor % GRID) * T;
    const y = Math.floor(v.cursor / GRID) * T;
    ctx.strokeStyle = "#c04cff";
    ctx.lineWidth = 6;
    ctx.strokeRect(x + 3, y + 3, T - 6, T - 6);
  }

  // coins
  for (const c of w.coins) {
    const pop = Math.min(1, (w.clock - c.born) * 4);
    const bob = Math.sin(w.clock * 4 + c.x * 3) * 3;
    ctx.fillStyle = "#c9961a";
    circle(ctx, c.x * T, c.y * T + bob + 2, 13 * pop);
    ctx.fillStyle = "#ffd54a";
    circle(ctx, c.x * T, c.y * T + bob, 13 * pop);
    ctx.fillStyle = "#fff3b0";
    circle(ctx, c.x * T - 4, c.y * T + bob - 4, 4 * pop);
  }
  // scanner pickups
  for (const k of w.pickups) {
    const pulse = 1 + Math.sin(w.clock * 6) * 0.12;
    ctx.save();
    ctx.translate(k.x * T, k.y * T);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = "#39ff88";
    ctx.shadowColor = "#39ff88";
    ctx.shadowBlur = 20;
    ctx.fillRect(-12 * pulse, -12 * pulse, 24 * pulse, 24 * pulse);
    ctx.restore();
    ctx.fillStyle = "#06331a";
    ctx.font = "bold 16px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("S", k.x * T, k.y * T + 1);
  }

  // players
  const order = [...w.players].sort((a, b) => a.y - b.y);
  for (const p of order) {
    const col = PLAYER_COLORS[p.slot];
    let scale = 1;
    let rot = 0;
    if (p.fell && v.dropT >= 0) {
      const k = Math.min(1, Math.max(0, (v.dropT - 0.2) / 0.9));
      scale = 1 - k;
      rot = k * Math.PI * 2.5;
      if (scale <= 0.01) continue;
    }
    const bounce = !p.fell && v.dropT > 0.5 ? Math.abs(Math.sin((v.dropT - 0.5) * 8)) * Math.max(0, 1 - (v.dropT - 0.5) / 1.5) * 12 : 0;
    const R = RADIUS * T;
    const sq = p.squash * 0.25;
    ctx.save();
    ctx.translate(p.x * T, p.y * T - bounce);
    // shadow
    if (!p.fell || v.dropT < 0) {
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.beginPath();
      ctx.ellipse(0, R * 0.8 + bounce, R * 0.95, R * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.rotate(rot);
    ctx.scale(scale * (1 + sq), scale * (1 - sq));
    ctx.fillStyle = col.dark;
    circle(ctx, 0, 3, R);
    ctx.fillStyle = col.fill;
    circle(ctx, 0, 0, R);
    // eyes look where the player faces
    const ex = p.fx * 5;
    const ey = p.fy * 5;
    ctx.fillStyle = "#fff";
    circle(ctx, -7 + ex, -4 + ey, 5.5);
    circle(ctx, 7 + ex, -4 + ey, 5.5);
    ctx.fillStyle = "#111";
    circle(ctx, -7 + ex * 1.4, -4 + ey * 1.4, 2.5);
    circle(ctx, 7 + ex * 1.4, -4 + ey * 1.4, 2.5);
    // shape mark (not colour-only)
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = "bold 13px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(col.mark, 0, 11);
    ctx.restore();
    if (p.scanner) {
      ctx.fillStyle = "#39ff88";
      ctx.font = "bold 14px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("◆ SCAN", p.x * T, p.y * T - R - 12);
    }
  }

  // particles
  for (const q of w.particles) {
    ctx.globalAlpha = 1 - q.life / q.max;
    ctx.fillStyle = q.color;
    circle(ctx, q.x * T, q.y * T, q.size * T);
  }
  ctx.globalAlpha = 1;

  if (v.dim) {
    ctx.fillStyle = "rgba(15,22,48,0.6)";
    ctx.fillRect(-20, -20, BOARD + 40, BOARD + 40);
  }

  // confetti in screen space
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (v.confetti && !reducedMotion.matches) {
    if (confetti.length < 160)
      for (let i = 0; i < 4; i++)
        confetti.push({
          x: Math.random() * cw,
          y: -10,
          vx: (Math.random() - 0.5) * 2,
          vy: 2 + Math.random() * 3,
          c: PLAYER_COLORS[Math.floor(Math.random() * 4)].fill,
          r: Math.random() * 6,
          vr: (Math.random() - 0.5) * 0.3,
        });
    for (const k of confetti) {
      k.x += k.vx * dpr;
      k.y += k.vy * dpr;
      k.r += k.vr;
      ctx.save();
      ctx.translate(k.x, k.y);
      ctx.rotate(k.r);
      ctx.fillStyle = k.c;
      ctx.fillRect(-4 * dpr, -2 * dpr, 8 * dpr, 4 * dpr);
      ctx.restore();
    }
    confetti = confetti.filter((k) => k.y < ch + 20);
  } else confetti = [];
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
  ctx.fill();
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
