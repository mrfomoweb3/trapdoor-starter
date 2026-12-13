/**
 * Day-1 Sepolia spike (PRD §12): times every step of a real round on Sepolia.
 *
 *   SEPOLIA_RPC_URL=... DEPLOYER_PRIVATE_KEY=0x... [TRAPDOOR_ADDRESS=0x...] [SPIKE_ROUNDS=5] \
 *     npx hardhat run scripts/spike.ts --network sepolia
 *
 * Prints p50/p90 latency and gas per step. Use the kill conditions in PRD §15.
 */
import { ethers, fhevm, network } from "hardhat";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";

type Step = "arm" | "sabotage" | "scanTx" | "scanDecrypt" | "lock" | "revealDecrypt" | "settle";
const ms: Record<Step, number[]> = { arm: [], sabotage: [], scanTx: [], scanDecrypt: [], lock: [], revealDecrypt: [], settle: [] };
const gas: Partial<Record<Step, bigint[]>> = {};

async function timed<T>(step: Step, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const out = await fn();
  ms[step].push(performance.now() - t0);
  return out;
}
function recordGas(step: Step, used: bigint) {
  (gas[step] ??= []).push(used);
}
const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

async function publicDecryptWithRetry(fhe: Awaited<ReturnType<typeof createInstance>>, handle: string, timeoutMs = 180_000) {
  const t0 = performance.now();
  let delay = 1500;
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      const r = await fhe.publicDecrypt([handle]);
      const key = Object.keys(r.clearValues).find((k) => k.toLowerCase() === handle.toLowerCase()) as `0x${string}`;
      return { value: BigInt(r.clearValues[key] as bigint), abi: r.abiEncodedClearValues, proof: r.decryptionProof, attempts };
    } catch (e) {
      if (performance.now() - t0 > timeoutMs) throw e;
      await new Promise((res) => setTimeout(res, delay));
      delay = Math.min(delay * 1.5, 6000);
    }
  }
}

async function main() {
  if (network.name !== "sepolia") throw new Error("Run with --network sepolia");
  // The FHEVM Hardhat plugin hooks every tx; outside `hardhat test` it must be initialized explicitly.
  await fhevm.initializeCLIApi();
  const rounds = Number(process.env.SPIKE_ROUNDS ?? 5);
  const [host] = await ethers.getSigners();
  console.log(`host ${host.address}  balance ${ethers.formatEther(await ethers.provider.getBalance(host.address))} ETH`);

  let address = process.env.TRAPDOOR_ADDRESS;
  if (!address) {
    const g = await (await ethers.getContractFactory("Trapdoor")).deploy();
    await g.waitForDeployment();
    address = await g.getAddress();
    console.log(`deployed Trapdoor at ${address}`);
  }
  const game = await ethers.getContractAt("Trapdoor", address);

  const fhe = await createInstance({ ...SepoliaConfig, network: process.env.SEPOLIA_RPC_URL! });

  const mrc = await (await game.createMatch(2, rounds)).wait();
  // Ids come from the tx's own events: a load-balanced RPC can serve a stale matchCount()/roundCount()
  // right after the receipt (seen on Sepolia: it returned the previous match and broke round 3).
  const eventArg = (rc: any, name: string, arg: string) => {
    for (const log of rc!.logs) {
      const parsed = game.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args[arg] as bigint;
    }
    throw new Error(`${name} event missing`);
  };
  const matchId = eventArg(mrc, "MatchCreated", "matchId");
  console.log(`match ${matchId} (createMatch gas ${mrc!.gasUsed})`);

  for (let i = 0; i < rounds; i++) {
    console.log(`\n--- round ${i + 1}/${rounds}`);
    const arm = await timed("arm", async () => (await game.armRound(matchId)).wait());
    recordGas("arm", arm!.gasUsed);
    const roundId = eventArg(arm, "RoundArmed", "roundId");

    const tiles = [9, 27, 54];
    const sab = await timed("sabotage", async () => {
      const enc = await fhe.createEncryptedInput(address!, host.address).add8(tiles[0]).add8(tiles[1]).add8(tiles[2]).encrypt();
      return (await game.sabotage(roundId, enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof)).wait();
    });
    recordGas("sabotage", sab!.gasUsed);

    const scan = await timed("scanTx", async () => (await game.scanRow(roundId, 3)).wait());
    recordGas("scanTx", scan!.gasUsed);
    const rowHandle = await game.scanHandle(roundId, 3);
    const row = await timed("scanDecrypt", () => publicDecryptWithRetry(fhe, rowHandle));
    console.log(`row 3 bits ${row.value.toString(2).padStart(8, "0")} (${row.attempts} attempts)`);

    const positions = [9, 10];
    const lock = await timed("lock", async () => (await game.lockRound(roundId, positions, [1, 2])).wait());
    recordGas("lock", lock!.gasUsed);
    const floorH = await game.floorHandle(roundId);
    const floor = await timed("revealDecrypt", () => publicDecryptWithRetry(fhe, floorH));
    console.log(`floor 0x${floor.value.toString(16).padStart(16, "0")} (${floor.attempts} attempts)`);

    const settle = await timed("settle", async () => (await game.settleRound(roundId, floor.abi, floor.proof)).wait());
    recordGas("settle", settle!.gasUsed);

    // Read the result from the settle receipt's RoundSettled event, not getRound(): a lagging RPC node
    // can still serve the pre-settlement round (fellMask 0) right after the receipt.
    const r = { fellMask: eventArg(settle, "RoundSettled", "fellMask") };
    let expected = 0;
    positions.forEach((p, idx) => {
      if ((floor.value >> BigInt(p)) & 1n) expected |= 1 << idx;
    });
    if (Number(r.fellMask) !== expected) throw new Error(`fellMask mismatch: chain ${r.fellMask} vs local ${expected}`);
    if (((floor.value >> 24n) & 0xffn) !== row.value) throw new Error("scanned row does not match floor");
    for (const t of tiles) if (!((floor.value >> BigInt(t)) & 1n)) throw new Error(`sabotage tile ${t} is not a trapdoor`);
    console.log(`settled ✓ fellMask=${r.fellMask} (tx ${settle!.hash})`);
  }

  console.log(`\nTrapdoor ${address}\n`);
  console.log("| Step | p50 ms | p90 ms | gas (last) |\n|---|---|---|---|");
  for (const k of Object.keys(ms) as Step[]) {
    const g = gas[k];
    console.log(`| ${k} | ${pct(ms[k], 50).toFixed(0)} | ${pct(ms[k], 90).toFixed(0)} | ${g ? g[g.length - 1] : "-"} |`);
  }
  const buzzerToDrop = ms.lock.map((l, i) => l + ms.revealDecrypt[i]);
  console.log(`\nbuzzer→drop (lock + reveal decrypt): p50 ${pct(buzzerToDrop, 50).toFixed(0)} ms, p90 ${pct(buzzerToDrop, 90).toFixed(0)} ms`);
  console.log(`scan (tx + decrypt): p50 ${pct(ms.scanTx.map((s, i) => s + ms.scanDecrypt[i]), 50).toFixed(0)} ms`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
