// Everything chain-related, loaded lazily after the title screen paints.
import { parseEther } from "viem";
import { balanceOf, getSigner, readStashHandle, signTyped } from "./client";
import { CONTRACT_ADDRESS } from "../config";
import { ensureFunded, FundError } from "./session";
import { getFhe, userDecrypt64 } from "./fhe";
import { ChainReferee, resumeSettlement } from "./roundFlow";
import type { Referee } from "./referee";

const ENOUGH = parseEther("0.001"); // a 5-round match costs ~15M gas

/** Session key + silent funding. No wallet UI unless `?wallet=1`. */
export async function prepare() {
  // Start downloading the FHE SDK keys (~4.6 MB CRS) right away, in parallel with funding:
  // the first scan/reveal needs the instance, so it should be ready long before the first buzzer.
  void getFhe().catch(() => undefined);
  const s = await getSigner();
  if (!s.injected) {
    try {
      await ensureFunded(s.address);
    } catch (e) {
      // The funder being down is fine if this key still has gas from an earlier visit.
      const bal = await balanceOf(s.address).catch(() => 0n);
      if (bal < ENOUGH) throw e instanceof FundError ? e : new FundError("network");
    }
  }
  return s;
}

export function makeReferee(players: number, rounds: number, names: string[]): Referee {
  return new ChainReferee(players, rounds, names);
}

/** Decrypts this device's Trapdoor Coin stash. Only the holder's key can: the balance is ACL-allowed to them alone. */
export async function revealStash(): Promise<bigint> {
  const s = await getSigner();
  const handle = await readStashHandle(s.address);
  if (/^0x0*$/.test(handle)) return 0n; // never earned a chest
  return userDecrypt64(handle, CONTRACT_ADDRESS as `0x${string}`, s.address, signTyped);
}

export { resumeSettlement };
