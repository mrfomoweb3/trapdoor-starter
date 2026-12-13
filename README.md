# Trapdoor

**A couch party brawler with a floor that nobody can see. Not the players, not the host, not the dev.**

Run, shove and grab coins on an 8×8 floor for 45 seconds. At the buzzer everyone freezes, the floor is revealed, and whoever is standing on a trapdoor drops. The trapdoors are generated and kept encrypted onchain with the [Zama Protocol (FHEVM)](https://docs.zama.org) on Ethereum Sepolia.

- **Play:** _TODO: live URL_ (no wallet: open, press A or Enter)
- **Contract (Sepolia, verified):** [`0x67D39E4af78adceAcdB3619De926365583243ba6`](https://sepolia.etherscan.io/address/0x67D39E4af78adceAcdB3619De926365583243ba6#code)
- **Video:** _TODO_

## How to play

| Action | Gamepad | Keyboard P1 | Keyboard P2 |
|---|---|---|---|
| Move | Left stick / D-pad | WASD | Arrow keys |
| Dash / shove | A | Space | Right Ctrl |
| Use scanner | X | E | Right Shift |
| Pause | Start | Esc | — |

- **Solo vs bots:** press A, Space or Enter on the title screen. 1 human against 3 bots (Greedy, Cautious, Bully).
- **Couch:** 2–4 players. Press A on each pad (or Space / Right Ctrl) to join; bots fill empty slots.
- Coins are +1 each. Surviving the drop is +3 plus your coins. Falling scores 0 for the round.
- **Scanners** spawn at 10s and 25s. Use one to reveal the row you're standing in: red ✕ is a trap, green ✓ is safe.
- **Sabotage:** the loser of a round secretly hides 3 extra trapdoors in the next floor while everyone else looks away.
- Press **M** to mute.

## Why FHE is essential, not decorative

| Mechanic | Why commit-reveal, VRF or a server can't do it |
|---|---|
| Hidden floor | VRF output is public as soon as it's delivered. With commit-reveal, the committer knows the floor. With a server, you trust the server. With FHE, **nobody** knows it. |
| Sabotage merge | The loser's secret tiles are OR-ed into the encrypted floor. Nobody can tell which traps are random and which are sabotage, ever. |
| Row scan | Reveals 8 bits of an encrypted 64-bit floor and nothing else: a selective reveal with no trusted party. |
| Buzzer | Positions are committed **before** the floor becomes decryptable. The contract enforces this order. |
| Settlement | Anyone can settle with the KMS proof (`FHE.checkSignatures`). The contract itself computes who fell. |

## Trust model

- **Nobody** can see the floor before the buzzer, including the host's session key, the dev and the funder. The floor ciphertext is ACL-allowed **only to the contract** and becomes publicly decryptable **only inside `lockRound`**, after positions are committed. Tested in `only host can arm / scan / lock; floor is not decryptable before lock`.
- The host browser reports positions and coins. Everyone sits in front of the same screen, so a host lying about positions is visible to the room. Coins are labelled **offchain-sourced** and capped onchain at 20. Fully onchain movement is a non-goal; it would add lag.
- Settlement is **permissionless and proof-verified** (`FHE.checkSignatures`). Forged cleartexts revert (tested). Replay reverts (tested).

## Verify a round yourself

Open **Verify** in the game (HUD, results or title screen). For each round it shows the arm, sabotage, scan, lock and settle transactions on Sepolia Etherscan, plus the revealed floor with every player's position. It also recomputes who fell from the onchain `revealedFloor` and checks that against the onchain `fellMask`.

On Etherscan's **Read Contract** tab, call `getRound(roundId)`: `state = 3` means Settled, and `revealedFloor`, `fellMask` and `positions` are the final result. `settleRound` only accepts a floor that comes with a valid KMS decryption proof, so a forged floor reverts.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (host screen)"]
    GP[Gamepad API / Keyboard] --> GL[Game loop 60fps<br/>physics, bots, render]
    GL --> D[Director<br/>round state machine]
    D --> R{Referee}
    R --> CR[ChainReferee<br/>viem + session key]
    R --> PR[PracticeReferee<br/>local, labelled not onchain]
    CR --> FX[FHE client<br/>relayer-sdk/web, lazy-loaded]
  end
  CR -- createMatch / armRound / sabotage / scanRow / lockRound / settleRound --> SEP[(Sepolia<br/>Trapdoor.sol)]
  FX -- encrypt sabotage / publicDecrypt row, floor --> REL[Zama Relayer + KMS]
  CR -- POST /api/fund --> FUND[Vercel fn: funder] -- 0.05 ETH --> SEP
```

```
packages/contracts   Trapdoor.sol, tests (FHEVM mock), deploy + Sepolia spike scripts
packages/web         Vite + TS game (three.js 3D board, Canvas 2D fallback), chain client, /api/fund
  src/game           loop, input (Gamepad + keyboard), physics, bots, rules, render3d (three.js) + render (2D), audio, sabotage picker
  tools/             dev-only: bake.ts (TSL textures → JPEG), postcard.ts (path-traced stills); not in the production build
  src/chain          session key, viem client, FHE client, ChainReferee (roundFlow), PracticeReferee, match log
  src/ui             HUD, screens, Verify panel, toasts
  api/fund.ts        silent session-key funding (Vercel serverless; also served by `npm run dev`)
```

**Rendering.** The board is a low-poly toy city drawn with three.js `WebGLRenderer` (60 fps measured on a 2019 MacBook's Iris Plus 655). It loads after first paint, on the first sign of a person, and machines without a hardware GPU keep the Canvas 2D board. Two WebGPU tools run only at dev time:
- `tools/bake.ts` renders procedural [tsl-textures](https://github.com/boytchev/tsl-textures) (paving, caustics, the violet smoke in the trapdoor pit, asphalt, grass) on `WebGPURenderer` and saves them as JPEGs (193 KB total) that the game samples as ordinary textures. Live WebGPU + TSL measured 14–29 fps on the same GPU, so the textures are baked instead.
- `tools/postcard.ts` path-traces the same scene with [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) for the stills in `docs/media/`. They are staged scenes, not gameplay captures.

**Latency masking.** The next round's floor is armed in the background while the current round is played. Scans resolve during play. Only the buzzer → reveal step blocks, and that freeze is part of the game (the floor shakes). Settlement runs in the background, and the contract requires round *k* to be settled before round *k+1* can lock, which the client enforces. After a refresh, any round that was locked but not settled gets settled automatically.

## Run locally

```bash
# contracts
cd packages/contracts
npm ci
npx hardhat test                          # 10 passing on the FHEVM mock
cp .env.example .env                      # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (testnet only), ETHERSCAN_API_KEY
npm run spike:sepolia                     # Day-1 timing spike: deploy + 5 full rounds, prints p50/p90 per step
npm run deploy:sepolia                    # writes packages/web/src/chain/{deployment.json,abi.ts}
npm run verify:sepolia -- <address>

# web
cd ../web
npm ci
cp .env.example .env                      # FUNDER_PRIVATE_KEY = a dedicated testnet-only key with ~1 Sepolia ETH
npm run dev                               # http://localhost:5173  (/api/fund served by the dev server)
npm test && npm run build
```

**Deploy the web app:** create a Vercel project with root directory `packages/web` and set `SEPOLIA_RPC_URL` and `FUNDER_PRIVATE_KEY` in the project env.

Without a deployed contract (empty `deployment.json`), or with `?practice=1`, the game runs in **practice mode**, which is clearly labelled as not onchain. `?wallet=1` signs with a browser wallet instead of the session key (a hidden fallback).

## Sepolia timings

From `npm run spike:sepolia` (5 full rounds on Sepolia, public RPC, Dec 2026). Times in ms.

| Step | p50 | p90 | gas |
|---|---|---|---|
| armRound | 13 526 | 15 996 | 586 654 |
| sabotage (encrypt + tx) | 32 527 | 35 911 | 620 885 |
| scanRow tx | 12 951 | 16 814 | 456 274 |
| scan decrypt | 4 993 | 6 167 | – |
| lockRound | 12 448 | 17 653 | 396 816 |
| reveal decrypt | 5 605 | 6 235 | – |
| settleRound | 17 447 | 21 555 | 389 766 |

Buzzer → drop: p50 18.7 s, p90 23.4 s. createMatch: 140 666 gas. Sabotage now runs in the background during the countdown, and the scan and lock calls wait for it.

In the browser, round 1 starts about 5 s after the first visit, because funding the session key, `createMatch` and arming round 1 all happen while people play. The first reveal of a session can be slow on a slow connection. The Zama SDK downloads its public key and CRS (several MB) on first use, and the drop waits for that. On a ~60 KB/s link we measured 101 s for round 1. Rounds 2–5 then took 10–18 s.

If the RPC, the relayer or the funding endpoint drops out, the game says which one failed and offers Try again. We checked all three by blocking each in a headless browser and then unblocking: each match carried on to a settled drop.

Gas on the mock: createMatch 68.5k · armRound 192.7k · sabotage 334.8k · scanRow 149.1k · lockRound (4p) 131.7k · settleRound 132.3k, about 1.09M per full round.

## Security notes

- The funder key exists only in server env (Vercel / local `.env`). The client only receives `VITE_*` values; CI fails the build if a server secret name appears in `dist/`.
- `/api/fund` validates addresses, only answers the game's own origin (`ALLOWED_ORIGINS` adds more), tops up to 0.05 ETH only when the balance is below half that, and allows one top-up in flight per address. It rate-limits to 3 top-ups per IP and 40 per serverless instance per hour; the slot is reserved before any network call, so parallel requests can't slip past. The limits live in memory, so they are best effort across instances: keep the funder wallet small (about 0.5 Sepolia ETH) and refill it as needed. Covered by `test/fund.test.ts`.
- The session key is a throwaway testnet key stored in `localStorage`. It never holds real value.
- Chain data is rendered with `textContent` only (no `innerHTML`). CSP headers are set in `packages/web/vercel.json`.
- All sound effects are synthesized at runtime with WebAudio: no third-party audio assets.

## Licence

BSD-3-Clause-Clear (matching the Zama libraries).
