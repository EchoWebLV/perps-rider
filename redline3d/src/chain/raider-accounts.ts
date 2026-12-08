// Account bytes → typed values, with the generated Kit decoders. Like Anchor's coder, the first
// 8 bytes must be the account's discriminator; unlike it, a mismatch or short buffer returns
// null instead of throwing. Fields come back as Kit types: u64/i64/i128 → bigint, pubkey →
// Address (a base58 string). raider-accounts.test.ts holds these to what Anchor decoded.
import type { Decoder, ReadonlyUint8Array } from "@solana/kit";
import {
  FEED_REGISTRY_DISCRIMINATOR,
  HOUSE_BALANCE_DISCRIMINATOR,
  PLAYER_BALANCE_DISCRIMINATOR,
  ROUND_DISCRIMINATOR,
  getFeedRegistryDecoder,
  getHouseBalanceDecoder,
  getPlayerBalanceDecoder,
  getRoundDecoder,
  getRoundSize,
  type FeedRegistry,
  type HouseBalance,
  type PlayerBalance,
  type Round,
} from "./generated/raider";
import { ROLL_SLOT_DISCRIMINATOR, getRollSlotDecoder, type RollSlot } from "./generated/crate-roll";

export type { FeedRegistry, HouseBalance, PlayerBalance, Round, RollSlot };

export function hasDiscriminator(data: ReadonlyUint8Array, discriminator: ReadonlyUint8Array): boolean {
  if (data.length < discriminator.length) return false;
  for (let i = 0; i < discriminator.length; i++) if (data[i] !== discriminator[i]) return false;
  return true;
}

function decoderFor<T>(decoder: Decoder<T>, discriminator: ReadonlyUint8Array) {
  return (data: ReadonlyUint8Array): T | null => {
    if (!hasDiscriminator(data, discriminator)) return null;
    try { return decoder.decode(data); } catch { return null; }
  };
}

export const decodeRoundData = decoderFor(getRoundDecoder(), ROUND_DISCRIMINATOR);
export const decodeHouseBalanceData = decoderFor(getHouseBalanceDecoder(), HOUSE_BALANCE_DISCRIMINATOR);
export const decodePlayerBalanceData = decoderFor(getPlayerBalanceDecoder(), PLAYER_BALANCE_DISCRIMINATOR);
export const decodeFeedRegistryData = decoderFor(getFeedRegistryDecoder(), FEED_REGISTRY_DISCRIMINATOR);
export const decodeRollSlotData = decoderFor(getRollSlotDecoder(), ROLL_SLOT_DISCRIMINATOR);

/** Round account size in bytes (discriminator included), for getProgramAccounts dataSize filters. */
export const ROUND_SIZE = getRoundSize();
export { HOUSE_BALANCE_DISCRIMINATOR, PLAYER_BALANCE_DISCRIMINATOR, ROUND_DISCRIMINATOR };
