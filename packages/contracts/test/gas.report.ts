import { ethers, fhevm } from "hardhat";
describe("gas report", function () {
  it("prints gas per call", async function () {
    const [h] = await ethers.getSigners();
    const g: any = await (await ethers.getContractFactory("Trapdoor")).deploy(); await g.waitForDeployment();
    const a = await g.getAddress(); await fhevm.assertCoprocessorInitialized(a, "Trapdoor");
    const gas = async (n: string, p: Promise<any>) => console.log("      ", n, (await (await p).wait()).gasUsed.toString());
    await gas("createMatch", g.createMatch(4, 5));
    await gas("armRound", g.armRound(1n));
    const e = await fhevm.createEncryptedInput(a, h.address).add8(1).add8(2).add8(3).encrypt();
    await gas("sabotage", g.sabotage(1n, e.handles[0], e.handles[1], e.handles[2], e.inputProof));
    await gas("scanRow", g.scanRow(1n, 3));
    await gas("lockRound(4p)", g.lockRound(1n, [1, 2, 3, 4], [1, 2, 3, 4]));
    const hd = await g.floorHandle(1n); const r = await fhevm.publicDecrypt([hd]);
    await gas("settleRound", g.settleRound(1n, r.abiEncodedClearValues, r.decryptionProof));
  });
});
