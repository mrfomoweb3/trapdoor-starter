import { GRID, SABOTAGE_TILES } from "../config";
import type { PlayerInput } from "./input";

/** Eyes-closed tile picker: stick/WASD moves, A/Space places (duplicates allowed), B/Backspace undoes. */
export class SabotagePicker {
  cursor = 27;
  picks: number[] = [];

  update(inp: PlayerInput): "placed" | "undone" | "moved" | null {
    let ev: "placed" | "undone" | "moved" | null = null;
    if (inp.stepX || inp.stepY) {
      const c = Math.min(GRID - 1, Math.max(0, (this.cursor % GRID) + inp.stepX));
      const r = Math.min(GRID - 1, Math.max(0, Math.floor(this.cursor / GRID) + inp.stepY));
      this.cursor = r * GRID + c;
      ev = "moved";
    }
    if (inp.dash && this.picks.length < SABOTAGE_TILES) {
      this.picks.push(this.cursor);
      ev = "placed";
    }
    if (inp.back && this.picks.length) {
      this.picks.pop();
      ev = "undone";
    }
    return ev;
  }

  get done() {
    return this.picks.length >= SABOTAGE_TILES;
  }
  tiles(): [number, number, number] {
    return [this.picks[0], this.picks[1], this.picks[2]];
  }
}
