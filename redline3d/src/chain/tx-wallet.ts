import { PublicKey, Transaction } from "@solana/web3.js";
import type { SolanaWalletPort } from "../core/solana-wallet";

/** What the chain client needs from a wallet: its address, and a signature on a legacy
 *  transaction whose fee payer and blockhash are already set. */
export interface TxWallet {
  publicKey: PublicKey;
  signTransaction(tx: Transaction): Promise<Transaction>;
}

/**
 * Adapt any SolanaWalletPort into a TxWallet. The port signs base64 wire bytes: serialize the
 * unsigned legacy Transaction → port.signTransaction → Transaction.from.
 */
export function portToTxWallet(port: SolanaWalletPort): TxWallet {
  const addr = port.currentAddress();
  if (!addr) throw new Error("wallet_port_not_connected");
  const publicKey = new PublicKey(addr);

  return {
    publicKey,
    async signTransaction(tx) {
      const unsigned = await tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const signedB64 = await port.signTransaction(Buffer.from(unsigned).toString("base64"));
      return Transaction.from(Buffer.from(signedB64, "base64"));
    },
  };
}
