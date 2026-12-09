import deployment from "./chain/deployment.json";

const env = import.meta.env;

export const RPC_URL: string = env.VITE_SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
export const EXPLORER: string = (env.VITE_EXPLORER || "https://sepolia.etherscan.io").replace(/\/$/, "");
export const REPO_URL: string = env.VITE_REPO_URL || "";
export const RELAYER_API_KEY: string | undefined = env.VITE_RELAYER_API_KEY || undefined;

export const CONTRACT_ADDRESS = (deployment.address || "") as `0x${string}` | "";
export const DEPLOY_BLOCK = BigInt(deployment.deployBlock || 0);
export const CHAIN_ENABLED = /^0x[0-9a-fA-F]{40}$/.test(CONTRACT_ADDRESS);

const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
/** `?wallet=1` → hidden fallback: sign with an injected EIP-1193 wallet instead of the session key. */
export const USE_INJECTED_WALLET = query.get("wallet") === "1";
/** `?practice=1` → skip the chain entirely (clearly labelled not onchain). */
export const FORCE_PRACTICE = query.get("practice") === "1";

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (addr: string) => `${EXPLORER}/address/${addr}`;

// ---- Game constants (PRD §3.6) -------------------------------------------
export const GRID = 8;
export const TILES = 64;
export const TILE_PX = 72;
export const ROUND_SECONDS = 45;
export const COUNTDOWN_SECONDS = 3;
export const MAX_SPEED = 4.2; // tiles/s
export const ACCEL = 28; // tiles/s^2
export const FRICTION = 9; // 1/s, exponential damping when no input
export const RADIUS = 0.32; // tiles
export const DASH_TIME = 0.18;
export const DASH_MULT = 2.4;
export const DASH_COOLDOWN = 1.1;
export const SHOVE_IMPULSE = 6; // tiles/s
export const MAX_COINS_ON_BOARD = 6;
export const COIN_RESPAWN = 1.5;
export const SCANNER_SPAWNS = [10, 25]; // seconds into the round
export const MAX_SCANS = 2;
export const MAX_COINS = 20;
export const SURVIVE_POINTS = 3;
export const SABOTAGE_TILES = 3;
export const SLOW_CHAIN_MS = 60_000;

export const PLAYER_COLORS = [
  { name: "Blue", fill: "#2f6bff", dark: "#1c3f99", mark: "▲" },
  { name: "Red", fill: "#ff4d4d", dark: "#a32626", mark: "●" },
  { name: "Yellow", fill: "#ffc21a", dark: "#a67a00", mark: "■" },
  { name: "Green", fill: "#21c46b", dark: "#137a41", mark: "◆" },
] as const;
