/* ============================================================================
   er-feed.ts — live prices straight from the MagicBlock ER's Pyth Lazer accounts
   ----------------------------------------------------------------------------
   The program settles every round against these same accounts (CHAIN.FEEDS) inside
   the ER, so the price on screen is the price that pays out. One websocket to the
   ER (CHAIN.ER_WS), one accountSubscribe per feed; each account update is a
   PriceUpdateV2 (decoded like onchain/raider/programs/raider/src/price.rs).
   No key, no polling: the ER pushes ~20 updates/s per feed (measured 2026-10-11).
   ============================================================================ */

import { watchAccounts, type WatchHandle } from "./account-watch";

export interface ErPrice { price: number; publishTime: number; }

/** Decode a PriceUpdateV2 account (price.rs layout). On the ER the exponent is a POSITIVE
 *  magnitude (USD = raw / 10^8); a standard negative one decodes the same. Null if short. */
export function decodeErPrice(data: Uint8Array): ErPrice | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8 + 32; // discriminator + write_authority
  if (data.length < o + 1) return null;
  o += data[o] === 0 ? 2 : 1; // verification_level: Partial { num_signatures } = tag 0 + 1 byte
  o += 32; // feed_id
  if (data.length < o + 8 + 8 + 4 + 8) return null;
  const raw = view.getBigInt64(o, true); o += 8;
  o += 8; // conf
  const expo = view.getInt32(o, true); o += 4;
  const publishTime = Number(view.getBigInt64(o, true));
  const price = Number(raw) / 10 ** Math.abs(expo);
  return Number.isFinite(price) && price > 0 ? { price, publishTime } : null;
}

export interface ErFeedOpts {
  /** the ER websocket, e.g. CHAIN.ER_WS */
  url: string;
  /** asset key → feed account (base58) */
  feeds: Record<string, string>;
  onPrice: (key: string, price: number) => void;
  /** test seam; defaults to the global WebSocket */
  WebSocketImpl?: typeof WebSocket;
}
export type ErFeedHandle = WatchHandle;

const STALL_MS = 5000; // no update at all for this long → the socket is dead in all but name

export function connectErFeed(opts: ErFeedOpts): ErFeedHandle {
  return watchAccounts({
    url: opts.url, accounts: opts.feeds, commitment: "processed", stallMs: STALL_MS, WebSocketImpl: opts.WebSocketImpl,
    onData: (key, data) => {
      const p = decodeErPrice(data);
      if (p) opts.onPrice(key, p.price);
    },
  });
}
