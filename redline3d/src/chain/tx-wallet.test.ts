import { describe, it, expect } from "vitest";
import nacl from "tweetnacl";
import { blockhash } from "@solana/kit";
import { Transaction, SystemProgram, PublicKey } from "@solana/web3.js";
import { createDevKeypairPort } from "./dev-keypair-port";
import { portToTxWallet } from "./tx-wallet";

function memStore() { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }; }

describe("portToTxWallet", () => {
  it("exposes the port address as publicKey and signs via the port", async () => {
    const kp = nacl.sign.keyPair();
    const port = createDevKeypairPort({ secretKey: kp.secretKey, store: memStore() });
    await port.connect();
    const wallet = portToTxWallet(port);
    const owner = new PublicKey(kp.publicKey);
    expect(wallet.publicKey.toBase58()).toBe(owner.toBase58());

    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: PublicKey.default, lamports: 1 }));
    tx.feePayer = owner;
    tx.recentBlockhash = blockhash("11111111111111111111111111111111");
    const signed = await wallet.signTransaction(tx);
    const sig = signed.signatures[0].signature;
    expect(sig).not.toBeNull();
    expect(nacl.sign.detached.verify(signed.serializeMessage(), sig!, kp.publicKey)).toBe(true);
    // the signed copy serializes with every signature checked
    await expect(signed.serialize()).resolves.toBeInstanceOf(Uint8Array);
  });

  it("refuses a port that is not connected", () => {
    const port = { currentAddress: () => null } as unknown as Parameters<typeof portToTxWallet>[0];
    expect(() => portToTxWallet(port)).toThrow("wallet_port_not_connected");
  });
});
