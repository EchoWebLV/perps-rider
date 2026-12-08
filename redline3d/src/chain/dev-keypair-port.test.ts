import { describe, it, expect } from "vitest";
import nacl from "tweetnacl";
import { blockhash } from "@solana/kit";
import { Transaction, SystemProgram, PublicKey } from "@solana/web3.js";
import { createDevKeypairPort } from "./dev-keypair-port";

// in-memory storage so the test does not touch real localStorage
function memStore() {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) };
}

describe("dev-keypair port", () => {
  it("connects to the persisted keypair address and signs a transaction", async () => {
    const kp = nacl.sign.keyPair();
    const owner = new PublicKey(kp.publicKey);
    const port = createDevKeypairPort({ secretKey: kp.secretKey, store: memStore() });
    const { address } = await port.connect();
    expect(address).toBe(owner.toBase58());
    expect(port.currentAddress()).toBe(owner.toBase58());

    const tx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: owner, toPubkey: PublicKey.default, lamports: 1 }),
    );
    tx.feePayer = owner;
    tx.recentBlockhash = blockhash("11111111111111111111111111111111"); // dummy 32-byte base58
    const unsigned = await tx.serialize({ requireAllSignatures: false });
    const signedB64 = await port.signTransaction(Buffer.from(unsigned).toString("base64"));
    const signed = Transaction.from(Buffer.from(signedB64, "base64"));
    const sig = signed.signatures[0].signature;
    expect(sig).not.toBeNull();
    expect(nacl.sign.detached.verify(signed.serializeMessage(), sig!, kp.publicKey)).toBe(true);
  });

  it("generates and persists a keypair when none is provided", () => {
    const store = memStore();
    const a = createDevKeypairPort({ store });
    const b = createDevKeypairPort({ store });
    expect(a.currentAddress()).toBe(b.currentAddress()); // same persisted key
  });

  it("signs a message (64-byte ed25519 signature)", async () => {
    const port = createDevKeypairPort({ secretKey: nacl.sign.keyPair().secretKey, store: memStore() });
    const sig = await port.signMessage(new TextEncoder().encode("hello"));
    expect(sig.length).toBe(64);
  });
});
