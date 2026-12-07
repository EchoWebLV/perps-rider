// pending.rs — the request/fill split for every price-sensitive player action.
//
// A player tx (open/close/flip/lever) only records WHAT the player wants and the ER slot
// it landed in. The fill happens later, from the crank or the permissionless `tick`, at
// the first fresh feed price posted at least FILL_DELAY_SLOTS after that slot. So nobody
// is ever filled at a price that existed (on the ER, or still in flight from the
// exchanges) when they committed.
//
// The 190-byte Round is delegated and can't grow, so the pending state reuses the
// settlement-record fields, which mean nothing until the round settles:
//   exit_raw  the round id (the open's request slot), from open until settle overwrites it
//             with the exit price. The crank carries it, so a crank outliving its round fails.
//   exit_ts   the request slot of the pending open/action (status 3 or 4).
//   outcome   the pending action kind (status 4).
//   payout    the pending argument: the requested duration (status 3) or the new dir/lev (4).

use anchor_lang::prelude::Pubkey;

use crate::settle::{RMAX, RMIN};
use crate::state;

pub const STATUS_IDLE: u8 = 0;
pub const STATUS_OPEN: u8 = 1;
pub const STATUS_SETTLED: u8 = 2;
/// Stake debited and house locked, waiting for the entry fill. No position yet.
pub const STATUS_PENDING_OPEN: u8 = 3;
/// An open position with a close/flip/lever waiting for its fill.
pub const STATUS_PENDING_ACTION: u8 = 4;

/// Slots between a request and the earliest price that may fill it. Measured on the
/// mainnet EU ER against Coinbase, Bybit and Binance (scratchpad lag4/feedlag4.mjs): the
/// exchange-vs-ER gap at request time still predicts the ER move for a few hundred ms. The
/// feed can also be posted one slot ahead of the ER clock, so one more slot is added.
pub const FILL_DELAY_SLOTS: u64 = 12;
/// A request may only fill at a price posted in its window: FILL_DELAY_SLOTS after the
/// request, plus this many slots. The crank fills at the first due price; the window only
/// matters if the crank and the keeper both miss it. Then the request expires without a
/// price, so a player calling `tick` later can never pick the fill moment.
pub const FILL_WINDOW_SLOTS: u64 = 20;
/// After this many slots without a fill (the crank and the keeper both down), anyone may
/// unwind the request. 200 slots = 10 s at 20 slots/s.
pub const PENDING_TIMEOUT_SLOTS: u64 = 200;

pub const CRANK_INTERVAL_MS: i64 = 50;
/// A timed round's crank runs for the round plus this long (the fill wait, a stale feed).
pub const CRANK_SLACK_SECS: i64 = 30;
/// A Highway round's crank runs a day at 50 ms. Past that the keeper ticks it alone.
pub const HIGHWAY_CRANK_ITERATIONS: i64 = 1_728_000;

pub fn is_live(status: u8) -> bool {
    status == STATUS_OPEN || status == STATUS_PENDING_OPEN || status == STATUS_PENDING_ACTION
}

pub fn has_position(status: u8) -> bool {
    status == STATUS_OPEN || status == STATUS_PENDING_ACTION
}

/// A request made at `request_slot` may fill at a price posted at `posted_slot`.
pub fn fill_due(request_slot: i64, posted_slot: u64) -> bool {
    posted_slot as i128 >= request_slot as i128 + FILL_DELAY_SLOTS as i128
}

/// No price posted at `posted_slot` or later can fill a request made at `request_slot`.
pub fn fill_expired(request_slot: i64, posted_slot: u64) -> bool {
    posted_slot as i128 > request_slot as i128 + (FILL_DELAY_SLOTS + FILL_WINDOW_SLOTS) as i128
}

/// A request made at `request_slot` may be unwound by anyone at `slot`.
pub fn timed_out(request_slot: i64, slot: u64) -> bool {
    slot as i128 >= request_slot as i128 + PENDING_TIMEOUT_SLOTS as i128
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Action {
    Close,
    Flip(i8),
    Lever(u32),
}

const KIND_CLOSE: u8 = 1;
const KIND_FLIP: u8 = 2;
const KIND_LEVER: u8 = 3;

impl Action {
    /// (outcome, payout) as stored on a status-4 Round.
    pub fn encode(self) -> (u8, u64) {
        match self {
            Action::Close => (KIND_CLOSE, 0),
            Action::Flip(dir) => (KIND_FLIP, if dir > 0 { 1 } else { 2 }),
            Action::Lever(lev) => (KIND_LEVER, lev as u64),
        }
    }

    pub fn decode(kind: u8, arg: u64) -> Option<Action> {
        match (kind, arg) {
            (KIND_CLOSE, _) => Some(Action::Close),
            (KIND_FLIP, 1) => Some(Action::Flip(1)),
            (KIND_FLIP, 2) => Some(Action::Flip(-1)),
            (KIND_LEVER, lev) if lev >= RMIN as u64 && lev <= RMAX as u64 => Some(Action::Lever(lev as u32)),
            _ => None,
        }
    }
}

/// Task ids are global on the ER and a taken id fails silently, so the id mixes in the
/// feed bytes of the open's slot, which nobody can know ahead of that slot.
pub fn crank_task_id(round: &Pubkey, slot: u64, salt: &[u8]) -> i64 {
    // FNV-1a: no hash syscall needed, and the salt carries the unpredictability.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in round.as_ref().iter().chain(slot.to_le_bytes().iter()).chain(salt.iter()) {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    (h & i64::MAX as u64) as i64
}

/// How many 50 ms runs the crank of a round opened with `dur` gets.
pub fn crank_iterations(dur: i64) -> i64 {
    match state::round_secs(dur) {
        Some(secs) => (secs + CRANK_SLACK_SECS) * (1000 / CRANK_INTERVAL_MS),
        None => HIGHWAY_CRANK_ITERATIONS,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn actions_round_trip_through_the_round_fields() {
        for a in [Action::Close, Action::Flip(1), Action::Flip(-1), Action::Lever(RMIN), Action::Lever(RMAX), Action::Lever(250)] {
            let (kind, arg) = a.encode();
            assert_eq!(Action::decode(kind, arg), Some(a));
        }
    }

    #[test]
    fn a_garbled_action_decodes_to_none() {
        assert_eq!(Action::decode(0, 0), None);
        assert_eq!(Action::decode(9, 1), None);
        assert_eq!(Action::decode(KIND_FLIP, 0), None);
        assert_eq!(Action::decode(KIND_FLIP, 3), None);
        assert_eq!(Action::decode(KIND_LEVER, (RMIN - 1) as u64), None);
        assert_eq!(Action::decode(KIND_LEVER, (RMAX + 1) as u64), None);
    }

    #[test]
    fn a_fill_needs_a_price_posted_the_full_delay_after_the_request() {
        let req = 400_000_000i64;
        assert!(!fill_due(req, req as u64));
        assert!(!fill_due(req, req as u64 + FILL_DELAY_SLOTS - 1));
        assert!(fill_due(req, req as u64 + FILL_DELAY_SLOTS));
        assert!(fill_due(req, req as u64 + FILL_DELAY_SLOTS + 500));
    }

    #[test]
    fn a_price_posted_before_the_request_never_fills() {
        assert!(!fill_due(400_000_000, 399_999_000));
        assert!(!fill_due(400_000_000, 0));
    }

    #[test]
    fn a_fill_window_closes_after_its_last_slot() {
        let req = 400_000_000i64;
        let last = req as u64 + FILL_DELAY_SLOTS + FILL_WINDOW_SLOTS;
        assert!(!fill_expired(req, req as u64 + FILL_DELAY_SLOTS));
        assert!(!fill_expired(req, last));
        assert!(fill_expired(req, last + 1));
        // the unwind timeout is only for a round nobody steps at all
        assert!(PENDING_TIMEOUT_SLOTS > FILL_DELAY_SLOTS + FILL_WINDOW_SLOTS);
    }

    #[test]
    fn a_request_times_out_after_the_window() {
        let req = 400_000_000i64;
        assert!(!timed_out(req, req as u64));
        assert!(!timed_out(req, req as u64 + PENDING_TIMEOUT_SLOTS - 1));
        assert!(timed_out(req, req as u64 + PENDING_TIMEOUT_SLOTS));
        // the timeout outlasts the fill delay by a wide margin
        assert!(PENDING_TIMEOUT_SLOTS > FILL_DELAY_SLOTS * 10);
    }

    #[test]
    fn task_ids_differ_by_slot_and_salt_and_are_never_negative() {
        let round = Pubkey::new_from_array([3u8; 32]);
        let a = crank_task_id(&round, 100, b"feed-a");
        assert!(a >= 0);
        assert_ne!(a, crank_task_id(&round, 101, b"feed-a"));
        assert_ne!(a, crank_task_id(&round, 100, b"feed-b"));
        assert_ne!(a, crank_task_id(&Pubkey::new_from_array([4u8; 32]), 100, b"feed-a"));
        assert_eq!(a, crank_task_id(&round, 100, b"feed-a"));
    }

    #[test]
    fn the_crank_outlives_a_timed_round_and_runs_a_day_on_the_highway() {
        let per_sec = 1000 / CRANK_INTERVAL_MS;
        assert_eq!(crank_iterations(0), (state::MAX_ROUND_SECS + CRANK_SLACK_SECS) * per_sec);
        assert_eq!(crank_iterations(999), (state::HARD_MAX_ROUND_SECS + CRANK_SLACK_SECS) * per_sec);
        assert_eq!(crank_iterations(1), (state::MIN_ROUND_SECS + CRANK_SLACK_SECS) * per_sec);
        assert_eq!(crank_iterations(state::HIGHWAY_DURATION_SENTINEL), HIGHWAY_CRANK_ITERATIONS);
    }

    #[test]
    fn live_and_position_statuses() {
        assert!(!is_live(STATUS_IDLE) && !is_live(STATUS_SETTLED));
        assert!(is_live(STATUS_OPEN) && is_live(STATUS_PENDING_OPEN) && is_live(STATUS_PENDING_ACTION));
        assert!(has_position(STATUS_OPEN) && has_position(STATUS_PENDING_ACTION));
        assert!(!has_position(STATUS_PENDING_OPEN));
    }
}
