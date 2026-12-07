// house.rs — pure pot<->till arithmetic for the single-pot / per-session-till house
// sharding model. Like settle.rs, this is pure integer math with NO Anchor types so
// the conservation invariants are unit-testable in isolation. The `slice_from_pot`
// and `sweep_till` instruction handlers in lib.rs are thin wrappers over these.
//
// Model: ONE master pot PDA `[HOUSE_SEED, mint]` (never delegated) holds the bankroll.
// Each active session carves a till PDA `[HOUSE_SEED, mint, owner]` off the master for
// the duration of its ER session, then sweeps it back. `master.balance + till.balance`
// is invariant across slice and sweep — value only ever moves between the pot and a
// till, never in or out. Only `fund_house` (adds capital) and the admin-only
// `withdraw_house` (takes free capital, see `withdraw`) change the master's total.

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum HouseMathError {
    Overflow,
    Undercapitalized,
    /// The requested slice exceeds the program's per-session ceiling `max_slice` (FIX 2):
    /// one caller may reserve at most one worst-case round's payout off the shared pot.
    SliceTooLarge,
}

/// Session start: fold any leftover ALREADY in the till back into the master first
/// (self-healing — covers a skipped end-sweep or a delegate that failed after a prior
/// slice, so re-slicing never double-spends), then carve `slice` off the combined pot
/// into the till. `max_slice` is the caller-supplied ceiling; the instruction passes the
/// program constant for one worst-case max-stake payout (FIX 2), so no caller can strand
/// the whole bankroll. Returns (new_master_balance, new_till_balance). Errors with
/// `SliceTooLarge` when the requested slice exceeds `max_slice` (checked against the
/// request, NOT the reclaimed pot — an oversized carve is rejected even when the pot could
/// cover it), or `Undercapitalized` when the combined pot can't cover the slice (the
/// operator's "bankroll under threshold → not playable" rule).
pub fn reclaim_and_slice(
    master_balance: u64,
    till_balance: u64,
    slice: u64,
    max_slice: u64,
) -> core::result::Result<(u64, u64), HouseMathError> {
    // FIX 2: reject an over-ceiling carve BEFORE touching the pot — the cap bounds the
    // requested slice, not the reclaimed balance, so an oversized slice is refused even
    // when the pot could cover it. This is what stops one caller reserving the whole pot.
    if slice > max_slice {
        return Err(HouseMathError::SliceTooLarge);
    }
    let pot = master_balance
        .checked_add(till_balance)
        .ok_or(HouseMathError::Overflow)?;
    if pot < slice {
        return Err(HouseMathError::Undercapitalized);
    }
    Ok((pot - slice, slice))
}

/// Session end: return the whole till balance to the master. Returns the new master
/// balance; the caller zeroes the till. Conserves master + till.
pub fn sweep(master_balance: u64, till_balance: u64) -> core::result::Result<u64, HouseMathError> {
    master_balance
        .checked_add(till_balance)
        .ok_or(HouseMathError::Overflow)
}

/// Admin withdraw (`withdraw_house`): take `amount` of FREE capital (balance - locked)
/// out of the master pot. Returns the new master balance. Errors with `Undercapitalized`
/// when `amount` is more than the free part, so a reserved (locked) payout never leaves.
pub fn withdraw(
    master_balance: u64,
    master_locked: u64,
    amount: u64,
) -> core::result::Result<u64, HouseMathError> {
    let free = master_balance.saturating_sub(master_locked);
    if amount > free {
        return Err(HouseMathError::Undercapitalized);
    }
    master_balance
        .checked_sub(amount)
        .ok_or(HouseMathError::Overflow)
}

/// A seat whose session sat this long with no open round can be handed back by anyone
/// (`release_idle`). Longer than the client's own 90 s give-back, so it only catches
/// players who are gone (a closed tab never ends its own session).
pub const IDLE_RELEASE_SECS: i64 = 180;

/// Whether a third party may release a session's seat: no open round (`status != 1`),
/// nothing locked in the till, and the round's last open/flip/lever (`entry_ts`) or settle
/// (`exit_ts`) at least IDLE_RELEASE_SECS before `now`. A round that never played (both 0)
/// counts as idle, so a session abandoned before its first round can't hold a seat forever.
/// The Round carries no seat-start time, so a session delegated moments ago also passes:
/// clients in line wait IDLE_RELEASE_SECS from the delegation record's slot before releasing.
pub fn seat_idle(status: u8, locked: u64, entry_ts: i64, exit_ts: i64, now: i64) -> bool {
    if crate::pending::is_live(status) || locked != 0 {
        return false;
    }
    let last = entry_ts.max(exit_ts);
    now.saturating_sub(last) >= IDLE_RELEASE_SECS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seat_idle_only_after_the_window_with_nothing_open() {
        let t = 1_700_000_000;
        // settled 180 s ago, nothing locked -> releasable
        assert!(seat_idle(2, 0, t - 300, t - IDLE_RELEASE_SECS, t));
        // one second short of the window -> not yet
        assert!(!seat_idle(2, 0, t - 300, t - IDLE_RELEASE_SECS + 1, t));
        // an open round is never released, however old
        assert!(!seat_idle(1, 0, t - 10_000, 0, t));
        // something locked in the till -> not released
        assert!(!seat_idle(2, 5, t - 10_000, t - 10_000, t));
        // a round that never played (abandoned before its first round) -> releasable
        assert!(seat_idle(0, 0, 0, 0, t));
        // a recent flip/lever (entry_ts) counts as activity even with an older settle
        assert!(!seat_idle(2, 0, t - 10, t - 10_000, t));
    }

    #[test]
    fn a_pending_round_is_never_released() {
        let t = 1_700_000_000;
        // pending open (3) and pending action (4) hold a position or a stake, however old
        assert!(!seat_idle(crate::pending::STATUS_PENDING_OPEN, 0, t - 10_000, 0, t));
        assert!(!seat_idle(crate::pending::STATUS_PENDING_ACTION, 0, t - 10_000, 0, t));
    }

    // A cap comfortably above the 237_500_000 test slice, so these pre-existing vectors
    // exercise the carve/reclaim/undercap paths without tripping the FIX-2 ceiling.
    const CAP: u64 = 300_000_000;

    #[test]
    fn slice_carves_off_master_and_conserves() {
        // master ~10 SOL of base units (10_000_000_000 lamports), no leftover,
        // slice a min-bet (0.01 SOL) worst case = 237_500_000.
        let (m, t) = reclaim_and_slice(10_000_000_000, 0, 237_500_000, CAP).unwrap();
        assert_eq!(m, 9_762_500_000);
        assert_eq!(t, 237_500_000);
        assert_eq!(m + t, 10_000_000_000); // conserved
    }

    #[test]
    fn slice_reclaims_leftover_before_carving() {
        // till still holds 300_000_000 from a skipped sweep; master 9_700_000_000.
        // combined 10_000_000_000; re-slice 237_500_000 → leftover folded back, not
        // double-spent: master 9_762_500_000, till 237_500_000. Leftover-reclaim is
        // unaffected by the cap (the cap bounds the SLICE, not the reclaimed pot).
        let (m, t) = reclaim_and_slice(9_700_000_000, 300_000_000, 237_500_000, CAP).unwrap();
        assert_eq!(m, 9_762_500_000);
        assert_eq!(t, 237_500_000);
        assert_eq!(m + t, 10_000_000_000);
    }

    #[test]
    fn slice_rejects_when_pot_cannot_cover() {
        // master + till = 200_000_000 < slice 237_500_000 → undercapitalized (cap clears).
        assert_eq!(
            reclaim_and_slice(150_000_000, 50_000_000, 237_500_000, CAP),
            Err(HouseMathError::Undercapitalized)
        );
    }

    // FIX 2: a slice EXACTLY at the ceiling succeeds and still conserves.
    #[test]
    fn slice_at_cap_succeeds_and_conserves() {
        let (m, t) = reclaim_and_slice(10_000_000_000, 0, CAP, CAP).unwrap();
        assert_eq!(t, CAP);
        assert_eq!(m + t, 10_000_000_000); // conserved
    }

    // FIX 2: a slice ONE base unit over the ceiling is rejected, EVEN THOUGH the pot could
    // easily cover it — this is the whole point, a caller cannot carve the entire bankroll.
    #[test]
    fn slice_above_cap_is_rejected() {
        assert_eq!(
            reclaim_and_slice(10_000_000_000, 0, CAP + 1, CAP),
            Err(HouseMathError::SliceTooLarge)
        );
        // The extreme case the vuln relied on: slicing the whole 10-SOL pot is now refused.
        assert_eq!(
            reclaim_and_slice(10_000_000_000, 0, 10_000_000_000, CAP),
            Err(HouseMathError::SliceTooLarge)
        );
    }

    #[test]
    fn sweep_returns_whole_till_to_master() {
        // session ended with till = slice + house winnings (237.5M + 12.5M).
        assert_eq!(sweep(9_762_500_000, 250_000_000).unwrap(), 10_012_500_000);
    }

    #[test]
    fn sweep_after_player_win_returns_less() {
        // house lost 40M over the session: till = 197.5M. master back to 9_960_000_000.
        assert_eq!(sweep(9_762_500_000, 197_500_000).unwrap(), 9_960_000_000);
    }

    #[test]
    fn withdraw_takes_free_capital() {
        assert_eq!(withdraw(1_000_000_000, 0, 400_000_000).unwrap(), 600_000_000);
        // the whole free balance may leave
        assert_eq!(withdraw(1_000_000_000, 0, 1_000_000_000).unwrap(), 0);
        // zero is a no-op
        assert_eq!(withdraw(1_000_000_000, 0, 0).unwrap(), 1_000_000_000);
    }

    #[test]
    fn withdraw_never_touches_locked_capital() {
        // balance 1000, locked 300 -> free 700: 700 ok, 701 refused.
        assert_eq!(withdraw(1_000, 300, 700).unwrap(), 300);
        assert_eq!(withdraw(1_000, 300, 701), Err(HouseMathError::Undercapitalized));
    }

    #[test]
    fn withdraw_refuses_more_than_balance() {
        assert_eq!(withdraw(500, 0, 501), Err(HouseMathError::Undercapitalized));
        // locked above balance (never expected) -> nothing is free
        assert_eq!(withdraw(500, 600, 1), Err(HouseMathError::Undercapitalized));
    }
}
