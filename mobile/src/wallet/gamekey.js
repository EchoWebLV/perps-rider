// The game key: a keypair kept on this phone (Android Keystore, through expo-secure-store)
// that is the player on chain, so a race's moves sign without opening the phone wallet
// (BRIDGE.md). `store` is the expo-secure-store module, passed in so Node tests can run this.

import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { Buffer } from "buffer";

/** One key per cluster, so a devnet build never touches a mainnet key. */
export const keyName = (cluster) => `paperwheels.gamekey.${cluster}`;

/** A Keypair from a 64-byte secret key (seed, then public key); throws when the two halves
 *  don't belong together. */
const fromSecret = (bytes) => Keypair.fromSecretKey(Uint8Array.from(bytes));

/** { load(), create(), get(), forget() } for `cluster`'s game key. load() reads the saved key
 *  (null when there is none); create() makes and saves one if there is none; get() is the
 *  loaded key or null. A saved value that isn't a 64-byte secret key reads as none. */
export function gameKeys(store, cluster) {
  const name = keyName(cluster);
  let kp = null;
  return {
    async load() {
      const s = await store.getItemAsync(name);
      kp = null;
      if (!s) return null;
      const bytes = Buffer.from(s, "base64");
      if (bytes.length !== 64) return null;
      try {
        kp = await fromSecret(bytes);
      } catch {
        kp = null;
      }
      return kp;
    },
    async create() {
      if (kp) return kp;
      const loaded = await this.load();
      if (loaded) return loaded;
      // 32 random bytes and their public key, read back the way load() reads a saved key
      const seed = crypto.getRandomValues(new Uint8Array(32));
      const fresh = await fromSecret([...seed, ...ed25519.getPublicKey(seed)]);
      await store.setItemAsync(name, Buffer.from(fresh.secretKey).toString("base64"));
      kp = fresh;
      return kp;
    },
    get: () => kp,
    async forget() {
      await store.deleteItemAsync(name);
      kp = null;
    },
  };
}

/** The game key as the game's wallet: signMessage and signTransaction take and give base64
 *  (BRIDGE.md, Requests). A transaction that doesn't ask for this key's signature throws. */
export function keySigner(kp) {
  return {
    address: kp.publicKey.toBase58(),
    signMessage(b64) {
      const msg = Uint8Array.from(Buffer.from(b64, "base64"));
      return Buffer.from(ed25519.sign(msg, kp.secretKey.subarray(0, 32))).toString("base64");
    },
    async signTransaction(b64) {
      // VersionedTransaction reads legacy transactions too, and writes them back the same way
      const tx = VersionedTransaction.deserialize(Uint8Array.from(Buffer.from(b64, "base64")));
      const n = tx.message.header.numRequiredSignatures;
      const signers = tx.message.staticAccountKeys.slice(0, n);
      if (!signers.some((k) => k.equals(kp.publicKey))) throw new Error("this transaction doesn't need the game key");
      await tx.sign([kp]);
      return Buffer.from(tx.serialize()).toString("base64");
    },
  };
}
