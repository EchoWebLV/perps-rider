import type { Idl } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";

/** The checked-in IDL is generated from the devnet build, so the program's own id is baked in
 *  past the top-level `address`: the `owner_program` / `program` account addresses and the
 *  delegation buffer PDAs (`seeds::program = crate::id()`). Swapping only `address` left anchor
 *  resolving delegate_session's buffers under the devnet id, and mainnet rejected them with
 *  ConstraintSeeds (2006). Rewrites every copy (base58 and byte-array forms) to `programId`. */
export function idlForProgram<T extends Idl>(idl: T, programId: PublicKey): T {
  const from = new PublicKey(idl.address);
  if (from.equals(programId)) return idl;
  const bytes = (pk: PublicKey) => `[${Array.from(pk.toBytes()).join(",")}]`;
  const text = JSON.stringify(idl)
    .split(`"${from.toBase58()}"`).join(`"${programId.toBase58()}"`)
    .split(bytes(from)).join(bytes(programId));
  return JSON.parse(text) as T;
}
