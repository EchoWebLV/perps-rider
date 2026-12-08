import { describe, expect, it, vi } from "vitest";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { getBase58Encoder } from "@solana/kit";
import { standardWalletSession } from "./standard-wallet";

const ADDRESS = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

function account(features: string[]): WalletAccount {
  return {
    address: ADDRESS,
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: features as WalletAccount["features"],
  };
}

/** A wallet whose sign features change after connect, like Mobile Wallet Adapter. */
function fakeWallet(opts: { accountFeatures: string[]; afterConnect: "sign" | "signAndSend" }) {
  let accounts: WalletAccount[] = [];
  const signTransaction = vi.fn(async ({ transaction }: { transaction: Uint8Array }) => [
    { signedTransaction: new Uint8Array([...transaction, 1]) },
  ]);
  const signAndSendTransaction = vi.fn(async () => [{ signature: new Uint8Array(getBase58Encoder().encode(SIG)) }]);
  const listeners: Array<(e: { accounts?: WalletAccount[] }) => void> = [];
  let optional: Record<string, unknown> = {
    "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: [0], signTransaction },
    "solana:signAndSendTransaction": { version: "1.0.0", supportedTransactionVersions: [0], signAndSendTransaction },
  };
  const wallet = {
    version: "1.0.0",
    name: "Fake",
    icon: "data:image/png;base64,",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    get features() {
      return {
        "standard:connect": {
          version: "1.0.0",
          connect: async () => {
            accounts = [account(opts.accountFeatures)];
            optional = opts.afterConnect === "sign"
              ? { "solana:signTransaction": optional["solana:signTransaction"] }
              : { "solana:signAndSendTransaction": optional["solana:signAndSendTransaction"] };
            listeners.forEach((l) => l({ accounts }));
            return { accounts };
          },
        },
        "standard:events": {
          version: "1.0.0",
          on: (_: string, l: (e: { accounts?: WalletAccount[] }) => void) => {
            listeners.push(l);
            return () => {};
          },
        },
        ...optional,
      };
    },
  } as unknown as Wallet;
  return { wallet, signTransaction, signAndSendTransaction };
}

describe("standardWalletSession", () => {
  it("uses the features the wallet exposes after connect, not the ones it had before", async () => {
    const { wallet, signTransaction, signAndSendTransaction } = fakeWallet({
      accountFeatures: ["solana:signTransactions"],
      afterConnect: "sign",
    });
    const session = standardWalletSession(wallet, { checkAccountFeatures: false });
    await expect(session.connect()).resolves.toBe(ADDRESS);

    const sendRaw = vi.fn(async () => "sent-by-rpc");
    await expect(session.signAndSend(new Uint8Array([9]), "solana:devnet", {}, sendRaw)).resolves.toBe("sent-by-rpc");
    expect(signAndSendTransaction).not.toHaveBeenCalled();
    expect(signTransaction).toHaveBeenCalledWith(expect.objectContaining({ chain: "solana:devnet" }));
    expect(sendRaw).toHaveBeenCalledWith(new Uint8Array([9, 1]));
  });

  it("returns the wallet's signature as base58 when it signs and sends", async () => {
    const { wallet } = fakeWallet({ accountFeatures: [], afterConnect: "signAndSend" });
    const session = standardWalletSession(wallet, { checkAccountFeatures: false });
    await session.connect();
    await expect(session.signAndSend(new Uint8Array([9]), "solana:devnet", {}, vi.fn())).resolves.toBe(SIG);
  });

  it("refuses to sign when the account does not list the feature and checks are on", async () => {
    const { wallet, signTransaction } = fakeWallet({ accountFeatures: ["solana:signTransactions"], afterConnect: "sign" });
    const session = standardWalletSession(wallet);
    await session.connect();
    await expect(session.signTransaction(new Uint8Array([9]))).rejects.toThrow("wallet_sign_transaction_unsupported");
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("signs when the account lists the feature", async () => {
    const { wallet } = fakeWallet({ accountFeatures: ["solana:signTransaction"], afterConnect: "sign" });
    const session = standardWalletSession(wallet);
    await session.connect();
    await expect(session.signTransaction(new Uint8Array([9]))).resolves.toEqual(new Uint8Array([9, 1]));
  });

  it("throws before connect", async () => {
    const { wallet } = fakeWallet({ accountFeatures: [], afterConnect: "sign" });
    await expect(standardWalletSession(wallet).signTransaction(new Uint8Array([1]))).rejects.toThrow("wallet_not_connected");
  });
});
