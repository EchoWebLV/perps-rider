// flow.rs — the round state machine over plain account structs (no Clock, no CPI), so
// every money path is unit-tested. lib.rs does the account checks and hands the derefed
// accounts in.
//
//   idle/settled --request_open--> pending-open --fill--> open
//   open --request_action--> pending-action --fill--> open | settled
//   open | pending-action --terminal (liq/cap/time/SL/TP)--> settled
//   pending-* --cancel_pending (after PENDING_TIMEOUT_SLOTS)--> the state before the request

use anchor_lang::prelude::*;

use crate::pending::{self, Action};
use crate::price::PriceSnapshot;
use crate::settle;
use crate::state::{self, HouseBalance, PlayerBalance, Round};
use crate::{RaiderError, RoundEvent};

/// `force_close` waits this long past the deadline, so the crank's own time settle at the
/// deadline always comes first and no caller picks the settle moment.
pub const FORCE_CLOSE_GRACE_SECS: i64 = 5;

/// What the player asks for at open. lib.rs has already checked lev, dir, the stake
/// bounds for the mint and the feed against the registry.
pub struct OpenRequest {
    pub feed: Pubkey,
    pub dir: i8,
    pub lev: u32,
    pub stake: u64,
    pub dur: i64,
    pub liq: u32,
    pub grace: u16,
    pub sl: u32,
    pub tp: u32,
    pub refund: u32,
}

pub fn request_open(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    req: &OpenRequest,
    now: i64,
    slot: u64,
) -> Result<()> {
    require!(!pending::is_live(round.status), RaiderError::RoundAlreadyOpen);
    require!(player.balance >= req.stake, RaiderError::InsufficientPlayerBalance);
    let max_payout = settle::max_payout(req.stake);
    // The till must have max_payout FREE (unlocked) before anything moves.
    require!(
        house.balance.saturating_sub(house.locked) >= max_payout,
        RaiderError::HouseUndercapitalized
    );

    // Move value now: the stake leaves the player, the house pre-locks the worst case.
    player.balance = player.balance.checked_sub(req.stake).ok_or(RaiderError::MathOverflow)?;
    house.locked = house.locked.checked_add(max_payout).ok_or(RaiderError::MathOverflow)?;

    round.owner = player.owner;
    round.feed = req.feed;
    round.dir = req.dir;
    round.lev = req.lev;
    round.stake = req.stake;
    // No entry until the fill. entry_ts marks the request as session activity (house::seat_idle).
    round.entry_raw = 0;
    round.entry_expo = 0;
    round.entry_ts = now;
    round.banked = 0;
    round.max_payout = max_payout;
    // Set at the fill, so the round runs its full length from the entry.
    round.deadline_ts = 0;
    // Liquidation floor: 0 → the default 0.20; anything else is clamped into
    // [MIN_LIQ_FP, LIQ_FP] (0.10..0.20) so a client can never push it below the
    // Suspension-maxed 0.10. Every settle path honors THIS value (provable fairness).
    round.liq_fp = if req.liq == 0 {
        settle::LIQ_FP as u32
    } else {
        (req.liq as i128).clamp(settle::MIN_LIQ_FP, settle::LIQ_FP) as u32
    };
    // Skull "Death's Door": grace is house-negative, so it is capped at MAX_GRACE_SECS.
    round.grace_secs = req.grace.min(settle::MAX_GRACE_SECS);
    // Pink Rod SL strictly above the floor and below break-even, TP strictly above
    // break-even and below CAP: a gap through SL still liquidates, TP never pre-empts cap.
    round.sl_fp = if req.sl == 0 {
        0
    } else {
        (req.sl as i128).clamp(round.liq_fp as i128 + 1, settle::SCALE - 1) as u32
    };
    round.tp_fp = if req.tp == 0 {
        0
    } else {
        (req.tp as i128).clamp(settle::SCALE + 1, settle::CAP_FP - 1) as u32
    };
    // Flintstone airbag, clamped to MAX_REFUND_FP (never beats cashing out above the floor).
    round.refund_fp = state::clamp_refund_fp(req.refund);
    round.liq_breach_ts = 0;

    round.status = pending::STATUS_PENDING_OPEN;
    round.exit_raw = slot as i64; // the round id
    round.exit_ts = slot as i64; // the request slot
    round.payout = req.dur as u64; // the requested duration, read back as i64 at the fill
    round.outcome = 0;

    emit_request(round, 0, round.payout, now);
    Ok(())
}

pub fn request_action(round: &mut Round, action: Action, slot: u64) -> Result<()> {
    match round.status {
        pending::STATUS_OPEN => {}
        pending::STATUS_PENDING_OPEN | pending::STATUS_PENDING_ACTION => {
            return err!(RaiderError::ActionPending)
        }
        _ => return err!(RaiderError::NoOpenRound),
    }
    let (kind, arg) = action.encode();
    round.status = pending::STATUS_PENDING_ACTION;
    round.exit_ts = slot as i64;
    round.outcome = kind;
    round.payout = arg;
    emit_request(round, kind, arg, 0);
    Ok(())
}

/// One crank/keeper step at an authenticated, fresh price: fill a due request, fire a
/// terminal, or hold.
pub fn crank_step(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    snap: &PriceSnapshot,
    now: i64,
    slot: u64,
) -> Result<()> {
    // A broken feed never fills or settles anything (an entry is a divisor; a 0 mark
    // would liquidate every long and cap every short).
    if snap.price <= 0 {
        return Ok(());
    }
    match round.status {
        pending::STATUS_PENDING_OPEN => {
            if pending::fill_expired(round.exit_ts, snap.posted_slot) {
                return unwind(player, house, round, now);
            }
            if pending::fill_due(round.exit_ts, snap.posted_slot) {
                fill_open(round, snap, now, slot)?;
            }
            Ok(())
        }
        pending::STATUS_OPEN | pending::STATUS_PENDING_ACTION => {
            // Terminal first, at this mark, whatever is pending: a request can never be
            // used to step around a liquidation. tick_action layers the Skull grace
            // window and the Pink Rod SL/TP over the liq/cap/time check.
            let fee_banked = settle::accrue_borrow_fee_fp(
                round.banked,
                round.lev,
                round.entry_ts,
                now,
                round.deadline_ts,
            );
            match settle::tick_action(
                fee_banked,
                round.dir,
                round.lev,
                round.entry_raw,
                snap.price,
                now,
                round.deadline_ts,
                round.liq_fp as i128,
                round.grace_secs as i64,
                round.liq_breach_ts,
                round.sl_fp as i128,
                round.tp_fp as i128,
            ) {
                settle::TickAction::Settle => return settle_round(player, house, round, snap, now),
                settle::TickAction::StampBreach => round.liq_breach_ts = now,
                settle::TickAction::ClearBreach => round.liq_breach_ts = 0,
                settle::TickAction::Hold => {}
            }
            if round.status == pending::STATUS_PENDING_ACTION {
                if pending::fill_expired(round.exit_ts, snap.posted_slot) {
                    return unwind(player, house, round, now);
                }
                if pending::fill_due(round.exit_ts, snap.posted_slot) {
                    return fill_action(player, house, round, snap, now);
                }
            }
            Ok(())
        }
        _ => Ok(()), // idle/settled: leftover crank runs are harmless
    }
}

fn fill_open(round: &mut Round, snap: &PriceSnapshot, now: i64, slot: u64) -> Result<()> {
    let dur = round.payout as i64;
    round.entry_raw = snap.price;
    round.entry_expo = snap.exponent;
    round.entry_ts = now;
    // The entry pays the spread on its notional (settle::SPREAD_FP).
    round.banked = -settle::spread_fp(round.lev);
    // Track: a bounded positive deadline. Highway: a negative slot marker that never
    // fires a time settle.
    round.deadline_ts = state::deadline_for_open(dur, now, slot).ok_or(RaiderError::MathOverflow)?;
    clear_pending(round);
    emit!(RoundEvent {
        owner: round.owner,
        kind: 0,
        price_raw: snap.price,
        ts: snap.publish_time,
        banked: round.banked,
        dir: round.dir,
        lev: round.lev,
        equity_fp: settle::SCALE + round.banked,
        outcome: 0,
        payout: 0,
    });
    Ok(())
}

/// Apply a due close/flip/lever at this mark. A flip or lever is terminal-first like
/// before: if the mark liq/caps (or the time is up), the round settles instead.
fn fill_action(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    snap: &PriceSnapshot,
    now: i64,
) -> Result<()> {
    let action = match Action::decode(round.outcome, round.payout) {
        Some(Action::Close) => {
            // The exit pays the spread on the notional it closes.
            round.banked = round
                .banked
                .checked_sub(settle::spread_fp(round.lev))
                .ok_or(RaiderError::MathOverflow)?;
            return settle_round(player, house, round, snap, now);
        }
        Some(a) => a,
        None => {
            // Only request_action writes these fields; drop anything else, move nothing.
            clear_pending(round);
            return Ok(());
        }
    };
    let fee_banked =
        settle::accrue_borrow_fee_fp(round.banked, round.lev, round.entry_ts, now, round.deadline_ts);
    if settle::fires(
        fee_banked,
        round.dir,
        round.lev,
        round.entry_raw,
        snap.price,
        now,
        round.deadline_ts,
        round.liq_fp as i128,
    ) {
        return settle_round(player, house, round, snap, now);
    }
    // Realize the segment into banked and re-anchor at the fill. A same-dir flip or
    // same-lev lever is a legal re-anchor (it mirrors the off-chain engine).
    round.banked = settle::rebank_fp(fee_banked, round.dir, round.lev, round.entry_raw, snap.price);
    round.entry_raw = snap.price;
    round.entry_expo = snap.exponent;
    round.entry_ts = now;
    // The spread is paid on the notional the fill moves: a flip to the other side moves
    // twice the leverage, a lever moves the difference, a same-side flip moves nothing.
    let (kind, moved) = match action {
        Action::Flip(dir) => {
            let moved = if dir == round.dir { 0 } else { 2 * round.lev };
            round.dir = dir;
            (1, moved)
        }
        Action::Lever(lev) => {
            let moved = lev.abs_diff(round.lev);
            round.lev = lev;
            (2, moved)
        }
        Action::Close => unreachable!(),
    };
    round.banked = round.banked.checked_sub(settle::spread_fp(moved)).ok_or(RaiderError::MathOverflow)?;
    clear_pending(round);
    // A spread that takes the equity through the floor settles here, at this mark.
    if settle::fires(
        round.banked,
        round.dir,
        round.lev,
        round.entry_raw,
        snap.price,
        now,
        round.deadline_ts,
        round.liq_fp as i128,
    ) {
        return settle_round(player, house, round, snap, now);
    }
    emit!(RoundEvent {
        owner: round.owner,
        kind,
        price_raw: snap.price,
        ts: snap.publish_time,
        banked: round.banked,
        dir: round.dir,
        lev: round.lev,
        // entry_raw == snap.price here, so equity_fp == SCALE + banked.
        equity_fp: settle::equity_fp(round.banked, round.dir, round.lev, round.entry_raw, snap.price),
        outcome: 0,
        payout: 0,
    });
    Ok(())
}

fn clear_pending(round: &mut Round) {
    round.status = pending::STATUS_OPEN;
    round.exit_ts = 0;
    round.outcome = 0;
    round.payout = 0;
}

/// kind 4: a request recorded. outcome = what (0 open, 1 close, 2 flip, 3 lever),
/// payout = its argument (the duration bits for an open, the dir/lev code otherwise).
fn emit_request(round: &Round, what: u8, arg: u64, now: i64) {
    emit!(RoundEvent {
        owner: round.owner,
        kind: 4,
        price_raw: 0,
        ts: now,
        banked: round.banked,
        dir: round.dir,
        lev: round.lev,
        equity_fp: 0,
        outcome: what,
        payout: arg,
    });
}

/// Unwind a request nobody filled within PENDING_TIMEOUT_SLOTS. No price is read: it only
/// ever restores the state before the request.
pub fn cancel_pending(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    now: i64,
    slot: u64,
) -> Result<()> {
    require!(
        round.status == pending::STATUS_PENDING_OPEN || round.status == pending::STATUS_PENDING_ACTION,
        RaiderError::NothingPending
    );
    require!(pending::timed_out(round.exit_ts, slot), RaiderError::NotYetExpired);
    unwind(player, house, round, now)
}

/// Drop the pending request without reading a price: a pending open hands the stake back
/// and frees the lock, a pending action leaves the position as it was. kind 5, outcome =
/// the status it unwound from.
fn unwind(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    now: i64,
) -> Result<()> {
    let was = round.status;
    if was == pending::STATUS_PENDING_OPEN {
        player.balance = player.balance.checked_add(round.stake).ok_or(RaiderError::MathOverflow)?;
        house.locked = house.locked.checked_sub(round.max_payout).ok_or(RaiderError::MathOverflow)?;
        round.status = pending::STATUS_IDLE;
        round.stake = 0;
        round.max_payout = 0;
        round.exit_raw = 0; // no round id: its crank stops
        round.exit_ts = now; // session activity for house::seat_idle
        round.outcome = 0;
        round.payout = 0;
    } else {
        clear_pending(round);
    }
    emit!(RoundEvent {
        owner: round.owner,
        kind: 5,
        price_raw: 0,
        ts: now,
        banked: round.banked,
        dir: round.dir,
        lev: round.lev,
        equity_fp: 0,
        outcome: was,
        payout: 0,
    });
    Ok(())
}

/// The crank scheduled at open carries the round id; it only acts on its own round.
pub fn crank_owns(round: &Round, round_id: i64) -> bool {
    pending::is_live(round.status) && round.exit_raw == round_id
}

pub fn force_close_allowed(status: u8, deadline_ts: i64, now: i64) -> bool {
    pending::has_position(status)
        && settle::deadline_elapsed(now, deadline_ts.saturating_add(FORCE_CLOSE_GRACE_SECS))
}

/// Settle at `snap`: pay the player, return the stake to the house, release the lock, and
/// write the settlement record over the pending encoding.
pub fn settle_round(
    player: &mut PlayerBalance,
    house: &mut HouseBalance,
    round: &mut Round,
    snap: &PriceSnapshot,
    now: i64,
) -> Result<()> {
    require!(pending::has_position(round.status), RaiderError::NoOpenRound);
    require!(snap.price > 0, RaiderError::BadPrice);

    // Highway fees settle lazily at the same boundary as PnL. Re-anchoring on flip/lever
    // keeps any interval from being charged twice.
    round.banked =
        settle::accrue_borrow_fee_fp(round.banked, round.lev, round.entry_ts, now, round.deadline_ts);

    let (mut outcome, payout) = settle::settle(
        round.banked,
        round.dir,
        round.lev,
        round.stake,
        round.entry_raw,
        snap.price,
        round.liq_fp as i128,
        round.refund_fp as i128,
    );
    // Defense in depth: a settle can never exceed the pre-locked worst case.
    let payout = payout.min(round.max_payout);
    // Precedence liq > cap > time > cashout: a plain cashout past the deadline is Time.
    if outcome == settle::Outcome::Cashout && settle::deadline_elapsed(now, round.deadline_ts) {
        outcome = settle::Outcome::Time;
    }

    // Conserved across player + house; the edge stays house-side.
    player.balance = player.balance.checked_add(payout).ok_or(RaiderError::MathOverflow)?;
    house.balance = house
        .balance
        .checked_add(round.stake)
        .ok_or(RaiderError::MathOverflow)?
        .checked_sub(payout)
        .ok_or(RaiderError::MathOverflow)?;
    house.locked = house.locked.checked_sub(round.max_payout).ok_or(RaiderError::MathOverflow)?;

    // The self-contained fairness record, written over the pending encoding.
    round.exit_raw = snap.price;
    round.exit_ts = snap.publish_time;
    round.payout = payout;
    round.outcome = outcome.code();
    round.status = pending::STATUS_SETTLED;

    emit!(RoundEvent {
        owner: round.owner,
        kind: 3,
        price_raw: snap.price,
        ts: snap.publish_time,
        banked: round.banked,
        dir: round.dir,
        lev: round.lev,
        equity_fp: settle::equity_fp(round.banked, round.dir, round.lev, round.entry_raw, snap.price),
        outcome: outcome.code(),
        payout,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pending::{
        FILL_DELAY_SLOTS, FILL_WINDOW_SLOTS, PENDING_TIMEOUT_SLOTS, STATUS_IDLE, STATUS_OPEN, STATUS_PENDING_ACTION,
        STATUS_PENDING_OPEN, STATUS_SETTLED,
    };

    const T: i64 = 1_760_000_000;
    const S: u64 = 400_000_000;
    const D: u64 = FILL_DELAY_SLOTS;
    const P: i64 = 10_000_000_000_000; // $100k at expo -8
    const STAKE: u64 = 1_000_000;
    const START: u64 = 10_000_000;
    const POT: u64 = 1_000_000_000;

    fn owner() -> Pubkey {
        Pubkey::new_from_array([1u8; 32])
    }
    fn feed() -> Pubkey {
        Pubkey::new_from_array([2u8; 32])
    }
    fn player() -> PlayerBalance {
        PlayerBalance { owner: owner(), mint: Pubkey::new_from_array([5u8; 32]), balance: START, bump: 255 }
    }
    fn house() -> HouseBalance {
        HouseBalance { authority: owner(), mint: Pubkey::new_from_array([5u8; 32]), balance: POT, locked: 0, bump: 254 }
    }
    fn round() -> Round {
        Round {
            owner: owner(),
            feed: Pubkey::default(),
            dir: 0,
            lev: 0,
            stake: 0,
            entry_raw: 0,
            entry_expo: 0,
            entry_ts: 0,
            banked: 0,
            max_payout: 0,
            deadline_ts: 0,
            liq_fp: 0,
            grace_secs: 0,
            sl_fp: 0,
            tp_fp: 0,
            status: STATUS_IDLE,
            bump: 253,
            exit_raw: 0,
            exit_ts: 0,
            payout: 0,
            outcome: 0,
            liq_breach_ts: 0,
            refund_fp: 0,
        }
    }
    fn snap(price: i64, posted_slot: u64, publish_time: i64) -> PriceSnapshot {
        PriceSnapshot { feed_id: [9u8; 32], price, exponent: -8, publish_time, posted_slot }
    }
    fn req(dir: i8, lev: u32, dur: i64) -> OpenRequest {
        OpenRequest { feed: feed(), dir, lev, stake: STAKE, dur, liq: 0, grace: 0, sl: 0, tp: 0, refund: 0 }
    }
    fn err(e: RaiderError) -> anchor_lang::error::Error {
        e.into()
    }

    /// A long round requested at S and filled at P on the first due slot.
    fn open_round(lev: u32) -> (PlayerBalance, HouseBalance, Round) {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, lev, 0), T, S).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + D, T + 1), T + 1, S + D).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        (pl, h, r)
    }

    #[test]
    fn an_open_request_reserves_the_money_and_has_no_entry_yet() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        assert_eq!(pl.balance, START - STAKE);
        assert_eq!(h.locked, settle::max_payout(STAKE));
        assert_eq!(h.balance, POT);
        assert_eq!(r.status, STATUS_PENDING_OPEN);
        assert_eq!((r.entry_raw, r.deadline_ts), (0, 0));
        assert_eq!((r.exit_raw, r.exit_ts), (S as i64, S as i64));
        assert_eq!((r.dir, r.lev, r.stake, r.feed), (1, 100, STAKE, feed()));
        assert_eq!(r.max_payout, settle::max_payout(STAKE));
        assert_eq!(r.liq_fp, settle::LIQ_FP as u32);
    }

    #[test]
    fn an_open_request_clamps_the_car_settings_like_before() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        let q = OpenRequest { liq: 50_000, grace: 99, sl: 1, tp: u32::MAX, refund: 900_000, ..req(1, 100, 0) };
        request_open(&mut pl, &mut h, &mut r, &q, T, S).unwrap();
        assert_eq!(r.liq_fp, settle::MIN_LIQ_FP as u32);
        assert_eq!(r.grace_secs, settle::MAX_GRACE_SECS);
        assert_eq!(r.sl_fp, settle::MIN_LIQ_FP as u32 + 1);
        assert_eq!(r.tp_fp, (settle::CAP_FP - 1) as u32);
        assert_eq!(r.refund_fp, state::MAX_REFUND_FP);
    }

    #[test]
    fn an_open_request_on_a_live_round_is_refused() {
        for status in [STATUS_OPEN, STATUS_PENDING_OPEN, STATUS_PENDING_ACTION] {
            let (mut pl, mut h, mut r) = (player(), house(), round());
            r.status = status;
            let e = request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap_err();
            assert_eq!(e, err(RaiderError::RoundAlreadyOpen));
            assert_eq!((pl.balance, h.locked), (START, 0));
        }
    }

    #[test]
    fn an_open_request_needs_the_stake_and_a_funded_till() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        pl.balance = STAKE - 1;
        assert_eq!(
            request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap_err(),
            err(RaiderError::InsufficientPlayerBalance)
        );
        let (mut pl, mut h, mut r) = (player(), house(), round());
        h.locked = POT - settle::max_payout(STAKE) + 1;
        assert_eq!(
            request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap_err(),
            err(RaiderError::HouseUndercapitalized)
        );
    }

    #[test]
    fn a_pending_open_fills_at_the_first_price_posted_the_full_delay_later() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P - 7, S + D - 1, T), T, S + D - 1).unwrap();
        assert_eq!((r.status, r.entry_raw), (STATUS_PENDING_OPEN, 0));
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + D, T + 1), T + 1, S + D).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        assert_eq!((r.entry_raw, r.entry_expo, r.entry_ts), (P, -8, T + 1));
        assert_eq!(r.deadline_ts, T + 1 + state::MAX_ROUND_SECS);
        assert_eq!(r.banked, -settle::spread_fp(100)); // the entry fill pays its spread
        assert_eq!((r.exit_ts, r.payout, r.outcome), (0, 0, 0));
        assert_eq!(r.exit_raw, S as i64); // the round id stays until settle
        assert_eq!((pl.balance, h.locked), (START - STAKE, settle::max_payout(STAKE)));
    }

    #[test]
    fn a_price_already_posted_at_the_request_never_fills_it() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        for posted in [S - 5, S, S + 1] {
            crank_step(&mut pl, &mut h, &mut r, &snap(P, posted, T), T, S + 1).unwrap();
            assert_eq!(r.status, STATUS_PENDING_OPEN);
        }
    }

    #[test]
    fn an_open_fills_on_the_last_slot_of_its_window() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        let last = S + D + FILL_WINDOW_SLOTS;
        crank_step(&mut pl, &mut h, &mut r, &snap(P, last, T + 2), T + 2, last).unwrap();
        assert_eq!((r.status, r.entry_raw), (STATUS_OPEN, P));
    }

    #[test]
    fn an_open_nobody_filled_in_its_window_unwinds_without_a_price() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        let late = S + D + FILL_WINDOW_SLOTS + 1;
        crank_step(&mut pl, &mut h, &mut r, &snap(P, late, T + 3), T + 3, late).unwrap();
        assert_eq!(r.status, STATUS_IDLE);
        assert_eq!((pl.balance, h.balance, h.locked), (START, POT, 0));
        assert_eq!((r.entry_raw, r.exit_raw, r.payout, r.outcome), (0, 0, 0, 0));
        assert!(!crank_owns(&r, S as i64));
    }

    #[test]
    fn an_action_nobody_filled_in_its_window_is_dropped() {
        let (mut pl, mut h, mut r) = open_round(100);
        let before = (r.dir, r.lev, r.entry_raw, r.entry_ts, r.banked, r.deadline_ts);
        let req_slot = S + 40;
        request_action(&mut r, Action::Close, req_slot).unwrap();
        let late = req_slot + D + FILL_WINDOW_SLOTS + 1;
        crank_step(&mut pl, &mut h, &mut r, &snap(P + P / 1000, late, T + 5), T + 5, late).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        assert_eq!((r.dir, r.lev, r.entry_raw, r.entry_ts, r.banked, r.deadline_ts), before);
        assert_eq!((r.exit_ts, r.payout, r.outcome), (0, 0, 0));
        assert_eq!((pl.balance, h.locked), (START - STAKE, settle::max_payout(STAKE)));
    }

    #[test]
    fn a_highway_fill_marks_the_round_open_ended_from_the_fill_slot() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, state::HIGHWAY_DURATION_SENTINEL), T, S).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + D, T + 1), T + 1, S + D).unwrap();
        assert_eq!(r.deadline_ts, -((S + D) as i64));
    }

    #[test]
    fn a_non_positive_fill_price_waits() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(0, S + D, T), T, S + D).unwrap();
        assert_eq!(r.status, STATUS_PENDING_OPEN);
    }

    #[test]
    fn actions_are_requested_only_on_an_open_round() {
        for (status, want) in [
            (STATUS_IDLE, RaiderError::NoOpenRound),
            (STATUS_SETTLED, RaiderError::NoOpenRound),
            (STATUS_PENDING_OPEN, RaiderError::ActionPending),
            (STATUS_PENDING_ACTION, RaiderError::ActionPending),
        ] {
            let mut r = round();
            r.status = status;
            assert_eq!(request_action(&mut r, Action::Close, S).unwrap_err(), err(want));
        }
        let (_, _, mut r) = open_round(100);
        request_action(&mut r, Action::Lever(250), S + 40).unwrap();
        assert_eq!(r.status, STATUS_PENDING_ACTION);
        assert_eq!(r.exit_ts, (S + 40) as i64);
        assert_eq!((r.outcome, r.payout), Action::Lever(250).encode());
        assert_eq!(r.lev, 100); // nothing applied yet
    }

    #[test]
    fn a_close_settles_at_the_fill_price_not_the_request_price() {
        let (mut pl, mut h, mut r) = open_round(100);
        let req_slot = S + 40;
        request_action(&mut r, Action::Close, req_slot).unwrap();
        // the price at the request (P + 0.1%) is never used
        crank_step(&mut pl, &mut h, &mut r, &snap(P + P / 1000, req_slot + D - 1, T + 3), T + 3, req_slot + D - 1).unwrap();
        assert_eq!(r.status, STATUS_PENDING_ACTION);
        let fill = P + P / 2000;
        crank_step(&mut pl, &mut h, &mut r, &snap(fill, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        // entry and exit fill each pay the spread on the 100x notional
        let (outcome, payout) = settle::settle(-2 * settle::spread_fp(100), 1, 100, STAKE, P, fill, settle::LIQ_FP, 0);
        assert_eq!(r.status, STATUS_SETTLED);
        assert_eq!((r.exit_raw, r.exit_ts, r.payout, r.outcome), (fill, T + 4, payout, outcome.code()));
        assert_eq!(pl.balance, START - STAKE + payout);
        assert_eq!(h.balance, POT + STAKE - payout);
        assert_eq!(h.locked, 0);
    }

    #[test]
    fn a_flip_reanchors_at_the_fill_price() {
        let (mut pl, mut h, mut r) = open_round(100);
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(-1), req_slot).unwrap();
        let fill = P + P / 2000;
        crank_step(&mut pl, &mut h, &mut r, &snap(fill, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        assert_eq!((r.dir, r.entry_raw, r.entry_ts), (-1, fill, T + 4));
        // long 100x to short 100x moves 200x of notional
        assert_eq!(r.banked, settle::rebank_fp(-settle::spread_fp(100), 1, 100, P, fill) - settle::spread_fp(200));
        assert_eq!((r.exit_ts, r.payout, r.outcome), (0, 0, 0));
        assert_eq!(r.exit_raw, S as i64);
        assert_eq!((pl.balance, h.locked), (START - STAKE, settle::max_payout(STAKE)));
    }

    #[test]
    fn a_lever_reanchors_at_the_fill_price() {
        let (mut pl, mut h, mut r) = open_round(100);
        let req_slot = S + 40;
        request_action(&mut r, Action::Lever(300), req_slot).unwrap();
        let fill = P - P / 5000;
        crank_step(&mut pl, &mut h, &mut r, &snap(fill, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        assert_eq!((r.lev, r.dir, r.entry_raw), (300, 1, fill));
        assert_eq!(r.banked, settle::rebank_fp(-settle::spread_fp(100), 1, 100, P, fill) - settle::spread_fp(200));
    }

    #[test]
    fn a_lever_down_pays_the_spread_on_the_notional_it_drops() {
        let (mut pl, mut h, mut r) = open_round(300);
        let req_slot = S + 40;
        request_action(&mut r, Action::Lever(100), req_slot).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!(r.lev, 100);
        assert_eq!(r.banked, -settle::spread_fp(300) - settle::spread_fp(200));
    }

    #[test]
    fn a_same_side_flip_moves_no_notional_and_pays_nothing() {
        let (mut pl, mut h, mut r) = open_round(100);
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(1), req_slot).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!((r.status, r.dir), (STATUS_OPEN, 1));
        assert_eq!(r.banked, -settle::spread_fp(100));
    }

    #[test]
    fn a_flip_whose_spread_crosses_the_floor_liquidates_at_the_fill() {
        let (mut pl, mut h, mut r) = open_round(1000);
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(-1), req_slot).unwrap();
        // -0.077% at 1000x after the 2% entry spread: equity 0.21, just above the floor.
        // The flip's 4% spread (2000x of notional) takes it to 0.17.
        let fill = P - P * 77 / 100_000;
        crank_step(&mut pl, &mut h, &mut r, &snap(fill, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!(r.status, STATUS_SETTLED);
        assert_eq!(r.outcome, settle::Outcome::Liq.code());
        assert_eq!(h.locked, 0);
    }

    #[test]
    fn a_flip_filled_inside_a_grace_breach_settles_at_the_mark() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        let q = OpenRequest { grace: 2, ..req(1, 1000, 0) };
        request_open(&mut pl, &mut h, &mut r, &q, T, S).unwrap();
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + D, T + 1), T + 1, S + D).unwrap();
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(-1), req_slot).unwrap();
        // -0.09% at 1000x: equity 0.10, under the 0.20 floor, inside the grace window
        let fill = P - P * 9 / 10_000;
        crank_step(&mut pl, &mut h, &mut r, &snap(fill, req_slot + D, T + 4), T + 4, req_slot + D).unwrap();
        assert_eq!(r.status, STATUS_SETTLED);
        assert_eq!(r.outcome, settle::Outcome::Liq.code());
    }

    #[test]
    fn terminals_still_fire_while_an_action_waits() {
        let (mut pl, mut h, mut r) = open_round(1000);
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(-1), req_slot).unwrap();
        let crash = P - P / 500; // -0.2% at 1000x: wiped
        crank_step(&mut pl, &mut h, &mut r, &snap(crash, req_slot + 1, T + 3), T + 3, req_slot + 1).unwrap();
        assert_eq!(r.status, STATUS_SETTLED);
        assert_eq!(r.outcome, settle::Outcome::Liq.code());
        assert_eq!(r.dir, 1); // the flip never applied
    }

    #[test]
    fn the_time_cap_settles_an_open_round() {
        let (mut pl, mut h, mut r) = open_round(100);
        let end = r.deadline_ts;
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + 2000, end), end, S + 2000).unwrap();
        assert_eq!(r.status, STATUS_SETTLED);
        assert_eq!(r.outcome, settle::Outcome::Time.code());
    }

    #[test]
    fn a_step_on_an_idle_or_settled_round_does_nothing() {
        for status in [STATUS_IDLE, STATUS_SETTLED] {
            let (mut pl, mut h, mut r) = (player(), house(), round());
            r.status = status;
            crank_step(&mut pl, &mut h, &mut r, &snap(P, S, T), T, S).unwrap();
            assert_eq!((r.status, pl.balance, h.balance, h.locked), (status, START, POT, 0));
        }
    }

    #[test]
    fn a_stuck_open_unwinds_to_exactly_where_it_started() {
        let (mut pl, mut h, mut r) = (player(), house(), round());
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T, S).unwrap();
        assert_eq!(
            cancel_pending(&mut pl, &mut h, &mut r, T + 9, S + PENDING_TIMEOUT_SLOTS - 1).unwrap_err(),
            err(RaiderError::NotYetExpired)
        );
        cancel_pending(&mut pl, &mut h, &mut r, T + 10, S + PENDING_TIMEOUT_SLOTS).unwrap();
        assert_eq!((pl.balance, h.balance, h.locked), (START, POT, 0));
        assert_eq!(r.status, STATUS_IDLE);
        assert_eq!((r.exit_raw, r.exit_ts, r.payout, r.outcome), (0, T + 10, 0, 0));
        assert!(!crank_owns(&r, S as i64));
        // and the seat can open again
        request_open(&mut pl, &mut h, &mut r, &req(1, 100, 0), T + 11, S + 300).unwrap();
        assert_eq!(r.exit_raw, (S + 300) as i64);
    }

    #[test]
    fn a_stuck_action_unwinds_back_to_the_open_position() {
        let (mut pl, mut h, mut r) = open_round(100);
        let before = (r.dir, r.lev, r.entry_raw, r.entry_ts, r.banked, r.deadline_ts);
        let req_slot = S + 40;
        request_action(&mut r, Action::Flip(-1), req_slot).unwrap();
        cancel_pending(&mut pl, &mut h, &mut r, T + 12, req_slot + PENDING_TIMEOUT_SLOTS).unwrap();
        assert_eq!(r.status, STATUS_OPEN);
        assert_eq!((r.dir, r.lev, r.entry_raw, r.entry_ts, r.banked, r.deadline_ts), before);
        assert_eq!((r.exit_ts, r.payout, r.outcome), (0, 0, 0));
        assert!(crank_owns(&r, S as i64));
        assert_eq!((pl.balance, h.locked), (START - STAKE, settle::max_payout(STAKE)));
    }

    #[test]
    fn cancel_needs_something_pending() {
        for status in [STATUS_IDLE, STATUS_OPEN, STATUS_SETTLED] {
            let (mut pl, mut h, mut r) = (player(), house(), round());
            r.status = status;
            assert_eq!(
                cancel_pending(&mut pl, &mut h, &mut r, T, S + 10_000).unwrap_err(),
                err(RaiderError::NothingPending)
            );
        }
    }

    #[test]
    fn the_crank_only_owns_its_own_live_round() {
        let (mut pl, mut h, mut r) = open_round(100);
        assert!(crank_owns(&r, S as i64));
        assert!(!crank_owns(&r, S as i64 + 1));
        request_action(&mut r, Action::Close, S + 40).unwrap();
        assert!(crank_owns(&r, S as i64));
        crank_step(&mut pl, &mut h, &mut r, &snap(P, S + 40 + D, T + 4), T + 4, S + 40 + D).unwrap();
        assert!(!crank_owns(&r, S as i64));
    }

    #[test]
    fn force_close_waits_past_the_deadline_and_needs_a_position() {
        let end = T + 60;
        assert!(!force_close_allowed(STATUS_OPEN, end, end));
        assert!(!force_close_allowed(STATUS_OPEN, end, end + FORCE_CLOSE_GRACE_SECS - 1));
        assert!(force_close_allowed(STATUS_OPEN, end, end + FORCE_CLOSE_GRACE_SECS));
        assert!(force_close_allowed(STATUS_PENDING_ACTION, end, end + FORCE_CLOSE_GRACE_SECS));
        assert!(!force_close_allowed(STATUS_PENDING_OPEN, end, end + 999));
        assert!(!force_close_allowed(STATUS_SETTLED, end, end + 999));
        assert!(!force_close_allowed(STATUS_OPEN, -42, i64::MAX / 2)); // Highway never
    }

    #[test]
    fn settle_refuses_a_round_without_a_position() {
        for status in [STATUS_IDLE, STATUS_PENDING_OPEN, STATUS_SETTLED] {
            let (mut pl, mut h, mut r) = (player(), house(), round());
            r.status = status;
            assert_eq!(
                settle_round(&mut pl, &mut h, &mut r, &snap(P, S, T), T).unwrap_err(),
                err(RaiderError::NoOpenRound)
            );
        }
    }
}
