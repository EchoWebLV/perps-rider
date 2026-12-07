import { describe, it, expect } from "vitest";
import { PublicKey } from "@solana/web3.js";
import idlJson from "./idl/raider.json";
import { idlForProgram } from "./idl-for-program";

const DEVNET = "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv";
const MAINNET = new PublicKey("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU");
const bytes = (pk: PublicKey | string) => Array.from(new PublicKey(pk).toBytes());

const delegateSession = (idl: any) => idl.instructions.find((i: any) => i.name === "delegate_session");
const account = (ix: any, name: string) => ix.accounts.find((a: any) => a.name === name);

describe("idlForProgram", () => {
  it("moves every copy of the program's own id to the deployed program", () => {
    const idl = idlForProgram(idlJson as any, MAINNET) as any;
    expect(idl.address).toBe(MAINNET.toBase58());
    const ix = delegateSession(idl);
    // the delegation buffers are PDAs of the program itself (seeds::program = crate::id()):
    // under the devnet id mainnet rejects them with ConstraintSeeds (2006), live-hit 2026-10-13
    for (const buf of ["buffer_player", "buffer_house", "buffer_round"]) {
      expect(account(ix, buf).pda.program.value).toEqual(bytes(MAINNET));
    }
    expect(account(ix, "owner_program").address).toBe(MAINNET.toBase58());
    const text = JSON.stringify(idl);
    expect(text).not.toContain(DEVNET);
    expect(text).not.toContain(`[${bytes(DEVNET).join(",")}]`);
  });

  it("leaves other programs' ids alone and doesn't touch the checked-in IDL", () => {
    const idl = idlForProgram(idlJson as any, MAINNET) as any;
    const ix = delegateSession(idl);
    expect(account(ix, "delegation_program").address).toBe("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
    expect((idlJson as any).address).toBe(DEVNET);
    expect(account(delegateSession(idlJson), "buffer_player").pda.program.value).toEqual(bytes(DEVNET));
  });

  it("is the identity on devnet", () => {
    expect(idlForProgram(idlJson as any, new PublicKey(DEVNET))).toEqual(idlJson);
  });
});
