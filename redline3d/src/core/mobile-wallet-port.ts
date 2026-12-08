import { Buffer } from "buffer";
import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  LocalSolanaMobileWalletAdapterWallet,
} from "@solana-mobile/wallet-standard-mobile";
import { Connection } from "@solana/web3.js";
import type { SolanaWalletPort } from "./solana-wallet";
import { standardWalletSession } from "./standard-wallet";
import { CLUSTER as BUILD_CLUSTER } from "./cluster";

const CHAIN = BUILD_CLUSTER === "mainnet" ? "solana:mainnet" : "solana:devnet";

const RPC_URL =
  (import.meta.env.VITE_SOLANA_RPC_URL as string | undefined) ??
  (BUILD_CLUSTER === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");

/** Local association needs an Android browser in a secure context (the check
 *  @solana-mobile/wallet-adapter-mobile ran before connecting). */
function isSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof document !== "undefined" &&
    /android/i.test(navigator.userAgent)
  );
}

export function createMobileWalletPort(): SolanaWalletPort {
  // Built directly rather than through registerMwa, which skips Android WebViews (the
  // Capacitor shell is one). Same default authorization cache key as wallet-adapter-mobile,
  // so a player authorized before this change stays authorized.
  const wallet = new LocalSolanaMobileWalletAdapterWallet({
    appIdentity: {
      name: "Perps Rider",
      uri: globalThis.location?.origin ?? "http://localhost",
      icon: "/icon-192.png",
    },
    authorizationCache: createDefaultAuthorizationCache(),
    chains: [CHAIN],
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler(),
  });
  const session = standardWalletSession(wallet, { checkAccountFeatures: false });
  const connection = new Connection(RPC_URL, "confirmed");

  return {
    kind: "mobile-wallet-adapter",
    async connect() {
      if (!isSupported()) throw new Error("wallet_not_ready");
      // Android wallet intents must be started directly from a user gesture. Callers are responsible
      // for invoking this from a click or tap handler rather than during startup or background work.
      const address = await session.connect();
      return { address, label: session.name };
    },
    async disconnect() {
      await session.disconnect();
    },
    currentAddress() {
      return session.address();
    },
    async signMessage(message) {
      return session.signMessage(message);
    },
    async signTransaction(txBase64) {
      const signed = await session.signTransaction(Buffer.from(txBase64, "base64"));
      return Buffer.from(signed).toString("base64");
    },
    async signAndSendTransaction(txBase64) {
      return session.signAndSend(
        Buffer.from(txBase64, "base64"),
        CHAIN,
        { skipPreflight: false },
        (signed) => connection.sendRawTransaction(signed, { skipPreflight: false, preflightCommitment: "confirmed" }),
      );
    },
  };
}
