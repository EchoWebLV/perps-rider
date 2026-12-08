import { Buffer } from "buffer";
import type { Wallet } from "@wallet-standard/base";
import { StandardConnect } from "@wallet-standard/features";
import { SolanaSignTransaction } from "@solana/wallet-standard-features";
import { getChainForEndpoint } from "@solana/wallet-standard-util";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import { getWallets } from "@wallet-standard/app";
import type { SolanaWalletPort } from "./solana-wallet";
import { standardWalletSession, type StandardWalletSession } from "./standard-wallet";
import { CLUSTER } from "./cluster";

const RPC_URL =
  (import.meta.env.VITE_SOLANA_RPC_URL as string | undefined) ??
  (CLUSTER === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");

/** A wallet the game can use: connects and signs Solana transactions on mainnet or devnet
 *  (what @solana/wallet-adapter-base's isWalletAdapterCompatibleStandardWallet checked). */
function supportsSolanaChain(wallet: Wallet): boolean {
  return StandardConnect in wallet.features && SolanaSignTransaction in wallet.features
    && wallet.chains.some((chain) => chain === "solana:mainnet" || chain === "solana:devnet");
}

function pickWallet(): Wallet | null {
  const candidates = getWallets().get().filter(supportsSolanaChain);
  return (
    candidates.find((wallet) => /phantom|solflare|backpack/i.test(wallet.name)) ?? candidates[0] ?? null
  );
}

interface LegacySolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  name?: string;
  publicKey?: unknown;
  connect(): Promise<{ publicKey?: unknown } | void>;
  disconnect?(): Promise<void>;
  signMessage?(
    message: Uint8Array,
    display?: string,
  ): Promise<Uint8Array | { signature: Uint8Array | number[] }>;
  signTransaction?(tx: VersionedTransaction): Promise<VersionedTransaction>;
  signAndSendTransaction?(tx: VersionedTransaction): Promise<string | { signature: string }>;
}

function publicKeyToAddress(publicKey: unknown): string | null {
  if (!publicKey) return null;
  if (typeof publicKey === "string") return publicKey;
  const maybeKey = publicKey as { toBase58?: () => string; toString?: () => string };
  if (typeof maybeKey.toBase58 === "function") return maybeKey.toBase58();
  if (typeof maybeKey.toString === "function") return maybeKey.toString();
  return null;
}

function legacyLabel(provider: LegacySolanaProvider): string {
  if (provider.name) return provider.name;
  if (provider.isPhantom) return "Phantom";
  if (provider.isSolflare) return "Solflare";
  if (provider.isBackpack) return "Backpack";
  return "Solana Wallet";
}

function pickLegacyProvider(): LegacySolanaProvider | null {
  const g = globalThis as typeof globalThis & {
    phantom?: { solana?: LegacySolanaProvider };
    solana?: LegacySolanaProvider;
    solflare?: LegacySolanaProvider;
    backpack?: LegacySolanaProvider | { solana?: LegacySolanaProvider };
  };
  const raw = [
    g.phantom?.solana,
    g.solana,
    g.solflare,
    "solana" in (g.backpack ?? {})
      ? (g.backpack as { solana?: LegacySolanaProvider }).solana
      : (g.backpack as LegacySolanaProvider | undefined),
  ];
  const seen = new Set<LegacySolanaProvider>();
  const candidates = raw.filter((provider): provider is LegacySolanaProvider => {
    if (!provider || typeof provider.connect !== "function" || seen.has(provider)) return false;
    seen.add(provider);
    return true;
  });
  return (
    candidates.find((provider) => provider.isPhantom) ??
    candidates.find((provider) => provider.isSolflare) ??
    candidates.find((provider) => provider.isBackpack) ??
    candidates[0] ??
    null
  );
}

function signatureBytes(signature: Uint8Array | number[]): Uint8Array {
  return signature instanceof Uint8Array ? signature : new Uint8Array(signature);
}

export function createWalletStandardPort(): SolanaWalletPort {
  let adapter: StandardWalletSession | null = null;
  let legacyProvider: LegacySolanaProvider | null = null;
  let active: "standard" | "legacy" | null = null;
  const connection = new Connection(RPC_URL, "confirmed");

  const getStandardAdapter = (): StandardWalletSession | null => {
    if (adapter) return adapter;
    const wallet = pickWallet();
    if (!wallet) return null;
    adapter = standardWalletSession(wallet);
    return adapter;
  };
  const getLegacyProvider = (): LegacySolanaProvider | null => {
    legacyProvider ??= pickLegacyProvider();
    return legacyProvider;
  };
  const requireConnectedProvider = ():
    | { type: "standard"; adapter: StandardWalletSession }
    | { type: "legacy"; provider: LegacySolanaProvider } => {
    if (active === "standard" && adapter) return { type: "standard", adapter };
    if (active === "legacy" && legacyProvider) return { type: "legacy", provider: legacyProvider };
    const standardAdapter = getStandardAdapter();
    if (standardAdapter) {
      active = "standard";
      return { type: "standard", adapter: standardAdapter };
    }
    const provider = getLegacyProvider();
    if (provider) {
      active = "legacy";
      return { type: "legacy", provider };
    }
    throw new Error("no_solana_wallet_installed");
  };

  return {
    kind: "web-standard",
    async connect() {
      const current = requireConnectedProvider();
      if (current.type === "standard") {
        const address = await current.adapter.connect();
        return { address, label: current.adapter.name };
      }

      const connected = await current.provider.connect();
      const address = publicKeyToAddress(connected?.publicKey ?? current.provider.publicKey);
      if (!address) throw new Error("wallet_connect_failed");
      return {
        address,
        label: legacyLabel(current.provider),
      };
    },
    async disconnect() {
      await adapter?.disconnect();
      await legacyProvider?.disconnect?.();
      adapter = null;
      legacyProvider = null;
      active = null;
    },
    currentAddress() {
      if (active === "legacy") return publicKeyToAddress(legacyProvider?.publicKey) ?? null;
      return adapter?.address() ?? null;
    },
    async signMessage(message) {
      const current = requireConnectedProvider();
      if (current.type === "legacy") {
        if (!current.provider.signMessage) {
          throw new Error("wallet_sign_message_unsupported");
        }
        const signed = await current.provider.signMessage(message, "utf8");
        return signed instanceof Uint8Array ? signed : signatureBytes(signed.signature);
      }

      return current.adapter.signMessage(message);
    },
    async signTransaction(txBase64) {
      const current = requireConnectedProvider();
      if (current.type === "standard") {
        const signed = await current.adapter.signTransaction(Buffer.from(txBase64, "base64"));
        return Buffer.from(signed).toString("base64");
      }
      const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, "base64"));
      {
        if (!current.provider.signTransaction) {
          throw new Error("wallet_sign_transaction_unsupported");
        }
        const signedTx = await current.provider.signTransaction(tx);
        return Buffer.from(signedTx.serialize()).toString("base64");
      }
    },
    async signAndSendTransaction(txBase64) {
      const current = requireConnectedProvider();
      if (current.type === "standard") {
        return current.adapter.signAndSend(
          Buffer.from(txBase64, "base64"),
          getChainForEndpoint(RPC_URL),
          { preflightCommitment: "confirmed", skipPreflight: false },
          (signed) => connection.sendRawTransaction(signed, { skipPreflight: false, preflightCommitment: "confirmed" }),
        );
      }
      const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, "base64"));
      {
        if (current.provider.signAndSendTransaction) {
          const res = await current.provider.signAndSendTransaction(tx);
          return typeof res === "string" ? res : res.signature;
        }
        if (!current.provider.signTransaction) {
          throw new Error("wallet_sign_transaction_unsupported");
        }
        const signedTx = await current.provider.signTransaction(tx);
        return connection.sendRawTransaction(signedTx.serialize(), { skipPreflight: false });
      }
    },
  };
}
