// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title Trapdoor — a real-time couch brawler whose floor nobody can see.
/// @notice Each round the contract generates an encrypted 8x8 floor (one bit per tile = trapdoor).
///         Nobody (players, host, developer, block explorer) can decrypt it before the buzzer.
///         - The previous round's loser may secretly add up to 3 trapdoors (encrypted input, merged homomorphically).
///         - Scanners reveal exactly one row (8 bits) and nothing else.
///         - At the buzzer the host locks player positions onchain, THEN the floor becomes publicly decryptable.
///         - Anyone can settle with the KMS decryption proof; the contract verifies it and computes who fell.
///         - Every round also hides an encrypted coin chest (1..16 Trapdoor Coin). If player 1 survives, the chest is
///           minted to the host as an ERC-7984 confidential balance: only the host can decrypt it (user decryption).
/// @dev    The floor ciphertext is only ever ACL-allowed to this contract. No user/host decryption is possible.
///         Chest amounts are only ever ACL-allowed to this contract; the holder can decrypt only their total balance.
contract Trapdoor is ZamaEthereumConfig, ERC7984 {
    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------
    uint8 public constant GRID = 8;
    uint8 public constant TILES = 64;
    uint8 public constant MAX_PLAYERS = 4;
    uint8 public constant MAX_SCANS = 2;
    uint8 public constant MAX_ROUNDS = 15;
    uint8 public constant MAX_COINS = 20;
    uint32 public constant SURVIVE_POINTS = 3;
    uint64 public constant CHEST_RANGE = 16; // chest = 1 + rand(0..15) TDC; must be a power of two for FHE.randEuint64

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------
    enum RoundState {
        None,
        Armed, // floor generated, play may happen, scans allowed
        Locked, // positions committed, floor publicly decryptable
        Settled // proof verified, result final
    }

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
        uint8 index; // 0-based round number within the match
        RoundState state;
        bool sabotaged;
        uint8 scansUsed;
        uint8 scannedRowsMask; // bit r set => row r scanned
        uint8 fellMask; // bit p set => player p fell
        uint64 revealedFloor; // set at settlement
        euint64 floor; // encrypted floor bitmap
        uint8[4] positions; // tile index per player at buzzer
        uint8[4] coins; // host-reported coins per player (labelled offchain-sourced)
        euint64 chest; // encrypted coin chest, minted to the host if player 1 survives; never decrypted on its own
    }

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------
    uint256 public matchCount;
    uint256 public roundCount;
    mapping(uint256 => Match) private _matches;
    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => mapping(uint8 => euint64)) private _scans; // roundId => row => encrypted row bits

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------
    event MatchCreated(uint256 indexed matchId, address indexed host, uint8 players, uint8 roundsTotal);
    event RoundArmed(uint256 indexed matchId, uint256 indexed roundId, uint8 index, bytes32 floorHandle);
    event RoundSabotaged(uint256 indexed roundId, bytes32 floorHandle);
    event ScanRequested(uint256 indexed roundId, uint8 row, bytes32 rowHandle);
    event RoundLocked(uint256 indexed roundId, uint8[] positions, uint8[] coins, bytes32 floorHandle);
    event RoundSettled(uint256 indexed matchId, uint256 indexed roundId, uint64 floor, uint8 fellMask, uint32[4] scores);
    event ChestClaimed(uint256 indexed matchId, uint256 indexed roundId, address indexed host);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------
    error NotHost();
    error BadConfig();
    error BadState();
    error BadInput();
    error ScanLimit();
    error RowAlreadyScanned();
    error MatchOver();

    // ---------------------------------------------------------------------
    // Modifiers
    // ---------------------------------------------------------------------
    modifier onlyHostOfRound(uint256 roundId) {
        if (_matches[_rounds[roundId].matchId].host != msg.sender) revert NotHost();
        _;
    }

    constructor() ERC7984("Trapdoor Coin", "TDC", "") {}

    // ---------------------------------------------------------------------
    // Match lifecycle
    // ---------------------------------------------------------------------
    function createMatch(uint8 players, uint8 roundsTotal) external returns (uint256 matchId) {
        if (players < 2 || players > MAX_PLAYERS || roundsTotal == 0 || roundsTotal > MAX_ROUNDS) revert BadConfig();
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.host = msg.sender;
        m.players = players;
        m.roundsTotal = roundsTotal;
        emit MatchCreated(matchId, msg.sender, players, roundsTotal);
    }

    /// @notice Generates the next encrypted floor. Safe to call ahead of time (pre-generation hides latency):
    ///         nobody can decrypt it, so knowing it exists leaks nothing.
    /// @dev    floor = rand & rand  => each tile is a trapdoor with probability 1/4.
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
        euint64 chest_ = FHE.add(FHE.randEuint64(CHEST_RANGE), uint64(1));
        FHE.allowThis(chest_);
        r.chest = chest_;
        m.roundsArmed += 1;

        emit RoundArmed(matchId, roundId, r.index, FHE.toBytes32(floor_));
    }

    /// @notice Previous round's loser secretly adds up to three trapdoors (duplicates allowed, so "up to").
    /// @dev    Tiles arrive as encrypted euint8 indices; 1 << idx is computed under FHE and OR-ed into the floor.
    ///         Shift amounts are reduced modulo 64 by FHEVM, so any value maps onto the 8x8 board.
    ///         Must happen before any scan, so scans never go stale.
    function sabotage(
        uint256 roundId,
        externalEuint8 tileA,
        externalEuint8 tileB,
        externalEuint8 tileC,
        bytes calldata inputProof
    ) external onlyHostOfRound(roundId) {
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

    /// @notice Reveals exactly one row (8 tiles) of the encrypted floor. Nothing else becomes decryptable.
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

    /// @notice Buzzer. Positions are committed FIRST; only then does the floor become publicly decryptable.
    /// @param positions tile index (0..63) per player, length == match.players
    /// @param coins     coins collected per player during the round (offchain-sourced, capped)
    function lockRound(
        uint256 roundId,
        uint8[] calldata positions,
        uint8[] calldata coins
    ) external onlyHostOfRound(roundId) {
        Round storage r = _rounds[roundId];
        Match storage m = _matches[r.matchId];
        if (r.state != RoundState.Armed) revert BadState();
        if (r.index != m.roundsSettled) revert BadState(); // rounds lock strictly in order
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

    /// @notice Permissionless settlement: anyone holding the KMS decryption proof can finalize.
    /// @param abiEncodedCleartexts `abiEncodedClearValues` from relayer-sdk publicDecrypt([floorHandle])
    /// @param decryptionProof      `decryptionProof` from the same call
    function settleRound(
        uint256 roundId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Round storage r = _rounds[roundId];
        if (r.state != RoundState.Locked) revert BadState(); // also replay protection

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.floor);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        uint64 floor_ = uint64(abi.decode(abiEncodedCleartexts, (uint256)));
        Match storage m = _matches[r.matchId];

        uint8 fell;
        for (uint8 p = 0; p < m.players; p++) {
            bool trapped = (floor_ >> r.positions[p]) & 1 == 1;
            if (trapped) {
                fell |= uint8(1) << p;
            } else {
                m.scores[p] += SURVIVE_POINTS + r.coins[p];
            }
        }

        r.revealedFloor = floor_;
        r.fellMask = fell;
        r.state = RoundState.Settled;
        m.roundsSettled += 1;

        emit RoundSettled(r.matchId, roundId, floor_, fell, m.scores);

        // Player 1 is the host's own player. Surviving earns this round's hidden chest as confidential TDC:
        // the amount stays encrypted, and only the host can decrypt their running balance.
        if (fell & 1 == 0) {
            _mint(m.host, r.chest);
            emit ChestClaimed(r.matchId, roundId, m.host);
        }
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------
    function getMatch(uint256 matchId) external view returns (Match memory) {
        return _matches[matchId];
    }

    function getRound(
        uint256 roundId
    )
        external
        view
        returns (
            uint256 matchId,
            uint8 index,
            RoundState state,
            bool sabotaged,
            uint8 scansUsed,
            uint8 scannedRowsMask,
            uint8 fellMask,
            uint64 revealedFloor,
            uint8[4] memory positions,
            uint8[4] memory coins
        )
    {
        Round storage r = _rounds[roundId];
        return (
            r.matchId,
            r.index,
            r.state,
            r.sabotaged,
            r.scansUsed,
            r.scannedRowsMask,
            r.fellMask,
            r.revealedFloor,
            r.positions,
            r.coins
        );
    }

    function floorHandle(uint256 roundId) external view returns (bytes32) {
        return FHE.toBytes32(_rounds[roundId].floor);
    }

    function chestHandle(uint256 roundId) external view returns (bytes32) {
        return FHE.toBytes32(_rounds[roundId].chest);
    }

    function scanHandle(uint256 roundId, uint8 row) external view returns (bytes32) {
        return FHE.toBytes32(_scans[roundId][row]);
    }
}
