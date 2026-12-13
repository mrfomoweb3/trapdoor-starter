import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseEventLogs,
  type Account,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { sepolia } from "viem/chains";
import { trapdoorAbi } from "./abi";
import { CONTRACT_ADDRESS, RPC_URL, USE_INJECTED_WALLET } from "../config";
import { getSessionAccount } from "./session";

export class ChainError extends Error {
  constructor(public step: string, message: string, public hash?: Hex) {
    super(message);
  }
}

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

export const publicClient: PublicClient = createPublicClient({ chain: sepolia, transport: http(RPC_URL, { retryCount: 4 }) });

let wallet: WalletClient | null = null;
let signer: Account | Hex | null = null;

/** Session key by default; `?wallet=1` uses an injected EIP-1193 wallet as a hidden fallback. */
export async function getSigner(): Promise<{ address: Hex; injected: boolean }> {
  if (wallet && signer) return { address: typeof signer === "string" ? signer : signer.address, injected: USE_INJECTED_WALLET };
  if (USE_INJECTED_WALLET) {
    const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
    if (!eth) throw new ChainError("wallet", "No browser wallet found");
    wallet = createWalletClient({ chain: sepolia, transport: custom(eth) });
    const [addr] = await wallet.requestAddresses();
    await wallet.switchChain({ id: sepolia.id }).catch(() => undefined);
    signer = addr;
    return { address: addr, injected: true };
  }
  const acct = getSessionAccount();
  wallet = createWalletClient({ account: acct, chain: sepolia, transport: http(RPC_URL, { retryCount: 4 }) });
  signer = acct;
  return { address: acct.address, injected: false };
}

// One submission queue: sends are serialized (nonces never collide), receipts are awaited in parallel.
let sendChain: Promise<unknown> = Promise.resolve();

type WriteName = "createMatch" | "armRound" | "sabotage" | "scanRow" | "lockRound" | "settleRound";

async function write(step: WriteName, args: readonly unknown[]): Promise<{ hash: Hex; receipt: TransactionReceipt; ms: number }> {
  await getSigner();
  const t0 = performance.now();
  const send = sendChain.then(async () => {
    const params = { address: CONTRACT_ADDRESS as Hex, abi: trapdoorAbi, functionName: step, args, account: signer!, chain: sepolia } as never;
    // A load-balanced RPC can answer from a node a block behind (seen on Sepolia), so an estimate that
    // depends on the tx we just confirmed (e.g. lockRound after settleRound) may revert spuriously.
    // Retry briefly before treating the revert as real.
    let gas: bigint | undefined;
    for (let attempt = 0; gas === undefined; attempt++) {
      try {
        gas = await publicClient.estimateContractGas(params);
      } catch (e) {
        if (attempt >= 4) throw new ChainError(step, shortError(e));
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    return wallet!.writeContract({ ...(params as object), gas: (gas * 125n) / 100n } as never) as Promise<Hex>;
  });
  sendChain = send.catch(() => undefined);
  let hash: Hex;
  try {
    hash = await send;
  } catch (e) {
    throw e instanceof ChainError ? e : new ChainError(step, shortError(e));
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 1_000 }).catch((e) => {
    throw new ChainError(step, shortError(e), hash);
  });
  if (receipt.status !== "success") throw new ChainError(step, "transaction reverted", hash);
  return { hash, receipt, ms: performance.now() - t0 };
}

export function shortError(e: unknown): string {
  const m = e as { shortMessage?: string; message?: string };
  return (m?.shortMessage || m?.message || String(e)).split("\n")[0].slice(0, 200);
}

function events(receipt: TransactionReceipt) {
  return parseEventLogs({ abi: trapdoorAbi, logs: receipt.logs });
}

export async function createMatch(players: number, rounds: number) {
  const r = await write("createMatch", [players, rounds]);
  const ev = events(r.receipt).find((e) => e.eventName === "MatchCreated");
  if (!ev || ev.eventName !== "MatchCreated") throw new ChainError("createMatch", "MatchCreated event missing", r.hash);
  return { matchId: ev.args.matchId, hash: r.hash, ms: r.ms };
}

export async function armRound(matchId: bigint) {
  const r = await write("armRound", [matchId]);
  const ev = events(r.receipt).find((e) => e.eventName === "RoundArmed");
  if (!ev || ev.eventName !== "RoundArmed") throw new ChainError("armRound", "RoundArmed event missing", r.hash);
  return { roundId: ev.args.roundId, index: ev.args.index, floorHandle: ev.args.floorHandle, hash: r.hash, ms: r.ms, gas: r.receipt.gasUsed };
}

export async function sabotage(roundId: bigint, handles: readonly [Hex, Hex, Hex], proof: Hex) {
  const r = await write("sabotage", [roundId, handles[0], handles[1], handles[2], proof]);
  return { hash: r.hash, ms: r.ms, gas: r.receipt.gasUsed };
}

export async function scanRow(roundId: bigint, row: number) {
  const r = await write("scanRow", [roundId, row]);
  const ev = events(r.receipt).find((e) => e.eventName === "ScanRequested");
  if (!ev || ev.eventName !== "ScanRequested") throw new ChainError("scanRow", "ScanRequested event missing", r.hash);
  return { rowHandle: ev.args.rowHandle, hash: r.hash, ms: r.ms, gas: r.receipt.gasUsed };
}

export async function lockRound(roundId: bigint, positions: number[], coins: number[]) {
  const r = await write("lockRound", [roundId, positions, coins]);
  const ev = events(r.receipt).find((e) => e.eventName === "RoundLocked");
  if (!ev || ev.eventName !== "RoundLocked") throw new ChainError("lockRound", "RoundLocked event missing", r.hash);
  return { floorHandle: ev.args.floorHandle, hash: r.hash, ms: r.ms, gas: r.receipt.gasUsed };
}

export async function settleRound(roundId: bigint, abi: Hex, proof: Hex) {
  const r = await write("settleRound", [roundId, abi, proof]);
  const ev = events(r.receipt).find((e) => e.eventName === "RoundSettled");
  if (!ev || ev.eventName !== "RoundSettled") throw new ChainError("settleRound", "RoundSettled event missing", r.hash);
  return { hash: r.hash, ms: r.ms, floor: ev.args.floor, fellMask: ev.args.fellMask, scores: ev.args.scores.map(Number), gas: r.receipt.gasUsed };
}

export async function readRound(roundId: bigint) {
  const [matchId, index, state, sabotaged, scansUsed, scannedRowsMask, fellMask, revealedFloor, positions, coins] =
    await publicClient.readContract({ address: CONTRACT_ADDRESS as Hex, abi: trapdoorAbi, functionName: "getRound", args: [roundId] });
  return { matchId, index, state, sabotaged, scansUsed, scannedRowsMask, fellMask, revealedFloor, positions, coins };
}

export async function readFloorHandle(roundId: bigint): Promise<Hex> {
  return publicClient.readContract({ address: CONTRACT_ADDRESS as Hex, abi: trapdoorAbi, functionName: "floorHandle", args: [roundId] });
}

export async function readMatch(matchId: bigint) {
  return publicClient.readContract({ address: CONTRACT_ADDRESS as Hex, abi: trapdoorAbi, functionName: "getMatch", args: [matchId] });
}

export async function balanceOf(address: Hex): Promise<bigint> {
  return publicClient.getBalance({ address });
}

/** The holder's encrypted Trapdoor Coin (ERC-7984) balance handle; 0x00… if they never earned a chest. */
export async function readStashHandle(holder: Hex): Promise<Hex> {
  return (await publicClient.readContract({ address: CONTRACT_ADDRESS as Hex, abi: trapdoorAbi, functionName: "confidentialBalanceOf", args: [holder] })) as Hex;
}

/** EIP-712 signature for a Zama user-decryption request. The session key signs silently; `?wallet=1` asks the wallet. */
export async function signTyped(typedData: Record<string, unknown>): Promise<Hex> {
  await getSigner();
  return wallet!.signTypedData({ ...(typedData as object), account: signer! } as never);
}
