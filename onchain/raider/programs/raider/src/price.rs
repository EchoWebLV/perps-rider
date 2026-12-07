// price.rs — Pyth Lazer (MagicBlock-relayed) price decoder + staleness gate.
//
// `parse_price_update` is carried VERBATIM from the Phase-0 spike
// (spikes/lazer-probe/programs/lazer-probe/src/lib.rs). It hand-decodes the
// PriceUpdateV2 layout because pyth-solana-receiver-sdk conflicts with
// ephemeral-rollups-sdk over bytemuck_derive. `read_fresh` adds the owner +
// staleness checks so a round can never settle against a forged or stale feed.
//
// NOTE (Phase-0 gotcha): on the MagicBlock ER the Lazer exponent is a POSITIVE
// magnitude — USD = price * 10^(-expo). Settlement (settle.rs) divides exit by
// entry on the SAME feed so the exponent cancels; we still store it for clients.

use anchor_lang::prelude::*;

use crate::RaiderError;

// ---------------------------------------------------------------------------
// FEED AUTHENTICATION (the airtight half of the unauthenticated-feed fix).
//
// `read_fresh` used to validate ONLY staleness — it never checked WHICH account
// it was decoding. An attacker could pass any account whose bytes decode to a
// PriceUpdateV2 with an attacker-chosen price + fresh timestamp, force a Cap
// outcome, and drain the house. The primary, airtight fix is the per-asset feed
// binding in lib.rs: `open` requires `price_update.key()` to equal the registry's
// registered feed for the chosen asset AND records it on `round.feed`, and every
// settle site (close/force_close/tick/flip/lever/crank) requires
// `price_update.key() == round.feed`. An attacker simply cannot supply an account
// at a pubkey they don't control. The owner check below + the per-asset feed_id
// check in `open` are defense-in-depth.
// ---------------------------------------------------------------------------

/// Owner program of the BTC feed account AS SEEN INSIDE THE EPHEMERAL ROLLUP
/// (where open/close/force_close actually execute). The ER serves the feed under
/// the Pyth receiver program `PriCe…`; on L1 base devnet the same account is
/// owned by the delegation program `DELe…` because it is delegated to the ER.
/// Since read_fresh runs IN-ROLLUP, this MUST be the ER-side owner.
/// (Verified live: `getAccountInfo` on devnet.magicblock.app reports this owner.)
pub const EXPECTED_FEED_OWNER: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

// ---------------------------------------------------------------------------
// Minimal Pyth PriceUpdateV2 deserialiser (verbatim from the spike).
//
// Layout (after 8-byte discriminator):
//   write_authority : 32 bytes (Pubkey)
//   verification_level : 1 byte (enum tag)
//     Partial { num_signatures: u8 } = tag 0, 1 byte payload
//     Full                           = tag 1, 0 bytes payload
//   price_message :
//     feed_id       : [u8; 32]
//     price         : i64  (8 bytes)
//     conf          : u64  (8 bytes)
//     exponent      : i32  (4 bytes)
//     publish_time  : i64  (8 bytes)
//     prev_publish_time : i64 (8 bytes)
//     ema_price     : i64  (8 bytes)
//     ema_conf      : u64  (8 bytes)
//   posted_slot : u64  (8 bytes)
// ---------------------------------------------------------------------------

/// Minimal parsed subset we actually need.
pub struct PriceSnapshot {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub exponent: i32,
    pub publish_time: i64,
    pub posted_slot: u64,
}

pub fn parse_price_update(data: &[u8]) -> Result<PriceSnapshot> {
    // Skip 8-byte Anchor discriminator
    let mut offset: usize = 8;

    let advance = |off: &mut usize, n: usize| -> Result<usize> {
        let start = *off;
        *off = off
            .checked_add(n)
            .ok_or(error!(ErrorCode::AccountNotInitialized))?;
        if *off > data.len() {
            return Err(error!(ErrorCode::AccountNotInitialized));
        }
        Ok(start)
    };

    // write_authority (32)
    advance(&mut offset, 32)?;

    // verification_level (enum tag u8)
    let tag_start = advance(&mut offset, 1)?;
    let tag = data[tag_start];
    if tag == 0 {
        // Partial { num_signatures: u8 }
        advance(&mut offset, 1)?;
    }
    // tag == 1 → Full, no extra bytes

    // price_message.feed_id [u8; 32]
    let s = advance(&mut offset, 32)?;
    let mut feed_id = [0u8; 32];
    feed_id.copy_from_slice(&data[s..s + 32]);

    // price i64
    let s = advance(&mut offset, 8)?;
    let price = i64::from_le_bytes(data[s..s + 8].try_into().unwrap());

    // conf u64
    advance(&mut offset, 8)?;

    // exponent i32
    let s = advance(&mut offset, 4)?;
    let exponent = i32::from_le_bytes(data[s..s + 4].try_into().unwrap());

    // publish_time i64
    let s = advance(&mut offset, 8)?;
    let publish_time = i64::from_le_bytes(data[s..s + 8].try_into().unwrap());

    // prev_publish_time i64, ema_price i64, ema_conf u64
    advance(&mut offset, 24)?;

    // posted_slot u64
    let s = advance(&mut offset, 8)?;
    let posted_slot = u64::from_le_bytes(data[s..s + 8].try_into().unwrap());

    Ok(PriceSnapshot {
        feed_id,
        price,
        exponent,
        publish_time,
        posted_slot,
    })
}

/// Decode the price account and authenticate its owner (staleness is the caller's call,
/// see `is_fresh`).
///
/// Defense-in-depth behind the per-asset feed binding (the caller pins
/// `price_update.key()` to `round.feed` / the registry's registered feed): the account
/// must be owned by the real Pyth feed program (as served inside the ER), so a
/// same-pubkey lookalike at a different owner is rejected.
///
/// The decoded `snap.feed_id` is returned so `open` can additionally assert it
/// matches the registry entry's `feed_id` for the chosen asset.
pub fn read_authenticated(price_acct: &AccountInfo) -> Result<PriceSnapshot> {
    require!(
        price_acct.owner == &EXPECTED_FEED_OWNER,
        RaiderError::UntrustedFeed
    );
    let data = price_acct.data.borrow();
    parse_price_update(&data)
}

/// A price is fresh when it was posted within MAX_PRICE_AGE_SLOTS of the ER clock (either
/// way: the feed can be posted a slot ahead) AND its Lazer publish_time is within
/// MAX_PRICE_AGE_SECS (either way), so neither a stalled pusher nor a frozen Lazer price
/// re-posted on live slots can be traded against.
pub fn is_fresh(snap: &PriceSnapshot, now_ts: i64, slot: u64) -> bool {
    use crate::state::{MAX_PRICE_AGE_SECS, MAX_PRICE_AGE_SLOTS};
    slot.abs_diff(snap.posted_slot) <= MAX_PRICE_AGE_SLOTS
        && (now_ts - snap.publish_time).abs() <= MAX_PRICE_AGE_SECS
}

/// `read_authenticated` + `is_fresh`, erroring StalePrice: used by every player action and
/// the keeper `tick`, so a round can NEVER open or settle against a forged or stale feed.
pub fn read_fresh(price_acct: &AccountInfo, now_ts: i64, slot: u64) -> Result<PriceSnapshot> {
    let snap = read_authenticated(price_acct)?;
    require!(is_fresh(&snap, now_ts, slot), RaiderError::StalePrice);
    Ok(snap)
}

/// The settler's view of a snapshot: Some to act on it, None to wait. The keeper `tick`
/// errors StalePrice on a stale feed; the crank waits for the next fresh slot instead,
/// because the ER drops a task after 10 failed runs in a row (~26 s of retries).
pub fn tick_price(snap: PriceSnapshot, now_ts: i64, slot: u64, crank: bool) -> Result<Option<PriceSnapshot>> {
    if is_fresh(&snap, now_ts, slot) {
        return Ok(Some(snap));
    }
    require!(crank, RaiderError::StalePrice);
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{MAX_PRICE_AGE_SECS, MAX_PRICE_AGE_SLOTS};

    // A PriceUpdateV2 account body as the ER serves it (Full verification, tag 1).
    fn update(price: i64, publish_time: i64, posted_slot: u64) -> Vec<u8> {
        let mut d = vec![0u8; 8]; // discriminator
        d.extend_from_slice(&[7u8; 32]); // write_authority
        d.push(1); // Full
        d.extend_from_slice(&[9u8; 32]); // feed_id
        d.extend_from_slice(&price.to_le_bytes());
        d.extend_from_slice(&0u64.to_le_bytes()); // conf
        d.extend_from_slice(&8i32.to_le_bytes()); // exponent
        d.extend_from_slice(&publish_time.to_le_bytes());
        d.extend_from_slice(&publish_time.to_le_bytes()); // prev_publish_time
        d.extend_from_slice(&price.to_le_bytes()); // ema_price
        d.extend_from_slice(&0u64.to_le_bytes()); // ema_conf
        d.extend_from_slice(&posted_slot.to_le_bytes());
        d
    }

    const T: i64 = 1_760_000_000;
    const S: u64 = 400_000_000;

    #[test]
    fn parses_posted_slot() {
        let snap = parse_price_update(&update(11_000_000_000_000, T, S)).unwrap();
        assert_eq!(snap.price, 11_000_000_000_000);
        assert_eq!(snap.publish_time, T);
        assert_eq!(snap.posted_slot, S);
    }

    #[test]
    fn a_price_more_than_a_second_of_slots_old_is_stale() {
        let snap = parse_price_update(&update(1, T, S)).unwrap();
        assert!(is_fresh(&snap, T, S));
        assert!(is_fresh(&snap, T, S + MAX_PRICE_AGE_SLOTS));
        assert!(!is_fresh(&snap, T, S + MAX_PRICE_AGE_SLOTS + 1));
        assert!(!is_fresh(&snap, T, S + 600)); // the old 30 s window let this through
    }

    #[test]
    fn a_feed_posted_a_slot_ahead_of_the_clock_is_fresh() {
        // measured 2026-10-25: the ER clock trails the feed's posted_slot by up to one slot
        let snap = parse_price_update(&update(1, T, S + 1)).unwrap();
        assert!(is_fresh(&snap, T, S));
    }

    #[test]
    fn a_posted_slot_far_in_the_future_is_rejected() {
        let snap = parse_price_update(&update(1, T, S + MAX_PRICE_AGE_SLOTS + 1)).unwrap();
        assert!(!is_fresh(&snap, T, S));
    }

    #[test]
    fn a_frozen_publish_time_is_stale_even_when_the_slot_is_live() {
        // the pusher re-posting an old Lazer price every slot must not pass
        let snap = parse_price_update(&update(1, T - MAX_PRICE_AGE_SECS - 1, S)).unwrap();
        assert!(!is_fresh(&snap, T, S));
        // whole-second clocks: up to MAX_PRICE_AGE_SECS of rounding is allowed
        let snap = parse_price_update(&update(1, T - MAX_PRICE_AGE_SECS, S)).unwrap();
        assert!(is_fresh(&snap, T, S));
    }

    #[test]
    fn on_a_stale_feed_the_crank_waits_and_the_keeper_errors() {
        let fresh = || parse_price_update(&update(5, T, S)).unwrap();
        assert_eq!(tick_price(fresh(), T, S, true).unwrap().unwrap().price, 5);
        assert_eq!(tick_price(fresh(), T, S, false).unwrap().unwrap().price, 5);
        let late = S + MAX_PRICE_AGE_SLOTS + 1;
        assert!(tick_price(fresh(), T, late, true).unwrap().is_none()); // crank: Ok, no settle
        assert_eq!(
            tick_price(fresh(), T, late, false).err().unwrap(),
            error!(RaiderError::StalePrice)
        );
    }

    #[test]
    fn a_future_dated_publish_time_is_stale() {
        let snap = parse_price_update(&update(1, T + MAX_PRICE_AGE_SECS + 1, S)).unwrap();
        assert!(!is_fresh(&snap, T, S));
    }
}
