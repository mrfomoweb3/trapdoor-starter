import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { Contract } from "ethers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const bitAt = (floor: bigint, tile: number) => ((floor >> BigInt(tile)) & 1n) === 1n;

describe("Trapdoor", function () {
  let host: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;
  let game: Contract;
  let addr: string;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    [host, stranger] = await ethers.getSigners();
    const F = await ethers.getContractFactory("Trapdoor");
    game = (await F.deploy()) as unknown as Contract;
    await game.waitForDeployment();
    addr = await game.getAddress();
    await fhevm.assertCoprocessorInitialized(addr, "Trapdoor");
  });

  async function newMatch(players = 4, rounds = 3) {
    await (await game.createMatch(players, rounds)).wait();
    return await game.matchCount();
  }
  async function arm(matchId: bigint) {
    await (await game.armRound(matchId)).wait();
    return await game.roundCount();
  }
  async function settle(roundId: bigint) {
    const handle = await game.floorHandle(roundId);
    const res = await fhevm.publicDecrypt([handle]);
    await (await game.connect(stranger).settleRound(roundId, res.abiEncodedClearValues, res.decryptionProof)).wait();
    return BigInt(res.clearValues[handle] as bigint);
  }

  it("rejects bad match config", async function () {
    await expect(game.createMatch(1, 3)).to.be.revertedWithCustomError(game, "BadConfig");
    await expect(game.createMatch(5, 3)).to.be.revertedWithCustomError(game, "BadConfig");
    await expect(game.createMatch(2, 0)).to.be.revertedWithCustomError(game, "BadConfig");
  });

  it("only host can arm / scan / lock; floor is not decryptable before lock", async function () {
    const m = await newMatch();
    await expect(game.connect(stranger).armRound(m)).to.be.revertedWithCustomError(game, "NotHost");
    const r = await arm(m);
    await expect(game.connect(stranger).scanRow(r, 0)).to.be.revertedWithCustomError(game, "NotHost");
    await expect(game.connect(stranger).lockRound(r, [0, 1, 2, 3], [0, 0, 0, 0])).to.be.revertedWithCustomError(
      game,
      "NotHost",
    );
    // Public decryption must fail while the round is Armed
    const handle = await game.floorHandle(r);
    let failed = false;
    try {
      await fhevm.publicDecrypt([handle]);
    } catch {
      failed = true;
    }
    expect(failed, "floor must not be publicly decryptable before lockRound").to.eq(true);
    // Host must not be able to user-decrypt the floor either (no ACL grant)
    let hostFailed = false;
    try {
      await fhevm.userDecryptEuint(FhevmType.euint64, handle, addr, host);
    } catch {
      hostFailed = true;
    }
    expect(hostFailed, "host must not be able to peek at the floor").to.eq(true);
  });

  it("full round: scan reveals exactly the row, settle computes falls and scores", async function () {
    const m = await newMatch(4, 3);
    const r = await arm(m);

    await (await game.scanRow(r, 2)).wait();
    const rowHandle = await game.scanHandle(r, 2);
    const rowBits = await fhevm.publicDecryptEuint(FhevmType.euint64, rowHandle);
    expect(rowBits).to.be.lessThan(256n);

    await expect(game.scanRow(r, 2)).to.be.revertedWithCustomError(game, "RowAlreadyScanned");
    await (await game.scanRow(r, 5)).wait();
    await expect(game.scanRow(r, 6)).to.be.revertedWithCustomError(game, "ScanLimit");

    const positions = [16, 17, 40, 63];
    const coins = [5, 0, 20, 1];
    await (await game.lockRound(r, positions, coins)).wait();
    await expect(game.scanRow(r, 0)).to.be.revertedWithCustomError(game, "BadState");

    const floor = await settle(r);
    // the scanned row must match the settled floor
    expect((floor >> 16n) & 0xffn).to.eq(rowBits);

    const round = await game.getRound(r);
    expect(round.state).to.eq(3n); // Settled
    expect(round.revealedFloor).to.eq(floor);

    const mt = await game.getMatch(m);
    let expectedMask = 0;
    positions.forEach((pos, p) => {
      const fell = bitAt(floor, pos);
      if (fell) expectedMask |= 1 << p;
      expect(mt.scores[p]).to.eq(fell ? 0n : BigInt(3 + coins[p]));
    });
    expect(Number(round.fellMask)).to.eq(expectedMask);
    expect(mt.roundsSettled).to.eq(1n);
  });

  it("settle is replay-protected and rejects forged cleartexts", async function () {
    const m = await newMatch(2, 2);
    const r = await arm(m);
    await (await game.lockRound(r, [0, 1], [0, 0])).wait();
    const handle = await game.floorHandle(r);
    const res = await fhevm.publicDecrypt([handle]);
    const real = BigInt(res.clearValues[handle] as bigint);
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [real ^ 1n]);
    await expect(game.settleRound(r, forged, res.decryptionProof)).to.be.reverted;
    await (await game.settleRound(r, res.abiEncodedClearValues, res.decryptionProof)).wait();
    await expect(
      game.settleRound(r, res.abiEncodedClearValues, res.decryptionProof),
    ).to.be.revertedWithCustomError(game, "BadState");
  });

  it("sabotage tiles are always trapdoors after settlement", async function () {
    const m = await newMatch(2, 2);
    const r = await arm(m);
    const tiles = [9, 27, 54];
    const enc = await fhevm
      .createEncryptedInput(addr, host.address)
      .add8(tiles[0])
      .add8(tiles[1])
      .add8(tiles[2])
      .encrypt();
    await (await game.sabotage(r, enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof)).wait();
    await expect(
      game.sabotage(r, enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof),
    ).to.be.revertedWithCustomError(game, "BadState");

    await (await game.lockRound(r, [9, 10], [0, 0])).wait();
    const floor = await settle(r);
    for (const t of tiles) expect(bitAt(floor, t), `tile ${t}`).to.eq(true);
    const round = await game.getRound(r);
    expect(Number(round.fellMask) & 1).to.eq(1); // player 0 stood on sabotaged tile 9
  });

  it("sabotage is blocked after a scan (scans never go stale)", async function () {
    const m = await newMatch(2, 2);
    const r = await arm(m);
    await (await game.scanRow(r, 0)).wait();
    const enc = await fhevm.createEncryptedInput(addr, host.address).add8(1).add8(2).add8(3).encrypt();
    await expect(
      game.sabotage(r, enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof),
    ).to.be.revertedWithCustomError(game, "BadState");
  });

  it("pre-generation: rounds lock strictly in order; match caps rounds", async function () {
    const m = await newMatch(2, 2);
    const r1 = await arm(m);
    const r2 = await arm(m); // pre-generated during round 1
    await expect(arm(m)).to.be.revertedWithCustomError(game, "MatchOver");
    await expect(game.lockRound(r2, [0, 1], [0, 0])).to.be.revertedWithCustomError(game, "BadState");
    await (await game.lockRound(r1, [0, 1], [0, 0])).wait();
    await settle(r1);
    await (await game.lockRound(r2, [2, 3], [0, 0])).wait();
    await settle(r2);
    expect((await game.getMatch(m)).roundsSettled).to.eq(2n);
  });

  it("floor density is roughly 1/4 across rounds (sanity)", async function () {
    const m = await newMatch(2, 12);
    let ones = 0;
    for (let i = 0; i < 12; i++) {
      const r = await arm(m);
      await (await game.lockRound(r, [0, 1], [0, 0])).wait();
      const f = await settle(r);
      ones += f.toString(2).split("").filter((c) => c === "1").length;
    }
    const density = ones / (12 * 64);
    expect(density).to.be.greaterThan(0.12).and.lessThan(0.38);
  });

  it("rejects bad lock inputs", async function () {
    const m = await newMatch(2, 1);
    const r = await arm(m);
    await expect(game.lockRound(r, [64, 0], [0, 0])).to.be.revertedWithCustomError(game, "BadInput");
    await expect(game.lockRound(r, [0], [0])).to.be.revertedWithCustomError(game, "BadInput");
    await expect(game.lockRound(r, [0, 1], [21, 0])).to.be.revertedWithCustomError(game, "BadInput");
    await expect(game.scanRow(r, 8)).to.be.revertedWithCustomError(game, "BadInput");
  });

  // ------------------------------------------------------------------ ERC-7984 coin chests

  async function balanceOf(who: HardhatEthersSigner) {
    const h = await game.confidentialBalanceOf(who.address);
    if (BigInt(h) === 0n) return 0n; // never minted
    return BigInt(await fhevm.userDecryptEuint(FhevmType.euint64, h, addr, who));
  }
  async function cannotDecrypt(handle: string, who: HardhatEthersSigner) {
    try {
      await fhevm.userDecryptEuint(FhevmType.euint64, handle, addr, who);
      return false;
    } catch {
      return true;
    }
  }

  it("is an ERC-7984 confidential token", async function () {
    expect(await game.name()).to.eq("Trapdoor Coin");
    expect(await game.symbol()).to.eq("TDC");
    expect(await game.supportsInterface("0x01ffc9a7")).to.eq(true); // ERC-165
  });

  it("a surviving player 1 earns the round's hidden chest; only the host can decrypt the balance", async function () {
    const m = await newMatch(2, 15);
    let survived = 0;
    let before = 0n;
    for (let i = 0; i < 15 && survived < 3; i++) {
      const r = await arm(m);
      const chest = await game.chestHandle(r);
      // the chest amount itself is never decryptable: not publicly, not by the host
      expect(await cannotDecrypt(chest, host), "host must not see a chest").to.eq(true);
      await (await game.lockRound(r, [i, 63 - i], [0, 0])).wait();
      await settle(r);
      const fell = Number((await game.getRound(r)).fellMask) & 1;
      const after = await balanceOf(host);
      if (fell) {
        expect(after, "no chest for a fall").to.eq(before);
      } else {
        survived++;
        expect(after - before >= 1n && after - before <= 16n, `chest ${after - before} in 1..16`).to.eq(true);
      }
      before = after;
    }
    expect(survived).to.be.greaterThan(0);
    let publicFailed = false;
    try {
      await fhevm.publicDecrypt([await game.confidentialBalanceOf(host.address)]);
    } catch {
      publicFailed = true;
    }
    expect(publicFailed, "balance must not be publicly decryptable").to.eq(true);
    expect(await cannotDecrypt(await game.confidentialBalanceOf(host.address), stranger), "stranger must not see it").to.eq(true);
  });

  it("no chest when player 1 falls (forced by sabotage on their tile)", async function () {
    const m = await newMatch(2, 1);
    const r = await arm(m);
    const enc = await fhevm.createEncryptedInput(addr, host.address).add8(5).add8(5).add8(5).encrypt();
    await (await game.sabotage(r, enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof)).wait();
    await (await game.lockRound(r, [5, 6], [0, 0])).wait();
    await settle(r);
    expect(Number((await game.getRound(r)).fellMask) & 1).to.eq(1);
    expect(BigInt(await game.confidentialBalanceOf(host.address))).to.eq(0n);
  });
});
