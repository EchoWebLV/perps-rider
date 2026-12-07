// One cluster for the whole app, the same one the game was built for (scripts/build-game.sh
// passes PW_CLUSTER to both): devnet unless the build says mainnet, as the game's cluster.ts.
// Seed Vault (the Seeker's wallet) only signs mainnet transactions.
export const CLUSTER = /^mainnet(-beta)?$/.test(process.env.EXPO_PUBLIC_SOLANA_CLUSTER ?? "") ? "mainnet" : "devnet";
const MAINNET = CLUSTER === "mainnet";

/** The wallet's network for Mobile Wallet Adapter. */
export const CHAIN = MAINNET ? "solana:mainnet" : "solana:devnet";
/** The app's Solana RPC (the game build's L1 RPC when one was given). */
export const RPC = process.env.EXPO_PUBLIC_SOLANA_RPC || (MAINNET ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
/** Circle's USDC per cluster (devnet: Circle's faucet mint), as the game's stake-currency.ts. */
export const USDC_MINT = MAINNET ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" : "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
/** Solana Mobile's SKR (solanamobile.com/llms.txt), mainnet only: a top-up can pay with it,
 *  swapped to USDC by Jupiter on the way to the game key. */
export const SKR_MINT = MAINNET ? "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3" : null;
export const SKR_DECIMALS = 6;
/** Jupiter's swap API; keyless calls are allowed at a low rate (developers.jup.ag rate limits). */
export const JUPITER = "https://api.jup.ag/swap/v2";
/** The game, served from the APK by GameView. */
export const GAME_URL = "https://appassets.androidplatform.net/";
/** What a race is staked in, as the game (stake-currency.ts): EXPO_PUBLIC_STAKE_CURRENCY when
 *  set, else USDC on mainnet and SOL on devnet. */
export const STAKE = /^(SOL|USDC)$/i.test(process.env.EXPO_PUBLIC_STAKE_CURRENCY ?? "")
  ? process.env.EXPO_PUBLIC_STAKE_CURRENCY.toUpperCase()
  : MAINNET ? "USDC" : "SOL";
/** Seed Vault raises any lower priority fee to 100k µLamports (Mooner's Seeker spike,
 *  2026-10-01), so ask for that from the start. */
export const PRIORITY = 100_000;
/** How the app shows itself in the wallet's approval screen. The wallet loads the icon from
 *  the uri, so both come only with a site of the app's own (EXPO_PUBLIC_IDENTITY_URI). */
const SITE = process.env.EXPO_PUBLIC_IDENTITY_URI || "";
export const IDENTITY = SITE ? { name: "PaperWheels", uri: SITE, icon: "favicon.png" } : { name: "PaperWheels" };
