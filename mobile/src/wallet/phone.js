// The phone wallet over Mobile Wallet Adapter (Seed Vault on a Seeker, or Phantom, Solflare…):
// connect, and sign the top-up. Its authorization is kept in expo-secure-store, so a
// reconnect skips the approval screen. Seed Vault signs without sending, so the app sends.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as SecureStore from "expo-secure-store";
import { address, getTransactionDecoder, getTransactionEncoder } from "@solana/kit";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { MobileWalletProvider, useMobileWallet } from "@wallet-ui/react-native-kit";
import { CHAIN, IDENTITY, RPC } from "../config";
import { set } from "../store";
import { errText } from "./flows";
import { conn } from "./keys";

const NAME = `paperwheels.mwa.${CHAIN.replace(/[^A-Za-z0-9._-]/g, "_")}`;

// The library's cache: each account's address comes back a checked Kit address. Saves from the
// web3.js build of the library also hold a "publicKey" (the same base58), dropped here. A keystore
// error or a bad save counts as nothing saved on read and is swallowed on write (the library
// keeps its in-memory authorization, so this run still works).
const cache = {
  async get() {
    try {
      const s = await SecureStore.getItemAsync(NAME);
      return s ? JSON.parse(s, (k, v) => (k === "publicKey" ? undefined : k === "address" && typeof v === "string" ? address(v) : v)) : undefined;
    } catch {
      return undefined;
    }
  },
  set: (auth) => SecureStore.setItemAsync(NAME, JSON.stringify(auth)).catch(() => {}),
  clear: () => SecureStore.deleteItemAsync(NAME).catch(() => {}),
};

// The library's client is our one Connection (it has the Kit rpc and rpcSubscriptions the library reads).
const CLUSTER = /** @type {const} */ ({ id: CHAIN, url: RPC });
const client = () => conn;

export function PhoneWalletProvider({ children }) {
  return (
    <MobileWalletProvider cache={cache} cluster={CLUSTER} createClient={client} identity={IDENTITY}>
      <Follow />
      {children}
    </MobileWalletProvider>
  );
}

/** Keeps store.phone = the adapter's account. */
function Follow() {
  const address = useMobileWallet().account?.address ?? null;
  useEffect(() => set({ phone: address }), [address]);
  return null;
}

// The wallet speaks Kit transactions; the app builds web3.js ones. Both are the same wire bytes.
const toKit = (tx) => getTransactionDecoder().decode(tx.serialize());
const fromKit = (tx) => VersionedTransaction.deserialize(Uint8Array.from(getTransactionEncoder().encode(tx)));

/** { publicKey, connection, connect(), disconnect(), signAll(txs), signAndSend(tx) }. signAndSend signs in
 *  the wallet, sends through our RPC and waits for "confirmed"; it returns the signature.
 *  The same object while the account is the same; it always calls the adapter's newest
 *  functions (they change with each new auth token). */
export function usePhoneWallet() {
  const w = useMobileWallet();
  const latest = useRef(w);
  useLayoutEffect(() => {
    latest.current = w;
  });
  const key = w.account?.address ?? null;
  return useMemo(
    () => ({
      publicKey: key ? new PublicKey(key) : null,
      connection: conn,
      connect: () => latest.current.connect(),
      disconnect: () => latest.current.disconnect(),
      /** Several transactions in one approval; they come back signed, in order, unsent. */
      async signAll(txs) {
        const signed = await latest.current.signTransactions(txs.map(toKit));
        return signed.map(fromKit);
      },
      async signAndSend(tx, { blockhash, lastValidBlockHeight }) {
        const signed = await latest.current.signTransactions(toKit(tx));
        const sig = await conn.sendRawTransaction(Uint8Array.from(getTransactionEncoder().encode(signed)), { maxRetries: 3n });
        const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
        if (res.value.err) throw new Error(`The transfer failed on chain: ${errText(res.value.err)}`);
        return sig;
      },
    }),
    [key], // only the account: everything else goes through `latest`
  );
}

/** MWA's "the person said no" (AUTHORIZATION_FAILED, -1) and a closed wallet both read as a
 *  cancel, not an error worth showing. */
export function isCancel(e) {
  const s = `${e?.code ?? ""} ${e?.message ?? ""}`;
  return /-1\b|CancellationException|declined|cancel|rejected/i.test(s);
}
