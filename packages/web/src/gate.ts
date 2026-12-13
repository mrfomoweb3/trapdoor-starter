import { CHAIN_ENABLED, FORCE_PRACTICE } from "./config";
import { makeEmitter } from "./chain/referee";

type Boot = typeof import("./chain/boot");
export type GateStatus = "disabled" | "preparing" | "ready" | "failed";

/** Readiness of the onchain referee (session key funded, SDK loading). Owns the lazy chain import. */
export class Gate {
  status: GateStatus = CHAIN_ENABLED && !FORCE_PRACTICE ? "preparing" : "disabled";
  error = "";
  address = "";
  private p: Promise<Boot> | null = null;
  private ev = makeEmitter();

  onChange(fn: () => void) {
    return this.ev.on(fn);
  }

  start() {
    if (this.status === "disabled" || this.p) return;
    this.status = "preparing";
    this.ev.emit();
    this.p = import("./chain/boot").then(async (m) => {
      const s = await m.prepare();
      this.address = s.address;
      return m;
    });
    this.p.then(
      () => {
        this.status = "ready";
        this.ev.emit();
      },
      (e: unknown) => {
        this.status = "failed";
        this.error = (e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? "unknown";
        this.ev.emit();
      },
    );
  }

  ready(): Promise<Boot> {
    if (this.status === "disabled") return Promise.reject(new Error("chain disabled"));
    if (!this.p) this.start();
    return this.p!;
  }

  retry() {
    if (this.status === "disabled") return;
    this.p = null;
    this.start();
  }

  describe(): string {
    switch (this.status) {
      case "disabled":
        return FORCE_PRACTICE ? "Practice mode (not onchain)." : "Practice mode: no contract deployed yet (not onchain).";
      case "preparing":
        return "Getting the referee ready on Sepolia…";
      case "ready":
        return "Referee ready on Sepolia ✓";
      case "failed":
        return "The onchain referee is offline right now. Practice mode still works.";
    }
  }
}

export function fundErrorText(code: string): string {
  if (code === "rate_limited") return "Too many new players from your network this hour. Try again later, or play practice mode.";
  if (code === "funder_empty" || code === "funder_not_configured") return "The referee is out of gas. Try again in a minute.";
  if (code === "network" || code === "rpc_error") return "Check your connection and try again, or play practice mode.";
  if (code === "origin") return "This copy of the game isn't allowed to request test gas. Open the official link, or play practice mode.";
  return "The referee is out of gas. Try again in a minute.";
}
