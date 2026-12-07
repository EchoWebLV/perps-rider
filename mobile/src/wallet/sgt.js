// The Seeker Genesis Token (SGT): one soulbound-style Token Extensions NFT per Seeker phone.
// A mint is an SGT when its MetadataPointer's metadataAddress and its TokenGroupMember's group
// are both SGT_GROUP (docs.solanamobile.com/solana-mobile-stack/seeker-genesis-token).
// Checked here on the phone, so it can be faked by a patched app: it unlocks looks and labels
// only. Anything worth money needs the server's own check (Sign In With Solana, then this).

import { PublicKey } from "@solana/web3.js";

/** The SGT's metadata and group address (the same address on purpose, per the docs). */
export const SGT_GROUP = "GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te";
export const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

/** From a jsonParsed Token-2022 mint account: { mint, member } when it's an SGT, else null. */
export function sgtOf(mint, parsedMint) {
  const ext = parsedMint?.data?.parsed?.info?.extensions;
  if (!Array.isArray(ext)) return null;
  const state = (name) => ext.find((e) => e?.extension === name)?.state;
  const meta = state("metadataPointer")?.metadataAddress;
  const member = state("tokenGroupMember");
  if (meta !== SGT_GROUP || member?.group !== SGT_GROUP) return null;
  return { mint, member: Number.isFinite(Number(member.memberNumber)) ? Number(member.memberNumber) : null };
}

/** The mints `owner` holds now (balance above 0) among jsonParsed token accounts; a
 *  transferred-out SGT leaves an empty account behind, which doesn't count. */
export const heldMints = (accounts) =>
  accounts
    .map((a) => a?.account?.data?.parsed?.info)
    .filter((i) => i?.mint && i.tokenAmount?.amount !== "0")
    .map((i) => i.mint);

/** `owner`'s SGT ({ mint, member }) or null, read on `conn` (mainnet: SGTs live there). */
export async function findSgt(conn, owner) {
  const { value } = await conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { programId: TOKEN_2022 });
  const mints = heldMints(value);
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    const { value: infos } = await conn.getMultipleParsedAccounts(batch.map((m) => new PublicKey(m)));
    for (let j = 0; j < batch.length; j++) {
      const hit = sgtOf(batch[j], infos[j]);
      if (hit) return hit;
    }
  }
  return null;
}
