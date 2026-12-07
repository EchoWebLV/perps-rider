import bs58 from "bs58";

// The raider program's Round account (onchain/raider state.rs Round::SIZE) as the ER holds
// it. Fixed layout: change it together with the program.
export const ROUND_DISCRIMINATOR = Uint8Array.from([87, 127, 165, 51, 73, 78, 116, 174]);
export const ROUND_ACCOUNT_SIZE = 190;

export const STATUS_OPEN = 1;
/** stake debited, waiting for the entry fill */
export const STATUS_PENDING_OPEN = 3;
/** an open position with a close / flip / lever waiting for its fill */
export const STATUS_PENDING_ACTION = 4;

export interface RoundAccount {
  roundPda: string;
  owner: string;
  feed: string;
  dir: number;
  lev: number;
  deadlineTs: number;
  status: number;
  /** the round id (the open's request slot) while live; the exit price once settled */
  exitRaw: bigint;
  /** the pending request's slot while status 3 / 4 */
  exitTs: number;
}

export function isLiveStatus(status: number): boolean {
  return status === STATUS_OPEN || status === STATUS_PENDING_OPEN || status === STATUS_PENDING_ACTION;
}

export function decodeRoundAccount(roundPda: string, bytes: Uint8Array): RoundAccount | null {
  if (bytes.length !== ROUND_ACCOUNT_SIZE || !ROUND_DISCRIMINATOR.every((b, i) => bytes[i] === b)) return null;
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    roundPda,
    owner: bs58.encode(data.subarray(8, 40)),
    feed: bs58.encode(data.subarray(40, 72)),
    dir: data.readInt8(72),
    lev: data.readUInt32LE(73),
    deadlineTs: Number(data.readBigInt64LE(129)),
    status: data.readUInt8(151),
    exitRaw: data.readBigInt64LE(153),
    exitTs: Number(data.readBigInt64LE(161)),
  };
}
