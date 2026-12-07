// The phone wallet over Mobile Wallet Adapter (Seed Vault on a Seeker, or Phantom, Solflare…):
// connect, and sign the top-up. Its authorization is kept in expo-secure-store, so a
// reconnect skips the approval screen. Seed Vault signs without sending, so the app sends.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as SecureStore from "expo-secure-store";
import { PublicKey } from "@solana/web3.js";
import { MobileWalletProvider, useMobileWallet } from "@wallet-ui/react-native-web3js";
import { CHAIN, IDENTITY, RPC } from "../config";
import { set } from "../store";

const NAME = `paperwheels.mwa.${CHAIN.replace(/[^A-Za-z0-9._-]/g, "_")}`;

// The library's cache: each account's publicKey comes back a PublicKey. A keystore error
// counts as nothing saved on read and is swallowed on write (the library keeps its in-memory
// authorization, so this run still works).
const cache = {
  async get() {
    try {
      const s = await SecureStore.getItemAsync(NAME);
      return s ? JSON.parse(s, (k, v) => (k === "publicKey" ? new PublicKey(v) : v)) : undefined;
    } catch {
      return undefined;
    }
  },
  set: (auth) => SecureStore.setItemAsync(NAME, JSON.stringify(auth)).catch(() => {}),
  clear: () => SecureStore.deleteItemAsync(NAME).catch(() => {}),
};

export function PhoneWalletProvider({ children }) {
  return (
    <MobileWalletProvider cache={cache} chain={CHAIN} endpoint={RPC} commitmentOrConfig="confirmed" identity={IDENTITY}>
      <Follow />
      {children}
    </MobileWalletProvider>
  );
}

/** Keeps store.phone = the adapter's account. */
function Follow() {
  const address = useMobileWallet().account?.publicKey?.toBase58() ?? null;
  useEffect(() => set({ phone: address }), [address]);
  return null;
}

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
  const key = w.account?.publicKey?.toBase58() ?? null;
  return useMemo(
    () => ({
      publicKey: latest.current.account?.publicKey ?? null,
      connection: latest.current.connection,
      connect: () => latest.current.connect(),
      disconnect: () => latest.current.disconnect(),
      /** Several transactions in one approval; they come back signed, in order, unsent. */
      signAll: (txs) => latest.current.signTransactions(txs),
      async signAndSend(tx, { blockhash, lastValidBlockHeight }) {
        const signed = await latest.current.signTransactions(tx);
        const conn = latest.current.connection;
        const sig = await conn.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
        const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
        if (res.value.err) throw new Error(`The transfer failed on chain: ${JSON.stringify(res.value.err)}`);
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
