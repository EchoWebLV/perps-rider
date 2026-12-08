import { PublicKey, Transaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import type { SolanaWalletPort } from "../core/solana-wallet";

const STORE_KEY = "redline.chain.devkey.v1";

interface Store {
  get(k: string): string | null;
  set(k: string, v: string): void;
}

const browserStore: Store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

/**
 * A SolanaWalletPort backed by a local ed25519 keypair — devnet/dev only. Auto-signs (no
 * popup) so the on-chain loop is testable headlessly and in Claude Preview without a
 * browser extension. The keypair is persisted (base64 64-byte secret key) so the same address
 * survives reloads (and can be funded once by the operator). Keys and signatures come from
 * tweetnacl, which is synchronous (web3.js 3's Keypair is async to create).
 */
export function createDevKeypairPort(opts?: { secretKey?: Uint8Array; store?: Store }): SolanaWalletPort {
  const store = opts?.store ?? browserStore;
  // Devnet-only: VITE_DEV_SECRET (base64) lets `npm run dev` load a KNOWN pre-funded dev
  // wallet so the login → start-game flow works with no per-browser funding step. Ignored
  // in tests / non-Vite contexts (where import.meta.env is absent).
  // Written as the exact `import.meta.env.VITE_*` form Vite static-replaces at transform
  // (optional chaining or a cast around import.meta blocks that replacement). Absent in
  // tests → the try/catch falls through.
  let envSecret: string | undefined;
  try { envSecret = (import.meta.env.VITE_DEV_SECRET as string | undefined) || undefined; } catch { /* non-vite */ }
  let kp: nacl.SignKeyPair;
  if (opts?.secretKey) {
    kp = nacl.sign.keyPair.fromSecretKey(opts.secretKey);
  } else if (envSecret) {
    kp = nacl.sign.keyPair.fromSecretKey(Buffer.from(envSecret, "base64"));
  } else {
    const saved = store.get(STORE_KEY);
    if (saved) {
      kp = nacl.sign.keyPair.fromSecretKey(Buffer.from(saved, "base64"));
    } else {
      kp = nacl.sign.keyPair();
      store.set(STORE_KEY, Buffer.from(kp.secretKey).toString("base64"));
    }
  }
  const publicKey = new PublicKey(kp.publicKey);
  const address = publicKey.toBase58();
  return {
    kind: "web-standard",
    async connect() { return { address, label: "dev-keypair" }; },
    async reconnect() { return { address }; }, // keypair is local — restoring is always silent
    async disconnect() { /* no-op */ },
    currentAddress() { return address; },
    async signMessage(message: Uint8Array) { return nacl.sign.detached(message, kp.secretKey); },
    async signTransaction(txBase64: string) {
      const tx = Transaction.from(Buffer.from(txBase64, "base64"));
      tx.addSignature(publicKey, nacl.sign.detached(tx.serializeMessage(), kp.secretKey));
      const signed = await tx.serialize({ requireAllSignatures: false });
      return Buffer.from(signed).toString("base64");
    },
  };
}
