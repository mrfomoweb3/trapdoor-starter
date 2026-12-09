import { ethers, network } from "hardhat";
import fs from "fs";
import path from "path";

/** Deploys Trapdoor and writes the web client's deployment.json (address) and abi.ts (typed ABI). */
async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Deploying Trapdoor to ${network.name} from ${deployer.address}`);
  const Trapdoor = await ethers.getContractFactory("Trapdoor");
  const game = await Trapdoor.deploy();
  await game.waitForDeployment();
  const address = await game.getAddress();
  const tx = game.deploymentTransaction();
  const receipt = await tx?.wait();
  console.log(`Trapdoor deployed: ${address} (tx ${tx?.hash}, block ${receipt?.blockNumber})`);

  const artifact = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../artifacts/contracts/Trapdoor.sol/Trapdoor.json"), "utf8"),
  );
  const outDir = path.join(__dirname, "../../web/src/chain");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "deployment.json"),
    JSON.stringify(
      { chainId: Number(network.config.chainId), address, deployTx: tx?.hash ?? "", deployBlock: receipt?.blockNumber ?? 0 },
      null,
      2,
    ) + "\n",
  );
  fs.writeFileSync(
    path.join(outDir, "abi.ts"),
    "// Generated from packages/contracts artifacts by scripts/deploy.ts. Do not edit by hand.\nexport const trapdoorAbi = " +
      JSON.stringify(artifact.abi, null, 2) +
      " as const;\n",
  );
  console.log(`Wrote ${outDir}/deployment.json and abi.ts`);
  console.log(`Verify: npx hardhat verify --network sepolia ${address}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
