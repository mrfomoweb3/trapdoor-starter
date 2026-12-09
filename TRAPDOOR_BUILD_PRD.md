# TRAPDOOR — Build PRD

**A couch party brawler with a floor that nobody can see. Not the players, not the host, not the dev.**

| | |
|---|---|
| Event | Zama Developer Program, Mainnet Season 5, Special Bounty: **Confidential Gaming** |
| Deadline | **Mon Dec 14 2026, 23:59 AOE** (= Tue Dec 15, 12:59 WAT). Internal freeze: **Sun Dec 13, 23:59 WAT** |
| Submit | https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming |
| Prize | 5,000 cUSDT (1st 2,500 / 2nd 1,500 / 3rd 1,000) |
| Chain | Ethereum **Sepolia** (Zama Protocol / FHEVM) |
| Status | Contract **written, compiled and tested** (10/10 passing on the FHEVM mock). Sepolia spike and web client still to do. |
| Owner | Success (@xcessweb3) |

---

## 0. TL;DR for the builder (Claude Code / you)

1. The **contract is done**: `packages/contracts/contracts/Trapdoor.sol`. Run the tests (`npm run test:offline`) and do not change its security properties (§6.3).
2. **Day 1:** deploy to Sepolia and time arm, scan, lock, decrypt and settle (§12). Use the kill conditions in §15.
3. Build `packages/web`: Vite, TypeScript, Canvas 2D, Gamepad API, viem, `@zama-fhe/relayer-sdk/web`. No React is needed for the game loop.
4. Build the **Solo vs bots** mode first, because judges play alone. Then add couch multiplayer with 2–4 gamepads.
5. The player never sees a wallet. A session key is created and funded silently by `/api/fund` (§8).
6. Every round can be **verified** in-game in the Verify panel, which links to Sepolia Etherscan (§7.8).

---

## 1. Why this wins (competitive position)

**The field.** A GitHub scan on Dec 6 found about 45 Season 5 entries. This is a lower bound, since READMEs were not readable from the sandbox.

| Cluster | Count | Examples | Grade |
|---|---|---|---|
| Dice / Liar's Dice / RPS duels | ~9 | hushdice, bluff-dice, cipherhand, sealed-dice-duel | Saturated |
| Card duels / blackjack | ~7 | hush-duel, sealed-tiles, hushjack, veilborn | Saturated |
| Heist / vault / battleship fog-of-war | ~7 | Vault-Heist, Deadfall, VeilBreaker, cipher-fleet, shadow-fleet | Saturated |
| Social deduction | 3 | snitch, wolfbehindu, loup-garou-fhemv | Contested |
| Minefield / push-your-luck | 2 | cipher-mines, Deadfall traps | Contested |
| "Lock in, then reveal" real-time-ish | 1 | siegebreak (tower defence, wave encrypted until towers locked) | Closest analogue |
| **Real-time, multiplayer, gamepad, couch** | **0 found** | searched: realtime/arena/gamepad/party/brawler/trapdoor/floor/lava/musical chairs | **Open** |

**Our edge, in one line:** every other entry is a turn-based click game. Trapdoor is a 60fps party game you play with gamepads, where the chain is a referee nobody can bribe.

**Why FHE is essential, not decorative.** Write this into the README and the video.

| Mechanic | Why commit-reveal / VRF / a server can't do it |
|---|---|
| Hidden floor | VRF output is public as soon as it is delivered. Commit-reveal means the committer knows the floor. A server means you trust the server. With FHE, **nobody** knows it. |
| Sabotage merge | The loser's secret tiles are OR-ed into an encrypted floor. Nobody can tell which traps are random and which are sabotage. |
| Row scan | Reveals 8 bits of an encrypted 64-bit floor and nothing else. A selective reveal without a trusted party. |
| Buzzer | Positions are committed **before** the floor becomes decryptable. This order is enforced onchain. |
| Settlement | Anyone can settle with a KMS proof (`FHE.checkSignatures`). The contract computes who fell. |

---

## 2. Official rules → how we satisfy each

Source: https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming

| Rule / criterion | Our answer | Proof artefact |
|---|---|---|
| Built on the Zama Protocol, deployed to **Sepolia** | `Trapdoor.sol` uses `ZamaEthereumConfig` and is deployed on Sepolia | Etherscan link in README and Verify panel |
| Smart contract **and frontend** | Contract plus browser game (Vercel) | Live URL |
| Clear documentation | README: what / why FHE / how to play / architecture / trust model / verify / run locally | `README.md` |
| 3-min video pitch by a **real person** (no AI video or voice) | Success on camera, plus real friends playing on gamepads | YouTube / Loom link |
| X post introducing the project | Draft in §17 | Tweet URL |
| Gameplay & UX | 45s rounds, shoving, scanners, sabotage comeback, bots, no wallet popups | Video + live URL |
| Confidentiality design | Floor ACL is contract-only; selective row reveal; encrypted sabotage merge | §6, tests |
| Fairness: onchain, verifiable randomness | `FHE.randEuint64()` ×2 onchain; full floor revealed with a KMS proof verified onchain; Verify panel | Tests + Verify panel |
| Functionality: full round playable and verifiable on Sepolia | Solo-vs-bots round completes end-to-end on Sepolia | Live URL, tx links |
| Demo quality | Couch footage plus a screen capture of the Verify panel | Video |
| Code quality: clean, tested, documented | 10 contract tests, typed client, CI | `npm test`, GitHub Actions |
| Fun ("FHE is the entry ticket, not the goal") | It's a party game first | Video |

---

## 3. Product

### 3.1 One-liner
Run, shove and grab coins on an 8×8 floor for 45 seconds. At the buzzer, everyone freezes, the floor is revealed, and whoever is standing on a trapdoor drops.

### 3.2 Modes (MVP)

| Mode | Players | Who it's for | Priority |
|---|---|---|---|
| **Solo vs Bots** | 1 human + 1–3 bots, keyboard or gamepad | Judges, first-time visitors | **P0** |
| **Couch** | 2–4 humans on gamepads (bots fill empty slots) | The video, real play | **P0** |
| Online (each player on their own screen) | — | Post-hackathon | Non-goal |

### 3.3 Match structure
- A match is 5 rounds (configurable 3–7 in the lobby; the contract allows up to 15).
- Score per round: survive = **+3**, plus coins collected (capped at 20). Falling = 0 for the round. Scores are stored onchain in `Match.scores`.
- Highest total after the last round wins. Ties are shared.

### 3.4 Round flow (players' view)

```
[SHUFFLING FLOOR]  ← armRound tx (pre-generated during the previous round, usually instant)
[SABOTAGE]         ← round 2+: last round's loser secretly picks 3 tiles (others look away)
[3-2-1 GO]
[PLAY 45s]         ← 60fps local. Coins, shoves, scanner pickups → scanRow txs
[BUZZER! FREEZE]   ← lockRound tx (positions + coins)
[FLOOR SHAKING…]   ← relayer publicDecrypt(floor) (latency hidden here)
[DROP!]            ← trapdoors open, fallers animate down
[✓ Verified onchain] ← settleRound tx confirms in the background
[RESULTS]          ← scores, "Verify this round" button, next round
```

### 3.5 Controls

| Action | Gamepad (standard mapping) | Keyboard P1 | Keyboard P2 |
|---|---|---|---|
| Move | Left stick / D-pad | WASD | Arrow keys |
| Dash / shove | A (button 0) | Space | Right Ctrl |
| Use scanner | X (button 2) | E | Right Shift |
| Pause | Start (button 9) | Esc | — |
| Sabotage cursor | Stick to move, A to place, B to undo | WASD / Space / Backspace | — |

- Gamepads are detected with `navigator.getGamepads()`; up to 4. Hot-plugging is supported.
- Lobby: "Press A to join". Each joined pad gets a colour (Blue, Red, Yellow, Green).

### 3.6 Mechanics (exact)
- **Board.** 8×8 tiles. Tile index `t = row*8 + col` (0..63). Each tile is 72px logical, so the board is 576×576, scaled to fit.
- **Movement.** Continuous, max speed 4.2 tiles/s, with acceleration and friction. Players are circles with radius 0.32 tiles.
- **Dash/shove.** 0.18s burst at 2.4× speed, 1.1s cooldown. On contact, the target gets an impulse of 6 tiles/s along the contact normal. The board edge is a wall.
- **Coins.** Up to 6 on the board; a new one spawns 1.5s after one is collected, on a random tile. +1 each.
- **Scanner pickups.** 1 spawns at t=10s and another at t=25s (2 per round = contract `MAX_SCANS`). Press X to scan **the row you're standing in**. A row already scanned this round can't be scanned again. The UI greys out the scanner and shows "row scanned".
- **Scan result.** When it arrives, the 8 tiles in that row show **red (trap)** or **green (safe)** to everyone for the rest of the round.
- **Buzzer.** At t=45s, input stops and players snap to the tile under their centre. That's the position sent to `lockRound`.
- **Sabotage (round 2+).** The previous round's loser (lowest round points; ties go to the lowest total score, then random) places 3 tiles. Duplicates are allowed. Bot losers pick randomly, weighted towards the centre.
- **Results.** Fallers play a drop animation. Survivors get a bounce and "+3 +coins".

### 3.7 Bots (P0, needed for judges)
A per-frame utility AI:
1. Go for the nearest coin, weighted by distance and by whether the tile is known safe.
2. In the last 8s, move to the best known-safe tile: one from a scanned green row, else a tile with no information.
3. Use the scanner immediately if holding one in an unscanned row.
4. Shove a human within 1.2 tiles with 25% chance per second.
5. Three personalities (Greedy, Cautious, Bully) set the weights.

---

## 4. No-wallet UX (it must not feel like Web3)

- **No connect-wallet button, ever**, in the play path.
- On first load the client creates a session key with `generatePrivateKey()` from viem, stores it in `localStorage["trapdoor.sk"]` (wrapped in try/catch, with an in-memory fallback), and calls `POST /api/fund`.
- The funding API tops the key up to 0.05 Sepolia ETH. That covers several matches (~1.1M gas per round, measured on the mock).
- All txs are signed silently with the session key. FHE inputs (sabotage) are encrypted for `(contract, sessionAddress)`, and the session key is `msg.sender`, which matches the input binding.
- The only crypto vocabulary on screen is the small "Verified onchain ✓" badge and the Verify panel.
- If funding fails (faucet empty or rate-limited), show a friendly modal: "The referee is out of gas. Try again in a minute." Offer "Use my own Sepolia wallet" as a hidden fallback (`?wallet=1` → EIP-1193 provider).

---

## 5. Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (host screen)"]
    GP[Gamepad API / Keyboard] --> GL[Game loop 60fps<br/>physics, bots, render]
    GL --> SM[Round state machine]
    SM --> CH[Chain client<br/>viem + session key]
    SM --> FX[FHE client<br/>relayer-sdk/web]
    VP[Verify panel] --> CH
  end
  CH -- txs: createMatch / armRound / sabotage / scanRow / lockRound / settleRound --> SEP[(Sepolia<br/>Trapdoor.sol + FHEVM)]
  FX -- encrypt sabotage inputs / publicDecrypt(row, floor) --> REL[Zama Relayer + KMS]
  REL -. decryption proof .-> SM
  SEP <-. coprocessor .-> COP[Zama coprocessors]
  CH -- POST /api/fund --> FUND[Vercel fn: funder]
  FUND -- 0.05 ETH --> SEP
```

**Trust model (put this in the README, word for word):**
- **Nobody** can see the floor before the buzzer, including the host's session key, the dev and the funder. The floor ciphertext is ACL-allowed **only to the contract** and becomes publicly decryptable **only inside `lockRound`**, after positions are committed. Tested in `only host can arm / scan / lock; floor is not decryptable before lock`.
- The host browser reports positions and coins. Everyone sits in front of the same screen, so a host lying about positions is visible to the room. Coins are labelled **offchain-sourced** and capped onchain at 20. Making movement fully onchain is a non-goal; it would add lag.
- Settlement is **permissionless and proof-verified** (`FHE.checkSignatures`). Forged cleartexts revert (tested). Replay reverts (tested).

---

## 6. Smart contract (DONE)

### 6.1 Files
```
packages/contracts/
  contracts/Trapdoor.sol        # the game
  test/Trapdoor.test.ts         # 9 behaviour tests
  test/gas.report.ts            # gas per call
  scripts/deploy.ts             # deploys + writes web/src/chain/deployment.json (abi+address)
  hardhat.config.ts             # @fhevm/hardhat-plugin, sepolia network
  .env.example
```

### 6.2 Versions (pinned, tested)
- `@fhevm/hardhat-plugin@0.4.2` with peers `@fhevm/solidity@0.11.1`, `@fhevm/mock-utils@0.4.2`, `@zama-fhe/relayer-sdk@0.4.1`, `hardhat@^2.22`, `ethers@^6.16`
- The contract also compiles cleanly against `@fhevm/solidity@0.13.4` (latest on npm, Dec 6). **Keep 0.11.1 for the MVP**, because that's what the mock plugin's peer range supports. On Day 1, check whether Sepolia's current host contracts require a newer version. If they do, bump and re-run the tests.
- Solidity 0.8.27, optimizer 800 runs, `evmVersion: cancun`
- Web: `@zama-fhe/relayer-sdk@0.4.x` (`/web` export), `viem@2`

### 6.3 Security invariants (do NOT break)
1. `floor` gets `FHE.allowThis` only. **Never** `FHE.allow(floor, host)`. Never `makePubliclyDecryptable(floor)` outside `lockRound`.
2. `lockRound` stores positions **before** `makePubliclyDecryptable(floor)`.
3. `sabotage` only when `Armed`, at most once, and only before any scan.
4. Only the row ciphertext (`and(shr(floor,row*8),0xFF)`) becomes public on a scan. Max 2 scans, unique rows.
5. `settleRound` verifies `FHE.checkSignatures` and moves state `Locked → Settled` (replay guard).
6. Rounds lock strictly in order (`r.index == m.roundsSettled`). Pre-generating later rounds is allowed.

### 6.4 Public interface

```solidity
function createMatch(uint8 players, uint8 roundsTotal) external returns (uint256 matchId);
function armRound(uint256 matchId) external returns (uint256 roundId);                 // host
function sabotage(uint256 roundId, externalEuint8 a, externalEuint8 b, externalEuint8 c, bytes calldata proof) external; // host
function scanRow(uint256 roundId, uint8 row) external returns (bytes32 rowHandle);      // host
function lockRound(uint256 roundId, uint8[] calldata positions, uint8[] calldata coins) external; // host
function settleRound(uint256 roundId, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external; // anyone
// views: getMatch, getRound, floorHandle, scanHandle, matchCount, roundCount
// events: MatchCreated, RoundArmed, RoundSabotaged, ScanRequested, RoundLocked, RoundSettled
```

### 6.5 Full source (as tested)

<details><summary><code>contracts/Trapdoor.sol</code></summary>

```solidity
// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Trapdoor — a real-time couch brawler whose floor nobody can see.
contract Trapdoor is ZamaEthereumConfig {
    uint8 public constant GRID = 8;
    uint8 public constant TILES = 64;
    uint8 public constant MAX_PLAYERS = 4;
    uint8 public constant MAX_SCANS = 2;
    uint8 public constant MAX_ROUNDS = 15;
    uint8 public constant MAX_COINS = 20;
    uint32 public constant SURVIVE_POINTS = 3;

    enum RoundState { None, Armed, Locked, Settled }

    struct Match {
        address host;
        uint8 players;
        uint8 roundsTotal;
        uint8 roundsSettled;
        uint8 roundsArmed;
        uint32[4] scores;
    }

    struct Round {
        uint256 matchId;
        uint8 index;
        RoundState state;
        bool sabotaged;
        uint8 scansUsed;
        uint8 scannedRowsMask;
        uint8 fellMask;
        uint64 revealedFloor;
        euint64 floor;
        uint8[4] positions;
        uint8[4] coins;
    }

    uint256 public matchCount;
    uint256 public roundCount;
    mapping(uint256 => Match) private _matches;
    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => mapping(uint8 => euint64)) private _scans;

    event MatchCreated(uint256 indexed matchId, address indexed host, uint8 players, uint8 roundsTotal);
    event RoundArmed(uint256 indexed matchId, uint256 indexed roundId, uint8 index, bytes32 floorHandle);
    event RoundSabotaged(uint256 indexed roundId, bytes32 floorHandle);
    event ScanRequested(uint256 indexed roundId, uint8 row, bytes32 rowHandle);
    event RoundLocked(uint256 indexed roundId, uint8[] positions, uint8[] coins, bytes32 floorHandle);
    event RoundSettled(uint256 indexed matchId, uint256 indexed roundId, uint64 floor, uint8 fellMask, uint32[4] scores);

    error NotHost(); error BadConfig(); error BadState(); error BadInput();
    error ScanLimit(); error RowAlreadyScanned(); error MatchOver();

    modifier onlyHostOfRound(uint256 roundId) {
        if (_matches[_rounds[roundId].matchId].host != msg.sender) revert NotHost();
        _;
    }

    function createMatch(uint8 players, uint8 roundsTotal) external returns (uint256 matchId) {
        if (players < 2 || players > MAX_PLAYERS || roundsTotal == 0 || roundsTotal > MAX_ROUNDS) revert BadConfig();
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.host = msg.sender;
        m.players = players;
        m.roundsTotal = roundsTotal;
        emit MatchCreated(matchId, msg.sender, players, roundsTotal);
    }

    /// floor = rand & rand => each tile is a trapdoor with p = 1/4
    function armRound(uint256 matchId) external returns (uint256 roundId) {
        Match storage m = _matches[matchId];
        if (m.host != msg.sender) revert NotHost();
        if (m.roundsArmed >= m.roundsTotal) revert MatchOver();
        euint64 floor_ = FHE.and(FHE.randEuint64(), FHE.randEuint64());
        FHE.allowThis(floor_);
        roundId = ++roundCount;
        Round storage r = _rounds[roundId];
        r.matchId = matchId;
        r.index = m.roundsArmed;
        r.state = RoundState.Armed;
        r.floor = floor_;
        m.roundsArmed += 1;
        emit RoundArmed(matchId, roundId, r.index, FHE.toBytes32(floor_));
    }

    function sabotage(uint256 roundId, externalEuint8 tileA, externalEuint8 tileB, externalEuint8 tileC, bytes calldata inputProof)
        external onlyHostOfRound(roundId)
    {
        Round storage r = _rounds[roundId];
        if (r.state != RoundState.Armed || r.sabotaged || r.scansUsed != 0) revert BadState();
        euint64 one = FHE.asEuint64(1);
        euint64 mask = FHE.or(
            FHE.or(FHE.shl(one, FHE.fromExternal(tileA, inputProof)), FHE.shl(one, FHE.fromExternal(tileB, inputProof))),
            FHE.shl(one, FHE.fromExternal(tileC, inputProof))
        );
        euint64 floor_ = FHE.or(r.floor, mask);
        FHE.allowThis(floor_);
        r.floor = floor_;
        r.sabotaged = true;
        emit RoundSabotaged(roundId, FHE.toBytes32(floor_));
    }

    function scanRow(uint256 roundId, uint8 row) external onlyHostOfRound(roundId) returns (bytes32 rowHandle) {
        Round storage r = _rounds[roundId];
        if (r.state != RoundState.Armed) revert BadState();
        if (row >= GRID) revert BadInput();
        if (r.scansUsed >= MAX_SCANS) revert ScanLimit();
        uint8 bit = uint8(1) << row;
        if (r.scannedRowsMask & bit != 0) revert RowAlreadyScanned();
        euint64 rowBits = FHE.and(FHE.shr(r.floor, row * GRID), uint64(0xFF));
        FHE.allowThis(rowBits);
        FHE.makePubliclyDecryptable(rowBits);
        _scans[roundId][row] = rowBits;
        r.scansUsed += 1;
        r.scannedRowsMask |= bit;
        rowHandle = FHE.toBytes32(rowBits);
        emit ScanRequested(roundId, row, rowHandle);
    }

    function lockRound(uint256 roundId, uint8[] calldata positions, uint8[] calldata coins) external onlyHostOfRound(roundId) {
        Round storage r = _rounds[roundId];
        Match storage m = _matches[r.matchId];
        if (r.state != RoundState.Armed) revert BadState();
        if (r.index != m.roundsSettled) revert BadState();
        if (positions.length != m.players || coins.length != m.players) revert BadInput();
        for (uint8 p = 0; p < m.players; p++) {
            if (positions[p] >= TILES || coins[p] > MAX_COINS) revert BadInput();
            r.positions[p] = positions[p];
            r.coins[p] = coins[p];
        }
        r.state = RoundState.Locked;
        FHE.makePubliclyDecryptable(r.floor);
        emit RoundLocked(roundId, positions, coins, FHE.toBytes32(r.floor));
    }

    function settleRound(uint256 roundId, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external {
        Round storage r = _rounds[roundId];
        if (r.state != RoundState.Locked) revert BadState();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.floor);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        uint64 floor_ = uint64(abi.decode(abiEncodedCleartexts, (uint256)));
        Match storage m = _matches[r.matchId];
        uint8 fell;
        for (uint8 p = 0; p < m.players; p++) {
            if ((floor_ >> r.positions[p]) & 1 == 1) fell |= uint8(1) << p;
            else m.scores[p] += SURVIVE_POINTS + r.coins[p];
        }
        r.revealedFloor = floor_;
        r.fellMask = fell;
        r.state = RoundState.Settled;
        m.roundsSettled += 1;
        emit RoundSettled(r.matchId, roundId, floor_, fell, m.scores);
    }

    // views: getMatch, getRound, floorHandle, scanHandle (see repo file for full bodies)
}
```
</details>

> The repo file is canonical (it includes full NatSpec and the view functions). This block is for reading.

### 6.6 Test results (mock FHEVM, Dec 6)

```
Trapdoor
  ✔ rejects bad match config
  ✔ only host can arm / scan / lock; floor is not decryptable before lock
  ✔ full round: scan reveals exactly the row, settle computes falls and scores
  ✔ settle is replay-protected and rejects forged cleartexts
  ✔ sabotage tiles are always trapdoors after settlement
  ✔ sabotage is blocked after a scan (scans never go stale)
  ✔ pre-generation: rounds lock strictly in order; match caps rounds
  ✔ floor density is roughly 1/4 across rounds (sanity)
  ✔ rejects bad lock inputs
10 passing (incl. gas report)
```

### 6.7 Gas (mock, Dec 6). Re-measure on Sepolia on Day 1.

| Call | Gas |
|---|---|
| createMatch | 68,546 |
| armRound | 192,702 |
| sabotage | 334,786 |
| scanRow | 149,055 |
| lockRound (4 players) | 131,665 |
| settleRound | 132,301 |
| **Full round (arm + sabotage + 2 scans + lock + settle)** | **≈1.09M** |

At 2–10 gwei, a 5-round match costs about 0.011–0.055 Sepolia ETH, so fund each session key to 0.05.

---

## 7. Web client (`packages/web`)

### 7.1 Stack
- **Vite + TypeScript (strict)**, single page, no framework for the game. A tiny DOM overlay for menus (plain TS, or Preact if wanted, ≤5 kB).
- **Canvas 2D** renderer, fixed-timestep loop (60 Hz update, rAF render). Target ≤200 kB JS before the SDK, and 60fps on a mid-range laptop.
- `viem@2` for chain calls. `@zama-fhe/relayer-sdk/web` for encryption and public decryption, **lazy-loaded** after the title screen so first paint is instant.
- Audio: WebAudio, with ~8 SFX (step, dash, coin, scan ping, buzzer, rumble, drop, win). Use the Gamepad haptics API where available (`vibrationActuator.playEffect`).
- Hosting: **Vercel** (static site plus `/api/fund`).

### 7.2 Repo layout

```
trapdoor/
  packages/contracts/          # done
  packages/web/
    index.html
    vite.config.ts
    src/
      main.ts                  # boot, title screen, lazy-load chain
      config.ts                # env + constants
      chain/
        deployment.json        # written by contracts deploy script
        session.ts             # session key + funding
        client.ts              # viem public/wallet clients, typed calls, receipts → handles
        fhe.ts                 # relayer-sdk init, encryptSabotage, publicDecryptWithRetry
        roundFlow.ts           # the round state machine (§7.5)
      game/
        loop.ts                # fixed timestep
        input.ts               # Gamepad API + keyboard → PlayerInput
        physics.ts             # movement, dash, shove, walls
        world.ts               # tiles, coins, pickups, players
        bots.ts                # utility AI (§3.7)
        render.ts              # canvas drawing, shake, drop animation
        sabotage.ts            # eyes-closed tile picker
        audio.ts
      ui/
        hud.ts lobby.ts results.ts verify.ts toast.ts
      styles.css
  api/
    fund.ts                    # Vercel serverless funder
  README.md
  .github/workflows/ci.yml     # contracts tests + web typecheck/build
```

### 7.3 `chain/session.ts`

```ts
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

const KEY = "trapdoor.sk";
let memoryKey: `0x${string}` | null = null;

function load(): `0x${string}` | null {
  try { return (localStorage.getItem(KEY) as `0x${string}` | null) ?? memoryKey; } catch { return memoryKey; }
}
function save(k: `0x${string}`) {
  memoryKey = k;
  try { localStorage.setItem(KEY, k); } catch { /* private mode: memory only */ }
}

export function getSessionAccount(): PrivateKeyAccount {
  let k = load();
  if (!k) { k = generatePrivateKey(); save(k); }
  return privateKeyToAccount(k);
}

export async function ensureFunded(address: `0x${string}`): Promise<void> {
  const res = await fetch("/api/fund", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "fund_failed");
}
```

### 7.4 `chain/fhe.ts`

```ts
import { initSDK, createInstance, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import { toHex } from "viem";
import { RPC_URL } from "../config";

let instance: FhevmInstance | null = null;

export async function getFhe(): Promise<FhevmInstance> {
  if (instance) return instance;
  await initSDK({ thread: 0 }); // no SharedArrayBuffer => no COOP/COEP headers needed
  instance = await createInstance({ ...SepoliaConfig, network: RPC_URL });
  return instance;
}

/** Encrypt 3 tile indices (0..63) for the sabotage call. Bound to (contract, session address). */
export async function encryptSabotage(contract: `0x${string}`, user: `0x${string}`, tiles: [number, number, number]) {
  const fhe = await getFhe();
  const enc = await fhe.createEncryptedInput(contract, user).add8(tiles[0]).add8(tiles[1]).add8(tiles[2]).encrypt();
  return { handles: enc.handles.map((h) => toHex(h)) as [`0x${string}`, `0x${string}`, `0x${string}`], proof: toHex(enc.inputProof) };
}

/** Public decrypt with retry: the coprocessor/KMS may need a few seconds after the tx is mined. */
export async function publicDecryptWithRetry(handle: `0x${string}`, timeoutMs = 120_000) {
  const fhe = await getFhe();
  const t0 = performance.now();
  let delay = 1500;
  for (;;) {
    try {
      const r = await fhe.publicDecrypt([handle]);
      const key = (Object.keys(r.clearValues).find((k) => k.toLowerCase() === handle.toLowerCase()) ?? handle) as `0x${string}`;
      return { value: BigInt(r.clearValues[key] as bigint), abi: r.abiEncodedClearValues, proof: r.decryptionProof, ms: performance.now() - t0 };
    } catch (e) {
      if (performance.now() - t0 > timeoutMs) throw e;
      await new Promise((res) => setTimeout(res, delay));
      delay = Math.min(delay * 1.5, 6000);
    }
  }
}
```

> **Day-1 check:** confirm that `createEncryptedInput(...).encrypt()` returns `handles: Uint8Array[]` and `inputProof: Uint8Array` in 0.4.x (the types say so). Also check whether the Sepolia relayer needs `auth` (an API key). If it does, add `VITE_RELAYER_API_KEY` and pass `auth`.

### 7.5 Round state machine (`chain/roundFlow.ts`): latency masking is the product

```
LOBBY
 └─ createMatch(players, rounds) ─────────────► (tx, ~12–20s, hidden behind "How to play" card)
 └─ armRound(match) for round 0 ──────────────► (tx)
ROUND_INTRO
 ├─ if round>0 && loser: SABOTAGE → encryptSabotage → sabotage(roundId,…) (tx; "Mixing the floor…" 3s minimum)
 └─ kick off armRound(match) for round+1 in the background (pre-generation)  ◄── key latency trick
PLAY (45s, fully local)
 ├─ scanner used → scanRow(roundId,row) tx → wait receipt → handle = scanHandle(roundId,row)
 │     → publicDecryptWithRetry(handle) → light up row (HUD shows "SCANNING ROW 3…" with a sweep animation)
 │     → if the round ends before the result arrives, show it during REVEAL anyway (still fun)
BUZZER
 └─ freeze → lockRound(roundId, positions, coins) tx
REVEAL_WAIT ("floor shaking", camera rumble, controller rumble, heartbeat SFX; loops until ready)
 └─ publicDecryptWithRetry(floorHandle)  → floor bits (KMS-signed)
DROP
 └─ animate falls immediately from the KMS-signed bits (do not wait for settlement)
 └─ settleRound(roundId, abi, proof) tx in background → badge "✓ Verified onchain" when mined
RESULTS → ROUND_INTRO | MATCH_END
```

Rules:
- **Never block gameplay on a tx** except at the buzzer → reveal, where the freeze is diegetic.
- Every tx goes through one queue with a nonce manager (`viem` `nonceManager`) so pre-generation and scans don't collide.
- Every awaited step has a timeout UI: after 60s show "The chain is slow. Keep playing, the result will settle in the background." Offer **Continue** (start the next round with the pre-armed floor; settle later). Only possible if the next round is armed. Otherwise, wait.
- Store `{matchId, roundIds, txHashes, handles, timings}` in memory and in `sessionStorage` so a refresh can resume reveal/settle.

### 7.6 `game/input.ts` (Gamepad + keyboard)

```ts
export type PlayerInput = { x: number; y: number; dash: boolean; scan: boolean; start: boolean };
const DEADZONE = 0.18;
const dz = (v: number) => (Math.abs(v) < DEADZONE ? 0 : v);

export function readPad(index: number, prev: Map<number, boolean[]>): PlayerInput | null {
  const pad = navigator.getGamepads?.()[index];
  if (!pad || !pad.connected) return null;
  const b = pad.buttons.map((x) => x.pressed);
  const last = prev.get(index) ?? [];
  const edge = (i: number) => !!b[i] && !last[i];
  prev.set(index, b);
  let x = dz(pad.axes[0] ?? 0), y = dz(pad.axes[1] ?? 0);
  if (b[14]) x = -1; if (b[15]) x = 1; if (b[12]) y = -1; if (b[13]) y = 1; // d-pad
  return { x, y, dash: edge(0), scan: edge(2), start: edge(9) };
}

export function rumble(index: number, ms = 220, strong = 0.8) {
  const pad = navigator.getGamepads?.()[index] as (Gamepad & { vibrationActuator?: any }) | null;
  pad?.vibrationActuator?.playEffect?.("dual-rumble", { duration: ms, strongMagnitude: strong, weakMagnitude: strong / 2 }).catch(() => {});
}
```
Keyboard mappings are in §3.5. Normalise diagonal vectors. Poll every update tick, not on events.

### 7.7 Rendering and feel
- Art direction: **clean flat toy look**. A dark navy room, a cream tile floor with subtle grout, four bold player colours, gold coins, a neon-green scanner. One font (e.g. "Rubik" or "Space Grotesk").
- Juice: screen shake on shove, squash-and-stretch on dash, coin sparkle, tile tremble during REVEAL_WAIT, trapdoor flaps opening with players falling (scale → 0, rotate), confetti for the match winner.
- Scanned rows: red/green tile tint plus a small icon (✕ / ✓) for colour-blind safety.
- Accessibility: every colour has a shape or icon; text ≥16px; respect `prefers-reduced-motion` (no shake).

### 7.8 Verify panel (P0, judges will open it)
For the current match, per round:
- Arm tx, sabotage tx (marked "sabotaged: yes/no" — the tiles themselves stay secret forever), scan txs (row + revealed 8 bits), lock tx (positions + coins), settle tx.
- The revealed floor as an 8×8 grid, with player positions overlaid. The fallers are recomputed client-side from the onchain `revealedFloor`, so the user sees it match the onchain `fellMask`.
- "Check it yourself": a copyable snippet showing `getRound(roundId)` on Etherscan's Read Contract tab, and a note that `settleRound` would have reverted if the floor didn't match the KMS proof.
- Links: contract on Sepolia Etherscan, GitHub repo.

---

## 8. Funding API (`api/fund.ts`, Vercel)

```ts
import { createWalletClient, createPublicClient, http, parseEther, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const TARGET = parseEther("0.05");
const MAX_PER_IP_PER_HOUR = 3;
const hits = new Map<string, number[]>(); // per-instance best effort; swap for Upstash/Vercel KV if abused

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const { address } = req.body ?? {};
  if (!isAddress(address)) return res.status(400).json({ error: "bad_address" });

  const ip = (req.headers["x-forwarded-for"] ?? "").split(",")[0] || "unknown";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= MAX_PER_IP_PER_HOUR) return res.status(429).json({ error: "rate_limited" });

  const transport = http(process.env.SEPOLIA_RPC_URL);
  const pub = createPublicClient({ chain: sepolia, transport });
  const bal = await pub.getBalance({ address });
  if (bal >= TARGET / 2n) return res.status(200).json({ funded: false, balance: bal.toString() });

  const account = privateKeyToAccount(process.env.FUNDER_PRIVATE_KEY as `0x${string}`);
  const wallet = createWalletClient({ account, chain: sepolia, transport });
  const hash = await wallet.sendTransaction({ to: address, value: TARGET - bal });
  recent.push(now); hits.set(ip, recent);
  await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  return res.status(200).json({ funded: true, hash });
}
```
Env: `SEPOLIA_RPC_URL`, `FUNDER_PRIVATE_KEY` (a **dedicated** testnet-only key holding ~1 Sepolia ETH). It's never exposed to the client. Monitor its balance daily.

---

## 9. Configuration

`packages/web/.env.example`
```
VITE_SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
VITE_EXPLORER=https://sepolia.etherscan.io
VITE_REPO_URL=https://github.com/<you>/trapdoor
# VITE_RELAYER_API_KEY=   # only if Day-1 spike shows the Sepolia relayer needs auth
```
Vercel project env: `SEPOLIA_RPC_URL`, `FUNDER_PRIVATE_KEY`.

---

## 10. Non-goals (do not build)
- Online multiplayer or netcode, accounts, leaderboards across matches, NFTs, tokens or cUSDT payouts.
- Onchain movement, onchain coin positions, or anti-cheat for the host.
- Mobile phone controllers, a map editor, or more than 4 players.
- Any wallet-connect UI in the main path.

---

## 11. Acceptance criteria (the definition of done)

| # | Criterion | How to verify |
|---|---|---|
| A1 | Contract tests pass | `npm run test` in `packages/contracts` (10 passing) |
| A2 | Deployed and verified on Sepolia Etherscan | Etherscan "Contract ✓" |
| A3 | First visit → playing a Solo round in ≤20s with **zero wallet prompts** | Incognito, fresh browser, stopwatch |
| A4 | A full 5-round Solo match settles every round onchain | Verify panel shows 5 settle txs |
| A5 | 2–4 gamepads join and play; hot-plug works | Two real pads (Xbox + PS) |
| A6 | Scans light the correct row, and it matches the final floor | Verify panel; also covered by contract test |
| A7 | Sabotage tiles are trapdoors in the revealed floor | Contract test plus a manual round |
| A8 | Buzzer → DROP in under 45s at p50 on Sepolia (measured), with no blank screen during waits | Timings logged to console and shown in Verify |
| A9 | Game holds 60fps on a mid-range laptop and in Chrome on a 2019 MacBook | Performance panel |
| A10 | Funding failure, RPC failure and relayer timeout each show a friendly state and recover | Simulate by blocking requests in DevTools |
| A11 | README covers what / why FHE / play / trust model / verify / run locally / addresses | Read-through |
| A12 | Lighthouse: performance ≥85, accessibility ≥90 | Lighthouse in Chrome |

---

## 12. Build plan (8 days, WAT)

| Day | Date | Deliverable | Exit test |
|---|---|---|---|
| D0 | Sun Dec 6 | ✅ Contract and tests, plus this PRD | 10/10 tests passing |
| **D1** | Mon Dec 7 | **Sepolia spike:** deploy; script `spike.ts` runs createMatch → arm → sabotage → scan → lock → decrypt → settle and logs ms for each step ×5 | Timings table in README. Go/pivot per §15 |
| D2 | Tue Dec 8 | Web skeleton: Vite, game loop, 1 player on keyboard and gamepad, tiles, coins, dash | 60fps, feels good |
| D3 | Wed Dec 9 | Full local game: 4 players, shove physics, bots, scanner pickups, buzzer, drop (with a **fake** floor) | A fun round fully offline |
| D4 | Thu Dec 10 | Chain wiring: session key, `/api/fund`, roundFlow state machine, real floor, scans, reveal, settle | A4 passes on Sepolia |
| D5 | Fri Dec 11 | Sabotage phase, results, Verify panel, error states, pre-generation, resume on refresh. **Post a WIP clip on community.zama.org and Discord, and ask for feedback** | A6, A7, A8, A10 |
| D6 | Sat Dec 12 | Polish: art, SFX, rumble, title screen, how-to-play card, accessibility, Lighthouse | A9, A12 |
| D7 | Sun Dec 13 | **Film the video** (real people, gamepads), README, X post, Etherscan verification. **Re-scan the competition** (`gh search repos fhevm --created >=2026-12-01`) | Internal freeze 23:59 |
| D8 | Mon Dec 14 | Buffer, last fixes, **submit before 18:00 WAT** (official cutoff is Tue Dec 15, 12:59 WAT) | Form confirmation |

### D1 spike script outline (`packages/contracts/scripts/spike.ts`, run with `--network sepolia`)
```ts
// 1) deploy (or reuse address) 2) createMatch(2,3) 3) t=now; armRound → receipt → log ms
// 4) encrypt 3 tiles with @zama-fhe/relayer-sdk/node (createInstance({...SepoliaConfig, network: RPC}))
//    sabotage → receipt → log ms
// 5) scanRow(r,3) → receipt; publicDecrypt([scanHandle]) with retry → log ms (scan latency)
// 6) lockRound(r,[0,9],[1,2]) → receipt; publicDecrypt([floorHandle]) with retry → log ms (reveal latency)
// 7) settleRound(r, abi, proof) → receipt → log ms; read getRound and assert fellMask matches bits
// Repeat ×5, print p50/p90 per step and gas per step.
```

---

## 13. QA and the demo reliability gate
- [ ] Fresh incognito → Solo round with no prompts (A3)
- [ ] Two real gamepads plus keyboard simultaneously
- [ ] Kill the network mid-round → state recovers on reconnect
- [ ] Refresh during REVEAL_WAIT → resumes and settles
- [ ] Empty funder → friendly modal, game still playable offline ("practice mode", clearly labelled **not onchain**)
- [ ] Every tx link opens on Etherscan
- [ ] Live URL, repo (public) and video all work in incognito
- [ ] **A labelled practice-mode fallback exists, but the video and judge path always use real Sepolia rounds**

---

## 14. Public-release audit checklist
- **Secrets:** `FUNDER_PRIVATE_KEY` only in Vercel env; `.env` gitignored; no keys in the client bundle (`grep -r "0x" dist/` for 64-hex strings).
- **Abuse:** `/api/fund` validates addresses and rate-limits per IP; funder keeps a low balance. Add a daily cap if needed.
- **Contract:** no value held; host-only mutators; permissionless settle guarded by the KMS proof plus state; no unbounded loops (≤4 players).
- **Client:** CSP headers on Vercel; no `innerHTML` with chain data; numbers from chain parsed as bigint.
- **Privacy:** no analytics, or privacy-friendly ones only; the session key is testnet-only and says so in the footer.
- **Licence:** BSD-3-Clause-Clear (matches Zama libs); credit SFX and font licences in the README.

---

## 15. Risks, kill conditions and fallbacks

| Risk | Signal (D1 spike) | Fallback |
|---|---|---|
| Reveal latency is too high | p50 buzzer→decrypt > 60s | Longer, diegetic reveal (a "drumroll" mini-game: everyone mashes A to "hold the floor"); shorten matches to 3 rounds |
| Scan latency is too high | p50 > 35s | Scanners become a "charge-up": pick up at 5s, result lands by ~40s. If still too slow, drop scanners (sabotage stays) |
| Relayer needs auth or rate-limits | 401/429 | Add the API key env; batch the floor + last scan in one `publicDecrypt` call |
| Sepolia congestion / gas spikes | Txs >60s | Pre-arm two rounds ahead; raise priority fee; the Continue-and-settle-later path |
| FHE op cost exceeds the per-tx limit (HCU) on sabotage | Tx reverts on Sepolia | Split the sabotage into 3 single-tile txs during the eyes-closed phase |
| `@fhevm/solidity` version mismatch with Sepolia host contracts | Deploy or coprocessor errors | Bump to the version used by the official template; re-run tests |
| **Total failure of FHE calls by D3** | — | **Pivot to Two-Thirds Party** (encrypted guesses, homomorphic sum): the same session/funding/verify stack, a simpler contract |

---

## 16. Video script (3:00, real person on camera; no AI voice)

| Time | Shot | Line (say it in your own words) |
|---|---|---|
| 0:00–0:15 | 4 friends on a couch, gamepads, screaming as someone drops | "This is Trapdoor. The floor has trapdoors, and **nobody on Earth** knows where they are. Not them, not me, not the blockchain explorer." |
| 0:15–0:40 | Success to camera, then gameplay | "45 seconds. Grab coins, shove your friends. At the buzzer everyone freezes, and the floor decides." |
| 0:40–1:10 | Scanner pickup → "SCANNING ROW 3" → row lights up | "Scanners reveal one row. Just eight tiles of an encrypted floor. That's Zama FHE doing a selective reveal with no trusted server." |
| 1:10–1:35 | Eyes-closed sabotage phase | "Lose a round and you get revenge. You secretly add three trapdoors. They're merged into the encrypted floor, so nobody can tell your traps from the random ones." |
| 1:35–2:05 | Buzzer → shaking → drop → "✓ Verified onchain" → Verify panel | "Positions are locked onchain first. Only then can the floor be decrypted, and anyone can settle the round with Zama's KMS proof. Fake the result and the contract reverts." |
| 2:05–2:30 | Title screen, no wallet popups, gamepad join | "No wallet popups. Open the link, press A, play. Judges: there's a solo mode with bots." |
| 2:30–3:00 | Back to the couch, rematch chant | "Real-time fun up front, provable fairness underneath. Trapdoor. Link below." |

Recording tips: phone on a tripod for the couch and OBS for the screen; good lighting and a lav mic; captions burned in.

---

## 17. Submission checklist and X post

**Form fields (prepare in a doc first):** project name, team, live URL, GitHub repo (public), contract address (Sepolia, verified), video URL, X post URL, short description (≤280 chars), long description (from the README), "How FHE is used" (§1 table), "How fairness is verifiable" (§7.8).

**Short description:**
> Trapdoor is a real-time couch party brawler on Zama FHEVM. The floor's trapdoors are encrypted onchain, so nobody can see them. Scan one row, sabotage your friends in secret, and every round is settled with a KMS proof on Sepolia. No wallet popups. Grab a gamepad.

**X post draft:**
> The floor has trapdoors. Nobody knows where. Not you, not me, not Etherscan. 🕳️🎮
>
> Trapdoor: a couch party brawler where the floor is encrypted onchain with @zama_fhe FHEVM.
> • scanners reveal one row, nothing more
> • losers secretly add traps
> • every round settles with a KMS proof on Sepolia
>
> Play (no wallet): <url>
> #ZamaDeveloperProgram

---

## 18. Evidence ledger

| Claim | Source / proof | Status |
|---|---|---|
| Rules, criteria, deadline, prizes, form | zama.org Season 5 post | Sourced |
| Random functions need power-of-2 bounds; generation must run in a tx | docs.zama.org …/operations/random.md | Sourced |
| Public decrypt = makePubliclyDecryptable → relayer publicDecrypt → checkSignatures | docs.zama.org …/smart-contract/oracle.md; `FHE.sol` 0.13.4 inspected | Sourced and tested |
| Floor not decryptable by host or public before lock | Contract test | **Verified (mock)** |
| Forged cleartexts and replay revert | Contract test | **Verified (mock)** |
| ~1.09M gas per round | Gas report on mock | Verified (mock). **Re-measure on Sepolia** |
| Sepolia decrypt latency | — | **Unknown: D1 spike** |
| No real-time / gamepad competitor | GitHub searches, Dec 6 | Lower bound. **Re-check D7** |
| Hidden-info games break on transparent chains; cheats that reveal hidden info ruin games | dev.to "Web3 gaming's dirty secret"; Among Us hacker coverage (Kotaku, GameRant) | Supporting context (B/C) |

---

## 19. Hackathon playbook hooks
- **Use the host's tooling:** Zama's Hardhat plugin, relayer SDK and Sepolia only. ✔
- **Talk to the team early:** post a WIP GIF in the Zama community forum and Discord on D5, and report any SDK friction found in the D1 spike as a GitHub issue. That's goodwill with the people judging.
- **Review the top entries before submitting:** re-scan on D7 and beat the best one on the demo.
- **Keep building after the event:** online mode, then a Discord Activity version (the natural home for a party game).
