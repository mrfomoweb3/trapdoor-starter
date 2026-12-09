import { describe, expect, it } from "vitest";
import { applyFloor, pickLoser, winners } from "../src/game/rules";
import { fellMaskFor, rowBitsOf } from "../src/chain/log";
import { SabotagePicker } from "../src/game/sabotage";
import { IDLE } from "../src/game/input";

const P = (coinsRound: number, total = 0) => ({ coinsRound, total, roundPoints: 0, fell: false });

describe("scoring mirrors settleRound", () => {
  it("fallers get 0, survivors +3 + coins (capped at 20)", () => {
    const floor = (1n << 9n) | (1n << 63n);
    const ps = [P(5), P(30), P(2), P(0)];
    const mask = applyFloor(ps, [9, 10, 63, 0], floor);
    expect(mask).toBe(0b0101);
    expect(ps.map((p) => p.roundPoints)).toEqual([0, 23, 0, 3]);
    expect(mask).toBe(fellMaskFor(floor, [9, 10, 63, 0]));
  });

  it("rowBitsOf extracts the same 8 bits the contract reveals", () => {
    const floor = 0xab_00_00_00n;
    expect(rowBitsOf(floor, 3)).toBe(0xab);
    expect(rowBitsOf(floor, 2)).toBe(0);
  });
});

describe("loser selection", () => {
  it("lowest round points, then lowest total", () => {
    const ps = [
      { ...P(0, 10), roundPoints: 3 },
      { ...P(0, 4), roundPoints: 0 },
      { ...P(0, 2), roundPoints: 0 },
    ];
    expect(pickLoser(ps)).toBe(2);
  });
  it("breaks full ties randomly among the tied", () => {
    const ps = [P(0, 1), P(0, 1)].map((p) => ({ ...p, roundPoints: 0 }));
    expect(pickLoser(ps, () => 0)).toBe(0);
    expect(pickLoser(ps, () => 0.99)).toBe(1);
  });
  it("winners share ties", () => {
    expect(winners([{ total: 5 }, { total: 9 }, { total: 9 }])).toEqual([1, 2]);
  });
});

describe("sabotage picker", () => {
  it("moves, places 3 (duplicates allowed), undoes", () => {
    const s = new SabotagePicker();
    s.update({ ...IDLE, stepX: 1 });
    expect(s.cursor).toBe(28);
    s.update({ ...IDLE, dash: true });
    s.update({ ...IDLE, dash: true });
    s.update({ ...IDLE, back: true });
    expect(s.picks).toEqual([28]);
    s.update({ ...IDLE, dash: true });
    s.update({ ...IDLE, dash: true });
    expect(s.done).toBe(true);
    expect(s.tiles()).toEqual([28, 28, 28]);
  });
  it("cursor clamps to the board", () => {
    const s = new SabotagePicker();
    for (let i = 0; i < 20; i++) s.update({ ...IDLE, stepX: -1, stepY: -1 });
    expect(s.cursor).toBe(0);
  });
});
