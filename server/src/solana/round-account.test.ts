import { describe, expect, it } from "vitest";
import bs58 from "bs58";
import { decodeRoundAccount, isLiveStatus, ROUND_ACCOUNT_SIZE } from "./round-account.js";

const OWNER = "ANcAfmuuko7VzC8vUZnn7bbg12BxyC9JNLCCJKQmbKf4";
const FEED = "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr";

function roundBytes(over: { status?: number; exitRaw?: bigint; exitTs?: bigint; deadlineTs?: bigint } = {}): Buffer {
  const data = Buffer.alloc(190);
  Buffer.from([87, 127, 165, 51, 73, 78, 116, 174]).copy(data, 0);
  Buffer.from(bs58.decode(OWNER)).copy(data, 8);
  Buffer.from(bs58.decode(FEED)).copy(data, 40);
  data.writeInt8(1, 72);
  data.writeUInt32LE(500, 73);
  data.writeBigInt64LE(over.deadlineTs ?? 1_791_700_060n, 129);
  data.writeUInt8(over.status ?? 1, 151);
  data.writeBigInt64LE(over.exitRaw ?? 412_000_123n, 153);
  data.writeBigInt64LE(over.exitTs ?? 0n, 161);
  return data;
}

describe("Round account (raider state.rs)", () => {
  it("decodes the owner, feed, status, round id and the pending request's slot", () => {
    expect(ROUND_ACCOUNT_SIZE).toBe(190);
    expect(decodeRoundAccount("RoundPda", roundBytes({ status: 4, exitTs: 412_000_200n }))).toEqual({
      roundPda: "RoundPda",
      owner: OWNER,
      feed: FEED,
      dir: 1,
      lev: 500,
      deadlineTs: 1_791_700_060,
      status: 4,
      exitRaw: 412_000_123n,
      exitTs: 412_000_200,
    });
  });

  it("refuses bytes of another size or another account type", () => {
    expect(decodeRoundAccount("RoundPda", roundBytes().subarray(0, 189))).toBeNull();
    const other = roundBytes();
    other[0] = 1;
    expect(decodeRoundAccount("RoundPda", other)).toBeNull();
  });

  it("live = open, waiting for the entry fill, or an open position with a request waiting", () => {
    expect([0, 1, 2, 3, 4].map(isLiveStatus)).toEqual([false, true, false, true, true]);
  });
});
