// Drive a Wallet Standard wallet directly: connect, sign bytes, sign-and-send. This replaces
// @solana/wallet-standard-wallet-adapter-base and @solana-mobile/wallet-adapter-mobile, which
// pin @solana/web3.js 1.x. The features take and return raw transaction bytes, so no web3.js
// objects are involved. Behaviour follows the adapters it replaces:
//  - connect: reuse the wallet's accounts if it already exposes some, else standard:connect;
//    the session account is accounts[0], and follows standard:events "change"
//  - signTransaction: solana:signTransaction with { account, transaction } (no chain)
//  - signAndSend: solana:signAndSendTransaction when the wallet has it, else
//    solana:signTransaction with the chain, then the caller's raw send
//  - features are read from the wallet on every call: Mobile Wallet Adapter swaps its sign
//    features after connect, once it knows the wallet app's capabilities
//  - checkAccountFeatures (default on) also requires the account to list the feature, as
//    wallet-standard-wallet-adapter-base did. wallet-adapter-mobile did not: MWA accounts can
//    list protocol names ("solana:signTransactions") instead of Wallet Standard ones.
import type { IdentifierString, Wallet, WalletAccount } from "@wallet-standard/base";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from "@wallet-standard/features";
import {
  SolanaSignAndSendTransaction,
  SolanaSignMessage,
  SolanaSignTransaction,
  type SolanaSignAndSendTransactionFeature,
  type SolanaSignMessageFeature,
  type SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import { getBase58Decoder } from "@solana/kit";

type Features = Partial<
  StandardConnectFeature & StandardDisconnectFeature & StandardEventsFeature &
  SolanaSignMessageFeature & SolanaSignTransactionFeature & SolanaSignAndSendTransactionFeature
>;

export interface SendOptions {
  preflightCommitment?: "processed" | "confirmed" | "finalized";
  skipPreflight?: boolean;
}

export interface StandardWalletSession {
  readonly name: string;
  connect(input?: { silent?: boolean }): Promise<string>;
  disconnect(): Promise<void>;
  address(): string | null;
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
  /** Sign and broadcast. `sendRaw` sends the signed bytes when the wallet can only sign.
   *  Resolves with the base58 signature. */
  signAndSend(transaction: Uint8Array, chain: IdentifierString, options: SendOptions, sendRaw: (signed: Uint8Array) => Promise<string>): Promise<string>;
}

const base58 = getBase58Decoder();

export function standardWalletSession(
  wallet: Wallet,
  { checkAccountFeatures = true }: { checkAccountFeatures?: boolean } = {},
): StandardWalletSession {
  const features = () => wallet.features as Features;
  let account: WalletAccount | null = null;
  let off: (() => void) | null = null;

  const requireAccount = (): WalletAccount => {
    if (!account) throw new Error("wallet_not_connected");
    return account;
  };
  const requireFeature = <K extends keyof Features>(name: K): NonNullable<Features[K]> => {
    const feature = features()[name];
    if (!feature) throw new Error(`wallet_feature_unsupported:${String(name)}`);
    return feature as NonNullable<Features[K]>;
  };
  const accountHas = (a: WalletAccount, feature: string) =>
    !checkAccountFeatures || a.features.includes(feature as IdentifierString);

  return {
    name: wallet.name,
    async connect(input) {
      if (!wallet.accounts.length) await requireFeature(StandardConnect).connect(input);
      const first = wallet.accounts[0];
      if (!first) throw new Error("wallet_connect_failed");
      account = first;
      off ??= features()[StandardEvents]?.on("change", ({ accounts }) => {
        if (accounts) account = accounts[0] ?? null;
      }) ?? null;
      return first.address;
    },
    async disconnect() {
      off?.();
      off = null;
      account = null;
      await features()[StandardDisconnect]?.disconnect();
    },
    address: () => account?.address ?? null,
    async signMessage(message) {
      const a = requireAccount();
      if (!accountHas(a, SolanaSignMessage)) throw new Error("wallet_sign_message_unsupported");
      const [out] = await requireFeature(SolanaSignMessage).signMessage({ account: a, message });
      return out.signature;
    },
    async signTransaction(transaction) {
      const a = requireAccount();
      if (!accountHas(a, SolanaSignTransaction)) throw new Error("wallet_sign_transaction_unsupported");
      const [out] = await requireFeature(SolanaSignTransaction).signTransaction({ account: a, transaction });
      return out.signedTransaction;
    },
    async signAndSend(transaction, chain, options, sendRaw) {
      const a = requireAccount();
      const signAndSendFeature = features()[SolanaSignAndSendTransaction];
      if (signAndSendFeature && accountHas(a, SolanaSignAndSendTransaction)) {
        const [out] = await signAndSendFeature.signAndSendTransaction({
          account: a, chain, transaction, options: { preflightCommitment: options.preflightCommitment, skipPreflight: options.skipPreflight },
        });
        return base58.decode(out.signature);
      }
      if (!accountHas(a, SolanaSignTransaction)) throw new Error("wallet_sign_transaction_unsupported");
      const [out] = await requireFeature(SolanaSignTransaction).signTransaction({
        account: a, chain, transaction, options: { preflightCommitment: options.preflightCommitment },
      });
      return sendRaw(out.signedTransaction);
    },
  };
}
