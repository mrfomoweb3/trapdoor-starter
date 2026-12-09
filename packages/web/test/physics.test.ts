import { describe, expect, it } from "vitest";
import { stepPlay } from "../src/game/physics";
import { makePlayer, makeWorld, resetRound } from "../src/game/world";
import { IDLE } from "../src/game/input";
import { MAX_SPEED, RADIUS } from "../src/config";

const world = () => {
  const w = makeWorld([makePlayer(0, false, "kb1"), makePlayer(1, true, null, "Greedy")]);
  resetRound(w);
  w.coins = [];
  return w;
};

describe("physics", () => {
  it("caps walking speed and keeps players inside the walls", () => {
    const w = world();
    for (let i = 0; i < 600; i++) stepPlay(w, [{ ...IDLE, x: -1 }, IDLE], 1 / 60);
    const p = w.players[0];
    expect(Math.hypot(p.vx, p.vy)).toBeLessThanOrEqual(MAX_SPEED + 1e-6);
    expect(p.x).toBeGreaterThanOrEqual(RADIUS);
  });

  it("half stick tilt walks at half speed", () => {
    const w = world();
    Object.assign(w.players[0], { x: 0.5, y: 4 });
    for (let i = 0; i < 60; i++) stepPlay(w, [{ ...IDLE, x: 0.5 }, IDLE], 1 / 60);
    expect(w.players[0].vx).toBeGreaterThan(MAX_SPEED * 0.45);
    expect(w.players[0].vx).toBeLessThanOrEqual(MAX_SPEED * 0.5 + 1e-6);
  });

  it("a dash into someone shoves them once", () => {
    const w = world();
    Object.assign(w.players[0], { x: 3, y: 3 });
    Object.assign(w.players[1], { x: 3.7, y: 3 });
    let peak = 0;
    stepPlay(w, [{ ...IDLE, x: 1, dash: true }, IDLE], 1 / 60);
    for (let i = 0; i < 5; i++) {
      stepPlay(w, [IDLE, IDLE], 1 / 60);
      peak = Math.max(peak, w.players[1].vx);
    }
    expect(peak).toBeGreaterThan(5);
    const shoves = w.events.filter((e) => e.type === "shove");
    expect(shoves.length).toBe(1);
  });

  it("scanners spawn at 10s and 25s; a row can only be scanned once", () => {
    const w = world();
    for (let i = 0; i < 60 * 26; i++) stepPlay(w, [IDLE, IDLE], 1 / 60);
    expect(w.scannerSpawnsDone).toBe(2);
    w.players[0].scanner = true;
    w.players[1].scanner = true;
    Object.assign(w.players[0], { x: 2.5, y: 4.5 });
    Object.assign(w.players[1], { x: 6.5, y: 4.5 });
    w.events = [];
    stepPlay(w, [{ ...IDLE, scan: true }, { ...IDLE, scan: true }], 1 / 60);
    expect(w.events.filter((e) => e.type === "scan").length).toBe(1);
    expect(w.events.filter((e) => e.type === "scanDenied").length).toBe(1);
    expect(w.players[1].scanner).toBe(true);
  });

  it("picking up a coin counts it", () => {
    const w = world();
    w.coins = [{ x: w.players[0].x, y: w.players[0].y, born: 0 }];
    stepPlay(w, [IDLE, IDLE], 1 / 60);
    expect(w.players[0].coinsRound).toBe(1);
  });
});
