# Trapdoor

**A couch party brawler with a floor that nobody can see. Not the players, not the host, not the dev.**

[![CI](https://github.com/mrfomoweb3/trapdoor-starter/actions/workflows/ci.yml/badge.svg)](https://github.com/mrfomoweb3/trapdoor-starter/actions/workflows/ci.yml) ![License: BSD-3-Clause-Clear](https://img.shields.io/badge/license-BSD--3--Clause--Clear-blue) ![Network: Ethereum Sepolia](https://img.shields.io/badge/network-Sepolia-8a63d2) ![Zama FHEVM](https://img.shields.io/badge/FHE-Zama%20FHEVM-ffd208) [![Live demo](https://img.shields.io/badge/demo-live-2ea44f)](https://trapdoor.mrfomolabs.xyz/)

Trapdoor is a real-time party game for 1–4 players on one screen. You run, shove and grab coins on an 8×8 floor for 45 seconds, then the floor is revealed and anyone standing on a trapdoor drops. The trapdoors are generated and kept encrypted onchain with the [Zama Protocol (FHEVM)](https://docs.zama.org), so nobody can know where they are until the buzzer. Players never see a wallet popup.

## Demo

- **Play now:** https://trapdoor.mrfomolabs.xyz/ (no wallet: open it and press A or Enter)
- **Contract (Sepolia, verified):** [`0x6F018aB70630d849B8CD2a738E31C01A50644e88`](https://sepolia.etherscan.io/address/0x6F018aB70630d849B8CD2a738E31C01A50644e88#code)
- **Video:** [3-minute walkthrough on X](https://x.com/xcessweb3/status/2132396450625605936)

![Trapdoor: the moment of the drop](docs/media/postcard-drop.png)

<sub>A path-traced still of the game's own scene, staged for this image; not a gameplay capture.</sub>

## Contents

- [Problem](#problem)
- [Solution](#solution)
- [How to test](#how-to-test)
- [Architecture](#architecture)
- [Flowchart](#flowchart)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Deployment](#deployment)
- [Usage: contract functions](#usage-contract-functions)
- [Sepolia timings](#sepolia-timings)
- [Security notes](#security-notes)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Team and acknowledgements](#team-and-acknowledgements)

## Problem

Hidden-information games need a secret that nobody can peek at, and the usual ways of keeping one on a blockchain all leak:

- **VRF:** the random value is public the moment it is delivered, so anyone reading the chain knows the floor.
- **Commit-reveal:** whoever commits knows the answer. In a party game that's the host, who is also a player.
- **Game server:** you have to trust whoever runs it not to look, and players can't check afterwards.

Onchain games also tend to be slow and full of wallet popups. A 45-second party round can't stop for a signature every few seconds.

## Solution

The floor is a 64-bit number that is generated, combined and checked **while encrypted**, inside the contract. Only the contract can use it. It becomes decryptable only after every player's position is locked onchain. Anyone can then settle the round with Zama's KMS decryption proof, and the contract itself works out who fell.

The game hides the chain latency: a throwaway session key signs in the background, the next round is armed while the current one is played, and settlement happens after the drop.

**Key features**

- **Encrypted floor:** `FHE.randEuint64()` creates the trapdoors onchain, and the ciphertext's ACL allows only the contract to use it.
- **Row scanner:** a scanner reveals the 8 tiles of one row and nothing else, a selective public decrypt with no trusted party.
- **Encrypted sabotage:** the loser of a round secretly adds 3 trapdoors. They're encrypted in the browser and OR-ed into the encrypted floor, so nobody can ever tell them from the random ones.
- **Locked before reveal:** the contract only makes the floor decryptable inside `lockRound`, after positions are committed.
- **Permissionless, proof-checked settlement:** `settleRound` verifies the KMS proof with `FHE.checkSignatures`. Forged results and replays revert.
- **No wallet popups:** a session key in the browser is topped up with test ETH by a small serverless function.
- **Encrypted coin chests (ERC-7984):** every floor also hides a chest of 1–16 Trapdoor Coin (TDC), drawn with `FHE.randEuint64(16)`. If player 1 survives, the chest is minted into the host's confidential balance. The amount is never decrypted on its own, and only the holder can decrypt their total, through Zama's private (user) decryption.
- **Verify panel:** every round's transactions and the revealed floor, with the result recomputed from onchain data.

### Why this game, and why it needs FHE

We designed the game around what FHE does best, instead of adding encryption to a game that didn't need it.

**On a couch, the secret has nowhere to hide.** Everyone shares one screen, and one browser (the host's) talks to the chain. In a normal couch game the computer knows the hidden map, and so does anyone who opens the dev tools, reads the network traffic or wrote the code. A trapdoor floor is fun only if *nobody* can know it, including the host, the dev and the server. Trapdoor's floor exists only as a ciphertext that the contract can compute on but nobody can read. The game's suspense comes from that cryptography, not from a promise.

**Every mechanic uses a different FHE ability.** Many FHE demos use it for one thing, a hidden number. Trapdoor's mechanics each map to a different ability:

| What happens in the game | What FHE does |
|---|---|
| A floor nobody has seen | Encrypted randomness generated onchain (`FHE.randEuint64`) |
| A scanner shows one row | Selective decryption: 8 bits out, the other 56 stay sealed |
| The loser hides 3 secret traps | Computing on encrypted inputs: the browser encrypts, and the contract ORs them into an encrypted floor |
| Nobody can tell sabotage from bad luck | Ciphertexts look the same whatever they contain, forever |
| The buzzer freezes everyone first | ACL timing: the floor becomes decryptable only after positions are locked |
| A hidden coin chest under every floor | ERC-7984 confidential token: encrypted amounts, and a balance only its holder can decrypt (user decryption with an EIP-712 signature) |
| Anyone can check the result | Public decryption with a KMS proof that the contract verifies |

**Privacy you can feel in 45 seconds.** "Confidential computing" is hard to explain in a slide. In Trapdoor you feel it: you can't peek, your friend can't peek, and when you drop you can open Etherscan and check that the floor was fixed before anyone moved. The fun comes first, and the encryption is what makes the fun fair.

**It also shows that FHE can be quick enough for a party game.** Real-time play and onchain FHE seem like a bad match, because every step is a Sepolia transaction or a decryption. Trapdoor shows how to design around that: the floor is armed while you play, scans resolve during the round, settlement runs after the drop, and the only wait (the buzzer) is staged as part of the game.

### Why FHE is essential, not decorative

| Mechanic | Why commit-reveal, VRF or a server can't do it |
|---|---|
| Hidden floor | VRF output is public as soon as it's delivered. With commit-reveal, the committer knows the floor. With a server, you trust the server. With FHE, **nobody** knows it. |
| Sabotage merge | The loser's secret tiles are OR-ed into the encrypted floor. Nobody can tell which traps are random and which are sabotage, ever. |
| Row scan | Reveals 8 bits of an encrypted 64-bit floor and nothing else: a selective reveal with no trusted party. |
| Buzzer | Positions are committed **before** the floor becomes decryptable. The contract enforces this order. |
| Settlement | Anyone can settle with the KMS proof (`FHE.checkSignatures`). The contract itself computes who fell. |

### Requirements checklist (Zama Season 5: Confidential Gaming)

| Requirement | How Trapdoor meets it |
|---|---|
| Zama Protocol as the confidentiality layer | `Trapdoor.sol` on FHEVM, with Zama's relayer and KMS |
| Hidden state stays encrypted onchain | The floor (`euint64`), sabotage tiles (`euint8` inputs) and coin chests (`euint64`) are only ever ACL-allowed to the contract |
| Only the right players decrypt what concerns them | Scans and the floor are *public* decryptions, allowed only at the right moment (scan, or after the lock). The TDC balance is a *private* decryption: ACL-allowed to its holder alone, tested against other accounts and against public decryption |
| Onchain, verifiable randomness | `FHE.randEuint64()` for the floor and chests; settlement checks the KMS proof (`FHE.checkSignatures`); Verify panel and `getRound` on Etherscan |
| ERC-7984 confidential tokens | `Trapdoor` *is* an ERC-7984 token (OpenZeppelin `confidential-contracts` 0.5.3): Trapdoor Coin, TDC |
| Could not exist on a transparent chain | See [Why this game needs FHE](#why-this-game-and-why-it-needs-fhe): on a public chain the floor, the sabotage and the chest amounts would all be readable |
| Deployed on Sepolia, full round playable and verifiable | Verified contract below; full 5-round matches settled on the live site |

**One honest limit.** On a couch, all players share one screen and one browser, so the device has one key. The TDC stash therefore belongs to the device's account (the host, whose own player is player 1), not to each person on the couch. Per-person private balances need each player on their own device: that's the online mode on the roadmap.

### Trust model

- **Nobody** can see the floor before the buzzer, including the host's session key, the dev and the funder. The floor ciphertext is ACL-allowed **only to the contract** and becomes publicly decryptable **only inside `lockRound`**, after positions are committed. Tested in `only host can arm / scan / lock; floor is not decryptable before lock`.
- The host browser reports positions and coins. Everyone sits in front of the same screen, so a host lying about positions is visible to the room. Coins are labelled **offchain-sourced** and capped onchain at 20. Fully onchain movement is a non-goal; it would add lag.
- Settlement is **permissionless and proof-verified** (`FHE.checkSignatures`). Forged cleartexts revert (tested). Replay reverts (tested).

## How to test

### On the live site (2 minutes, no setup)

You don't need a wallet, a faucet or any test ETH: the game funds its own session key on Sepolia.

1. Open https://trapdoor.mrfomolabs.xyz/ and press **Enter** (or A on a gamepad). → A solo match against 3 bots starts within a few seconds, with no popup.
2. Move with **WASD**, dash into a bot with **Space**. → The bot gets shoved and coins add to your score.
3. When a scanner appears (at 10 s and 25 s), walk over it and press **E**. → "Scanning row N…", then that row shows red ✕ (trap) and green ✓ (safe).
4. Wait for the buzzer. → "Locking positions onchain…", then "Decrypting the floor…", then the floor drops. The first round can take 30–40 s because Zama's SDK downloads its keys the first time.
5. On the results screen choose **Verify this round**. → The arm, lock and settle transactions on Etherscan, the revealed floor, and a check that the onchain `fellMask` matches who fell.
6. Optional: on [Etherscan → Read Contract](https://sepolia.etherscan.io/address/0x6F018aB70630d849B8CD2a738E31C01A50644e88#readContract) call `getRound(roundId)`. → `state = 3` (Settled), with `revealedFloor`, `fellMask` and `positions`.

Add `?practice=1` to the URL for a local practice match. It's clearly labelled as not onchain.

### Controls

| Action | Gamepad | Keyboard P1 | Keyboard P2 |
|---|---|---|---|
| Move | Left stick / D-pad | WASD | Arrow keys |
| Dash / shove | A | Space | Right Ctrl |
| Use scanner | X | E | Right Shift |
| Pause | Start | Esc | — |

- **Solo vs bots:** 1 human against 3 bots (Greedy, Cautious, Bully).
- **Couch:** 2–4 players. Press A on each pad (or Space / Right Ctrl) to join; bots fill empty slots.
- **Scoring:** coins are +1 each. Surviving the drop is +3 plus your coins. Falling scores 0 for the round.
- **Sabotage:** the loser of a round secretly hides 3 extra trapdoors in the next floor while everyone else looks away.
- Press **M** to mute.

### Automated tests

```bash
cd packages/contracts && npm ci && npx hardhat test   # 13 passing (FHEVM mock)
cd ../web && npm ci && npm test                       # 45 passing (vitest)
```

CI runs both suites on every push, plus `npm audit`, a typecheck, the production build, and a check that no server secret name appears in the built bundle.

## Architecture

```mermaid
graph LR
  subgraph Browser["Browser (host screen)"]
    IN["Gamepad API / Keyboard"] --> LOOP["Game loop 60 fps<br/>physics, bots"]
    LOOP --> R3D["render3d (three.js)<br/>Canvas 2D fallback"]
    LOOP --> DIR["Director<br/>round state machine"]
    DIR --> DEF["DeferredReferee"]
    DEF --> CR["ChainReferee<br/>viem + session key"]
    DIR --> PR["PracticeReferee<br/>local, not onchain"]
    CR --> FHE["FHE client<br/>@zama-fhe/relayer-sdk"]
  end
  CR -->|"createMatch / armRound / sabotage /<br/>scanRow / lockRound / settleRound"| SC[("Trapdoor.sol<br/>Ethereum Sepolia")]
  FHE -->|"encrypted sabotage input /<br/>publicDecrypt row + floor"| ZAMA["Zama Relayer + KMS"]
  CR -->|"POST /api/fund"| FUND["/api/fund<br/>Vercel function"]
  FUND -->|"0.01 ETH top-up"| SC
  SC -->|"FHE ops"| COP["Zama FHEVM coprocessor"]
```

- **Game loop and render3d:** 60 fps physics, bots and input. The board is a low-poly three.js scene that loads after first paint. Machines without a hardware GPU keep the Canvas 2D board.
- **Director:** runs the round state machine (countdown, play, buzzer, reveal, results, sabotage) and shows friendly errors with Try again.
- **DeferredReferee / ChainReferee:** every contract call goes through these. Round 1 starts at once while funding, `createMatch` and arming finish in the background. Calls are queued in the order the contract requires.
- **FHE client:** encrypts sabotage tiles in the browser and fetches public decryptions (row scans, the floor) with KMS proofs from Zama's relayer.
- **Trapdoor.sol:** holds the encrypted floor, enforces round order and ACLs, and verifies the KMS proof at settlement.
- **/api/fund:** a Vercel serverless function that tops up the throwaway session key with test ETH, with origin and rate limits.

**Rendering details.** three.js `WebGLRenderer` measured 60 fps on a 2019 MacBook's Iris Plus 655. Two WebGPU tools run only at dev time: `tools/bake.ts` renders procedural [tsl-textures](https://github.com/boytchev/tsl-textures) to JPEGs (193 KB total) that the game samples as ordinary textures, and `tools/postcard.ts` path-traces stills with [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer). Live WebGPU + TSL measured 14–29 fps on the same GPU, so the textures are baked instead.

## Flowchart

One round, from the countdown to settlement:

```mermaid
flowchart TD
  A["Round starts: countdown"] --> B{"Round armed onchain?"}
  B -- "not yet" --> B2["armRound in background<br/>FHE.randEuint64 → encrypted floor"]
  B2 --> C
  B -- yes --> C["45 s of play: move, shove, coins"]
  C --> S{"Scanner used?"}
  S -- yes --> S1["scanRow → publicDecrypt 8 tiles<br/>row lights up"]
  S1 --> C
  S -- no --> D["Buzzer: everyone freezes"]
  D --> E["lockRound: positions + coins onchain<br/>floor made publicly decryptable"]
  E --> F["publicDecrypt the floor + KMS proof"]
  F --> G["DROP: players on trapdoors fall"]
  G --> H["settleRound in background<br/>FHE.checkSignatures"]
  H --> I{"Proof valid?"}
  I -- yes --> J["Round settled ✓ verified onchain"]
  I -- no --> K["Transaction reverts"]
  J --> L{"Last round?"}
  L -- no --> M["Loser secretly picks 3 tiles<br/>encrypted, OR-ed into the next floor"]
  M --> A
  L -- yes --> N["Final scores, winner, Verify panel"]
  E -. "RPC / relayer down" .-> X["Friendly error → Try again"]
  X -.-> E
```

## Tech stack

| Area | Tools |
|---|---|
| Frontend | TypeScript, Vite 6, three.js 0.187 (WebGLRenderer), Canvas 2D fallback, Gamepad API, WebAudio |
| Chain client | viem 2, `@zama-fhe/relayer-sdk` 0.4.5 |
| Smart contracts | Solidity, `@fhevm/solidity` 0.11, OpenZeppelin `confidential-contracts` 0.5.3 (ERC-7984), Hardhat 2, `@fhevm/hardhat-plugin` (mock FHEVM for tests) |
| Blockchain | Ethereum Sepolia, Zama FHEVM coprocessor, relayer and KMS |
| Backend | One Vercel serverless function (`api/fund.ts`) |
| Dev-time graphics | tsl-textures + WebGPURenderer (baked textures), three-gpu-pathtracer (stills) |
| Testing and CI | vitest, Hardhat tests, GitHub Actions, `npm audit` |

## Getting started

### Prerequisites

- Node.js 22 and npm
- A Sepolia RPC URL (the public `https://ethereum-sepolia-rpc.publicnode.com` works)
- A **testnet-only** private key with some Sepolia ETH, for deploying and for funding players
- An Etherscan API key (only to verify a new deployment)

### Installation

```bash
git clone https://github.com/mrfomoweb3/trapdoor-starter.git
cd trapdoor-starter
(cd packages/contracts && npm ci)
(cd packages/web && npm ci)
```

### Environment variables

`packages/web/.env` (copy from `.env.example`):

| Variable | Purpose | Required |
|---|---|---|
| `VITE_SEPOLIA_RPC_URL` | RPC the browser reads from (bundled into the client) | Yes |
| `VITE_EXPLORER` | Block explorer base URL for links | Yes |
| `VITE_REPO_URL` | Repo link shown in the game | No |
| `VITE_RELAYER_API_KEY` | Only if the Sepolia relayer starts requiring auth | No |
| `SEPOLIA_RPC_URL` | Server-side RPC for `/api/fund` | Yes |
| `FUNDER_PRIVATE_KEY` | Testnet-only key that tops up session keys. Server only, never `VITE_` | Yes, for onchain play |
| `ALLOWED_ORIGINS` | Extra origins allowed to call `/api/fund` (comma-separated) | No |
| `FUND_MAX_PER_IP_PER_HOUR` | Top-ups per IP per hour (default 3) | No |

`packages/contracts/.env` (copy from `.env.example`):

| Variable | Purpose | Required |
|---|---|---|
| `SEPOLIA_RPC_URL` | RPC for deploy and spike scripts | Yes |
| `DEPLOYER_PRIVATE_KEY` | Testnet-only deployer key | Yes, to deploy |
| `ETHERSCAN_API_KEY` | Contract verification | Only to verify |
| `TRAPDOOR_ADDRESS` | Reuse an existing deployment in the spike | No |
| `SPIKE_ROUNDS` | Rounds the spike plays (default 5) | No |

### Run locally

```bash
cd packages/web
cp .env.example .env      # fill in FUNDER_PRIVATE_KEY (testnet only)
npm run dev               # http://localhost:5173 (also serves /api/fund)
```

URL flags: `?practice=1` for local practice mode, `?flat=1` to force the 2D board, `?3d=1` to force 3D, `?wallet=1` to sign with a browser wallet instead of the session key.

With an empty `src/chain/deployment.json`, the game runs in practice mode.

## Project structure

```
packages/
  contracts/
    contracts/Trapdoor.sol      the game contract (encrypted floor, rounds, settlement)
    test/                       12 tests on the FHEVM mock (plus a gas report)
    scripts/                    deploy.ts, spike.ts (Sepolia timing run)
  web/
    src/game/                   loop, input, physics, bots, rules, render3d (three.js), render (2D), audio
    src/chain/                  session key, viem client, FHE client, ChainReferee, DeferredReferee, match log
    src/ui/                     HUD, screens, Verify panel, toasts, friendly errors
    src/director.ts             round state machine
    api/fund.ts                 session-key funding (Vercel function)
    tools/                      dev-only texture baking and path-traced stills (not in the build)
    test/                       vitest suites
docs/                           submission texts, video script, media
.github/workflows/ci.yml        tests, audit, typecheck, build, secret check
```

## Deployment

| What | Where |
|---|---|
| Contract | `Trapdoor` (also the ERC-7984 token Trapdoor Coin, TDC) on Sepolia at [`0x6F018aB70630d849B8CD2a738E31C01A50644e88`](https://sepolia.etherscan.io/address/0x6F018aB70630d849B8CD2a738E31C01A50644e88#code) (source verified) |
| Web app | Vercel, root directory `packages/web`: https://trapdoor.mrfomolabs.xyz/ |

```bash
cd packages/contracts
npm run spike:sepolia                    # deploy + 5 full rounds, prints p50/p90 per step
npm run deploy:sepolia                   # writes packages/web/src/chain/{deployment.json,abi.ts}
npm run verify:sepolia -- <address>
```

On Vercel, set `SEPOLIA_RPC_URL` and `FUNDER_PRIVATE_KEY` for the **Production** environment, then redeploy. Keep about 0.5 Sepolia ETH on the funder and refill it as needed.

## Usage: contract functions

| Function | What it does |
|---|---|
| `createMatch(players, roundsTotal)` | Opens a match. The caller becomes its host. |
| `armRound(matchId)` | Generates the next encrypted floor with `FHE.randEuint64()`. |
| `sabotage(roundId, tileA, tileB, tileC, inputProof)` | ORs the loser's three encrypted tiles into the floor. |
| `scanRow(roundId, row)` | Makes one row's 8 bits publicly decryptable. |
| `lockRound(roundId, positions, coins)` | Commits positions, then makes the floor publicly decryptable. |
| `settleRound(roundId, abiEncodedCleartexts, decryptionProof)` | Anyone can call it; checks the KMS proof and computes who fell. |
| `getRound(roundId)` / `getMatch(matchId)` | Read state, `revealedFloor`, `fellMask`, `positions` and scores. |
| `confidentialBalanceOf(holder)` | ERC-7984: the holder's encrypted TDC balance handle. Only the holder can decrypt it. |
| `chestHandle(roundId)` | The round's encrypted chest. It is ACL-allowed to the contract only, so nobody can decrypt it. |
| `confidentialTransfer(to, amount, proof)` | ERC-7984: send TDC with an encrypted amount. |

## Sepolia timings

From `npm run spike:sepolia` (5 full rounds on Sepolia, public RPC, Dec 2026), measured on the first contract version, before the ERC-7984 chests. Times in ms. The chest adds one encrypted random draw to `armRound` and a mint to `settleRound` when player 1 survives.

| Step | p50 | p90 | gas |
|---|---|---|---|
| armRound | 13 526 | 15 996 | 586 654 |
| sabotage (encrypt + tx) | 32 527 | 35 911 | 620 885 |
| scanRow tx | 12 951 | 16 814 | 456 274 |
| scan decrypt | 4 993 | 6 167 | – |
| lockRound | 12 448 | 17 653 | 396 816 |
| reveal decrypt | 5 605 | 6 235 | – |
| settleRound | 17 447 | 21 555 | 389 766 |

Buzzer → drop: p50 18.7 s, p90 23.4 s. createMatch: 140 666 gas. Sabotage runs in the background during the countdown, and the scan and lock calls wait for it.

In the browser, round 1 starts about 5 s after the first visit, because funding the session key, `createMatch` and arming round 1 all happen while people play. The first reveal of a session can be slow on a slow connection. The Zama SDK downloads its public key and CRS (several MB) on first use, and the drop waits for that. The download starts 2–4 s after the page opens, before anyone presses Start, so on a normal connection it's done long before the first buzzer. On a ~60 KB/s link it isn't: we measured 101 s for round 1 there, and 10–18 s for rounds 2–5. On later visits the browser serves both files from its cache, so there is no download at all (measured: `PublicKey` 33 KB and `CRS` 4.6 MB, both `fromCache` on the second visit).

If the RPC, the relayer or the funding endpoint drops out, the game says which one failed and offers Try again. We checked all three by blocking each in a headless browser and then unblocking: each match carried on to a settled drop.

Gas on the mock: createMatch 68.6k · armRound 259.5k (with the chest) · sabotage 334.8k · scanRow 149.1k · lockRound (4p) 131.7k · settleRound 132.3k, plus the ERC-7984 mint when player 1 survives.

## Security notes

- The funder key exists only in server env (Vercel / local `.env`). The client only receives `VITE_*` values; CI fails the build if a server secret name appears in `dist/`.
- `/api/fund` validates addresses, only answers the game's own origin (`ALLOWED_ORIGINS` adds more), tops up to 0.01 ETH only when the balance is below half that, and allows one top-up in flight per address. It rate-limits to 3 top-ups per IP and 40 per serverless instance per hour; the slot is reserved before any network call, so parallel requests can't slip past. The limits live in memory, so they are best effort across instances: keep the funder wallet small (about 0.5 Sepolia ETH) and refill it as needed. Covered by `test/fund.test.ts`.
- The session key is a throwaway testnet key stored in `localStorage`. It never holds real value.
- Chain data is rendered with `textContent` only (no `innerHTML`). CSP headers are set in `packages/web/vercel.json`.
- All sound effects are synthesized at runtime with WebAudio: no third-party audio assets.

## Roadmap

- [x] `Trapdoor.sol` with encrypted floor, sabotage, row scans, lock-then-reveal and proof-checked settlement
- [x] Solo vs bots and 2–4 player couch mode (gamepads and keyboard)
- [x] Live on Sepolia with no wallet popups (session key + funding function)
- [x] three.js low-poly board with a 2D fallback
- [x] Verify panel and verified contract source
- [x] ERC-7984 confidential coin chests, with a private balance only the holder can decrypt
- [x] Friendly recovery from RPC, relayer and funding failures
- [ ] Online play, each player on their own screen
- [ ] Positions proven onchain instead of reported by the host
- [x] Zama's keys preloaded before the first buzzer: the download starts 2–4 s after the page opens, and later visits load them from the browser cache (measured)

## Contributing

1. Fork the repo and create a branch: `git checkout -b my-change`.
2. Make your change. Keep TypeScript strict, and add a test for any bug fix.
3. Run the checks:
   ```bash
   (cd packages/contracts && npx hardhat test)
   (cd packages/web && npm run typecheck && npm test && npm run build)
   ```
4. Open a pull request that explains what changed and why.

Never commit `.env` files or private keys, and use testnet keys only.

## License

[BSD-3-Clause-Clear](LICENSE), matching the Zama libraries.

## Team and acknowledgements

- Built by _add team_ ([@mrfomoweb3](https://github.com/mrfomoweb3)) for the Zama Developer Program, Season 5: Confidential Gaming.
- [Zama](https://www.zama.org): FHEVM, `@fhevm/solidity`, the relayer SDK and KMS.
- [three.js](https://threejs.org), [tsl-textures](https://github.com/boytchev/tsl-textures) by Pavel Boytchev, [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) and three-mesh-bvh by Garrett Johnson.
- [viem](https://viem.sh), [Vite](https://vite.dev), [Hardhat](https://hardhat.org), [vitest](https://vitest.dev).
