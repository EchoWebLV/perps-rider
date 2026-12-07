/** Which Solana cluster this build plays on. Devnet unless the build explicitly says mainnet
 *  (VITE_SOLANA_CLUSTER=mainnet / mainnet-beta): a missing env must never point real money
 *  at an unknown program. Privy, the mobile wallet, the chain config and the stake currency
 *  all read THIS, so they can't disagree about the network. */
export type Cluster = "mainnet" | "devnet";

export function clusterFrom(raw: string | undefined): Cluster {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "mainnet" || v === "mainnet-beta" ? "mainnet" : "devnet";
}

export const CLUSTER: Cluster = clusterFrom(import.meta.env?.VITE_SOLANA_CLUSTER as string | undefined);
