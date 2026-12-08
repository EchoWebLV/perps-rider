import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createNoopSigner, type Instruction } from "@solana/kit";
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenInstruction,
  getSyncNativeInstruction,
} from "@solana-program/token";
import { associatedTokenAddress } from "./pda";

/** Native SOL's SPL mint. Wrapping = transfer lamports into a wSOL token account + syncNative. */
export const WSOL_MINT = new PublicKey("So11111111111111111111111111111111111111112");

/** The owner's associated wSOL token account. */
export function wsolAta(owner: PublicKey): PublicKey {
  return associatedTokenAddress(WSOL_MINT, owner);
}

/**
 * Instructions to wrap `lamports` of native SOL into the owner's wSOL ATA.
 * Pass `ataExists` from a prior getAccountInfo to skip redundant ATA creation.
 */
export function buildWrapIxs(args: { owner: PublicKey; lamports: bigint; ataExists: boolean }): Array<Instruction | TransactionInstruction> {
  const ata = wsolAta(args.owner);
  const ixs: Array<Instruction | TransactionInstruction> = [];
  if (!args.ataExists) {
    // the ATA program's Create (discriminator 0; spl-token 0.4 sent empty data, which the
    // program also reads as Create)
    ixs.push(getCreateAssociatedTokenInstruction({
      payer: createNoopSigner(args.owner.toBase58()), ata: ata.toBase58(), owner: args.owner.toBase58(), mint: WSOL_MINT.toBase58(),
    }));
  }
  ixs.push(SystemProgram.transfer({ fromPubkey: args.owner, toPubkey: ata, lamports: args.lamports }));
  ixs.push(getSyncNativeInstruction({ account: ata.toBase58() }));
  return ixs;
}

/** Instruction to unwrap: close the wSOL ATA, returning all lamports (incl. rent) to the owner. */
export function buildUnwrapIxs(args: { owner: PublicKey }): Instruction[] {
  const ata = wsolAta(args.owner);
  return [getCloseAccountInstruction({ account: ata.toBase58(), destination: args.owner.toBase58(), owner: createNoopSigner(args.owner.toBase58()) })];
}
