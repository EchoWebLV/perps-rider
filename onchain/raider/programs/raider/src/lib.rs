use anchor_lang::prelude::*;
use anchor_lang::solana_program::bpf_loader_upgradeable;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use ephemeral_rollups_sdk::anchor::{commit, delegate};
use ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID;
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use magicblock_magic_program_api::args::ScheduleTaskArgs;
use magicblock_magic_program_api::instruction::MagicBlockInstruction;
// Lightweight commit+undelegate CPI (the v0 free function) instead of the
// MagicIntentBundleBuilder: the builder drags in the intent/crypto machinery
// (~+70KB of [u128;512] confidential-transfer weight) we don't use, which pushed
// the .so past the available deploy-buffer SOL. This free function does the same
// schedule-commit-and-undelegate CPI on the three PDAs.
use ephemeral_rollups_sdk::ephem::commit_and_undelegate_accounts;

// Mainnet build: `cargo build-sbf --manifest-path programs/raider/Cargo.toml --features mainnet`. Never a plain
// `anchor build`: Anchor 1.x rewrites both IDs to the keypair in target/deploy. Use --ignore-keys.
#[cfg(feature = "mainnet")]
declare_id!("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU");
#[cfg(not(feature = "mainnet"))]
declare_id!("FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv");

pub mod flow;
pub mod house;
pub mod pending;
pub mod price;
pub mod settle;
pub mod state;

use state::{FeedRegistry, HouseBalance, PlayerBalance, Round};
use state::{FEEDS_SEED, HOUSE_SEED, PLAYER_SEED, ROUND_SEED, VAULT_SEED};

// ===========================================================================
// PROVEN PLUMBING PATTERN — Task 2 (two-account co-delegation), GREEN on devnet
// ---------------------------------------------------------------------------
// Two independently-seeded PDAs were co-delegated to the same MagicBlock ER,
// mutated together in ONE in-rollup instruction, and committed + undelegated
// ATOMICALLY so both updated values landed on L1 (sum conserved). This is the
// player<->house value-movement topology every downstream task depends on.
// The throwaway counter PDAs were removed per the plan; the pattern below is
// the reference for Tasks 6 (delegate_session) / 8 (close) / 10 (commit).
//
//   use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
//   use ephemeral_rollups_sdk::cpi::DelegateConfig;
//   use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
//
//   // Program module is annotated `#[ephemeral]` (before `#[program]`).
//
//   // Co-delegate N PDAs in ONE instruction. The `#[delegate]` macro generates
//   // one `delegate_<field>` method per field tagged `del` and injects the
//   // shared owner_program / delegation_program / system_program plus per-field
//   // buffer / delegation_record / delegation_metadata accounts:
//   pub fn delegate_session(ctx: Context<DelegateSession>) -> Result<()> {
//       let validator = ctx.remaining_accounts.first().map(|a| a.key());
//       ctx.accounts.delegate_player(&ctx.accounts.payer, &[PLAYER_SEED, ..],
//           DelegateConfig { validator, ..Default::default() })?;
//       ctx.accounts.delegate_house(&ctx.accounts.payer, &[HOUSE_SEED, ..],
//           DelegateConfig { validator, ..Default::default() })?;
//       // ...delegate_round(...) etc.
//       Ok(())
//   }
//   #[delegate] #[derive(Accounts)]
//   pub struct DelegateSession<'info> {
//       #[account(mut)] pub payer: Signer<'info>,
//       /// CHECK: delegated PDA
//       #[account(mut, del, seeds = [PLAYER_SEED, ..], bump)] pub player: AccountInfo<'info>,
//       /// CHECK: delegated PDA
//       #[account(mut, del, seeds = [HOUSE_SEED, ..],  bump)] pub house:  AccountInfo<'info>,
//   }
//
//   // Mutate the delegated PDAs together inside the ER in one instruction
//   // (normal `#[account(mut, seeds=..)]` Account<'info, T>), then commit +
//   // undelegate them ATOMICALLY via the bundle builder (`#[commit]` context
//   // injects magic_context / magic_program):
//   pub fn commit_and_undelegate(ctx: Context<SessionCommit>) -> Result<()> {
//       MagicIntentBundleBuilder::new(
//           ctx.accounts.payer.to_account_info(),
//           ctx.accounts.magic_context.to_account_info(),
//           ctx.accounts.magic_program.to_account_info(),
//       )
//       .commit_and_undelegate(&[
//           ctx.accounts.player.to_account_info(),
//           ctx.accounts.house.to_account_info(),
//           // ...round, etc.
//       ])
//       .build_and_invoke()?;
//       Ok(())
//   }
//
// TS driver: two AnchorProviders (base devnet + https://devnet.magicblock.app);
// pass the validator (MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57) as a single
// remaining account on delegate; poll owner -> DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh.
// (Driver kept at tests/codeleg.ts as the executable proof.)
// ===========================================================================

#[ephemeral_rollups_sdk::anchor::ephemeral]
#[program]
pub mod raider {
    use super::*;

    // ---- Task 4: house init -------------------------------------------------

    /// Create the shared HouseBalance ledger PDA + the program-owned vault token
    /// account (ATA of the `[b"vault", mint]` authority PDA) that custodies real USDC.
    pub fn init_house(ctx: Context<InitHouse>) -> Result<()> {
        let h = &mut ctx.accounts.house;
        h.authority = ctx.accounts.authority.key();
        h.mint = ctx.accounts.mint.key();
        h.balance = 0;
        h.locked = 0;
        h.bump = ctx.bumps.house;
        Ok(())
    }

    // ---- Multi-asset: feed registry (admin, L1) -----------------------------

    /// Create the singleton feed registry. The signer becomes the admin authority.
    pub fn init_feed_registry(ctx: Context<InitFeedRegistry>) -> Result<()> {
        let r = &mut ctx.accounts.registry;
        r.authority = ctx.accounts.authority.key();
        r.feeds = Default::default();
        r.bump = ctx.bumps.registry;
        Ok(())
    }

    /// Register (or update/disable) the feed for an asset slot. Admin-only.
    pub fn set_feed(
        ctx: Context<SetFeed>,
        asset: u8,
        feed: Pubkey,
        feed_id: [u8; 32],
        enabled: bool,
    ) -> Result<()> {
        require!((asset as usize) < state::MAX_ASSETS, RaiderError::UnknownAsset);
        let r = &mut ctx.accounts.registry;
        r.feeds[asset as usize] = state::FeedEntry { feed, feed_id, enabled };
        Ok(())
    }

    // ---- Task 5: deposit / withdraw ----------------------------------------

    /// Deposit real USDC: transfer `amount` from the owner's ATA into the vault,
    /// then credit the owner's play balance. Non-custodial: funds only ever move
    /// owner -> vault here, and back out via owner-only `withdraw`.
    pub fn buy_in(ctx: Context<BuyIn>, amount: u64) -> Result<()> {
        // Real USDC owner -> vault, authorised by the owner's own signature.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.owner_token.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
        )?;

        let player = &mut ctx.accounts.player;
        // first-init fields (init_if_needed leaves them zeroed on first use)
        player.owner = ctx.accounts.owner.key();
        player.mint = ctx.accounts.mint.key();
        player.bump = ctx.bumps.player;
        player.balance = player
            .balance
            .checked_add(amount)
            .ok_or(RaiderError::MathOverflow)?;
        Ok(())
    }

    /// Owner-only withdraw of play balance back to real USDC.
    ///
    /// NON-CUSTODIAL INVARIANT: `player` is re-derived from the SIGNER's pubkey
    /// (seeds `[b"player", owner, mint]`), so a non-owner signing this instruction
    /// derives a DIFFERENT PDA than the victim's and the `seeds`/`has_one` Anchor
    /// constraints reject the call. The explicit `require_keys_eq!` is belt-and-braces.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        let player = &mut ctx.accounts.player;
        require_keys_eq!(
            player.owner,
            ctx.accounts.owner.key(),
            RaiderError::NotOwner
        );
        require!(
            player.balance >= amount,
            RaiderError::InsufficientPlayerBalance
        );
        player.balance -= amount;

        let mint = ctx.accounts.mint.key();
        let seeds: &[&[u8]] = &[VAULT_SEED, mint.as_ref(), &[ctx.bumps.vault_authority]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault_token.to_account_info(),
                    to: ctx.accounts.owner_token.to_account_info(),
                    authority: ctx.accounts.vault_authority.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }

    // ---- Task 6: round init + co-delegation --------------------------------

    /// Create the per-player Round PDA `[b"round", owner]` in the idle state so it
    /// can be co-delegated to the ER alongside Player + House before `open`.
    pub fn init_round(ctx: Context<InitRound>) -> Result<()> {
        let r = &mut ctx.accounts.round;
        r.owner = ctx.accounts.owner.key();
        r.dir = 0;
        r.lev = 0;
        r.stake = 0;
        r.entry_raw = 0;
        r.entry_expo = 0;
        r.entry_ts = 0;
        r.banked = 0;
        r.max_payout = 0;
        r.deadline_ts = 0;
        r.liq_fp = 0; // set at open (clamped to [MIN_LIQ_FP, LIQ_FP]); never read while idle
        r.grace_secs = 0; // Skull grace window; set at open (0 = none)
        r.sl_fp = 0; // Pink Rod stop-loss; set at open (0 = unset)
        r.tp_fp = 0; // Pink Rod take-profit; set at open (0 = unset)
        r.refund_fp = 0; // Flintstone airbag; set at open (0 = none)
        r.status = 0; // idle
        r.bump = ctx.bumps.round;
        r.liq_breach_ts = 0; // Skull grace runtime record; written by the tick
        Ok(())
    }

    /// Co-delegate Player + House + Round to the MagicBlock ER in one instruction.
    /// The validator is passed as the single remaining account (Task-2 proven).
    pub fn delegate_session(ctx: Context<DelegateSession>) -> Result<()> {
        let owner = ctx.accounts.payer.key();
        let mint = ctx.accounts.mint.key();
        let validator = ctx.remaining_accounts.first().map(|a| a.key());

        ctx.accounts.delegate_player(
            &ctx.accounts.payer,
            &[PLAYER_SEED, owner.as_ref(), mint.as_ref()],
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        ctx.accounts.delegate_house(
            &ctx.accounts.payer,
            &[HOUSE_SEED, mint.as_ref(), owner.as_ref()],
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        ctx.accounts.delegate_round(
            &ctx.accounts.payer,
            &[ROUND_SEED, owner.as_ref()],
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        Ok(())
    }

    // ---- Task 7: fund the house bankroll (L1, pre-delegation) ---------------

    /// Add real USDC capital to the house bankroll. Transfers `amount` from the
    /// funder's ATA into the same program-owned vault `buy_in` uses, then credits
    /// `house.balance`. Permissionless: adding capital is benign (it only ever
    /// increases the house's free balance, never moves value out).
    ///
    /// MUST run on L1 BEFORE `delegate_session` — once the HouseBalance PDA is
    /// delegated to the ER, L1 can no longer mutate it. Without this, `open`
    /// always rejects with `HouseUndercapitalized` (init_house leaves balance=0).
    pub fn fund_house(ctx: Context<FundHouse>, amount: u64) -> Result<()> {
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.funder_token.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.funder.to_account_info(),
                },
            ),
            amount,
        )?;
        let house = &mut ctx.accounts.house;
        house.balance = house
            .balance
            .checked_add(amount)
            .ok_or(RaiderError::MathOverflow)?;
        Ok(())
    }

    // ---- House sharding: carve a per-session till off the master pot (L1) -------

    /// Session start (L1, BEFORE delegate_session): carve one worst-case payout
    /// (`slice = max_payout(selected_stake)`, computed by the client) off the master
    /// bankroll `[house, mint]` into this player's per-session till
    /// `[house, mint, owner]`, so the delegated round settles against a till that can
    /// always cover its own payout. The till is then co-delegated to the ER alongside
    /// Player + Round (NOT the master). Self-healing: any leftover already in the till
    /// (a skipped end-sweep, or a delegate that failed after a prior slice) is folded
    /// back into the master first, so re-slicing never double-spends. Rejects with
    /// HouseUndercapitalized when the pot can't cover the slice (the operator's
    /// "bankroll under threshold → not playable" rule, enforced on-chain).
    pub fn slice_from_pot(ctx: Context<SliceFromPot>, slice: u64) -> Result<()> {
        // A till mid-open (locked > 0, e.g. an abandoned round committed to L1) must be
        // force_closed before it can be re-sliced — otherwise reclaiming its balance
        // would strand the open round's lock. Clean tills (settled or fresh) have locked == 0.
        require!(ctx.accounts.till.locked == 0, RaiderError::RoundAlreadyOpen);

        // Keep the anti-DoS ceiling without changing the deployed HouseBalance ABI. USDC: a
        // session reserves at most USDC_TILL_ROUNDS worst-case $10 payouts; any other mint
        // keeps one worst-case MAX_STAKE payout (settle::max_slice).
        let cap = settle::max_slice(&ctx.accounts.mint.key());

        let (new_master, new_till) = house::reclaim_and_slice(
            ctx.accounts.master.balance,
            ctx.accounts.till.balance,
            slice,
            cap,
        )
        .map_err(|e| match e {
            house::HouseMathError::Undercapitalized => RaiderError::HouseUndercapitalized,
            house::HouseMathError::SliceTooLarge => RaiderError::SliceTooLarge,
            house::HouseMathError::Overflow => RaiderError::MathOverflow,
        })?;

        ctx.accounts.master.balance = new_master;

        let master_authority = ctx.accounts.master.authority;
        let mint = ctx.accounts.mint.key();
        let till = &mut ctx.accounts.till;
        // init_if_needed zeroes a fresh till; (re)stamp identity + the carved balance.
        till.authority = master_authority;
        till.mint = mint;
        till.balance = new_till;
        till.locked = 0;
        till.bump = ctx.bumps.till;
        Ok(())
    }

    /// Session end (L1, AFTER undelegate): return this player's till balance to the
    /// master bankroll, so losses fund the next player and the freed slice is available
    /// again (the single-pot / self-smoothing property). PERMISSIONLESS: moving a till's
    /// balance into the master can only consolidate value into the pot, never extract it,
    /// so anyone may call it — the player's own client at session end, or a keeper
    /// reclaiming an abandoned session's slice. The till must be fully settled
    /// (locked == 0) and undelegated (program-owned — a live session's delegated till is
    /// owned by the delegation program and fails the typed-account check here).
    pub fn sweep_till(ctx: Context<SweepTill>) -> Result<()> {
        require!(ctx.accounts.till.locked == 0, RaiderError::RoundAlreadyOpen);
        ctx.accounts.master.balance =
            house::sweep(ctx.accounts.master.balance, ctx.accounts.till.balance)
                .map_err(|_| RaiderError::MathOverflow)?;
        ctx.accounts.till.balance = 0;
        Ok(())
    }

    // ---- Task 7: open a round on the ER -------------------------------------

    /// Request a round inside the ER: debit the player's stake and PRE-LOCK the house's
    /// maximum possible payout now, so the house is provably solvent for this round before
    /// any price moves. No entry price is taken here. The program schedules the round's own
    /// crank (authority = the round PDA, so nobody else can cancel it), and the crank fills
    /// the entry at the first price posted FILL_DELAY_SLOTS after this slot (flow.rs).
    pub fn open(
        ctx: Context<OpenRound>,
        asset: u8,
        dir: i8,
        lev: u32,
        stake: u64,
        dur: i64,
        liq: u32,
        grace: u16,
        sl: u32,
        tp: u32,
        refund: u32,
    ) -> Result<()> {
        require!(
            lev >= settle::RMIN && lev <= settle::RMAX,
            RaiderError::BadLeverage
        );
        require!(dir == 1 || dir == -1, RaiderError::BadLeverage);
        require!((asset as usize) < state::MAX_ASSETS, RaiderError::UnknownAsset);

        // Per-mint stake bounds (USDC: $1–$10; other mints: 1 atom to MAX_STAKE).
        let (min_stake, max_stake) = settle::stake_limits(&ctx.accounts.mint.key());
        require!(stake >= min_stake, RaiderError::StakeTooSmall);
        require!(stake <= max_stake, RaiderError::StakeTooLarge);

        // Registry binds the asset → feed. The passed price_update MUST be the registered,
        // enabled feed for this asset; read_fresh authenticates owner+staleness (a dead feed
        // refuses the open instead of leaving it to time out); the decoded feed_id must match
        // the registered id (defense-in-depth). Its price is never used.
        let entry = ctx.accounts.registry.feeds[asset as usize];
        require!(entry.enabled, RaiderError::UnknownAsset);
        require_keys_eq!(ctx.accounts.price_update.key(), entry.feed, RaiderError::UntrustedFeed);

        let clock = Clock::get()?;
        let now = clock.unix_timestamp;
        let snap = price::read_fresh(&ctx.accounts.price_update, now, clock.slot)?;
        require!(snap.feed_id == entry.feed_id, RaiderError::UntrustedFeed);

        // Phase 1: the signing authority must be the player who owns the balance.
        require_keys_eq!(
            ctx.accounts.player.owner,
            ctx.accounts.player_authority.key(),
            RaiderError::NotOwner
        );

        flow::request_open(
            &mut ctx.accounts.player,
            &mut ctx.accounts.house,
            &mut ctx.accounts.round,
            &flow::OpenRequest {
                feed: ctx.accounts.price_update.key(),
                dir,
                lev,
                stake,
                dur,
                liq,
                grace,
                sl,
                tp,
                refund,
            },
            now,
            clock.slot,
        )?;

        schedule_crank(&ctx, dur, clock.slot)
    }

    // ---- Task 8: close a round on the ER ------------------------------------

    /// Request a cash-out of the open round (owner only). The crank settles it at the first
    /// price posted FILL_DELAY_SLOTS after this slot, never at a price visible now.
    pub fn close(ctx: Context<CloseRound>) -> Result<()> {
        // Phase 1: only the owner closes their own round (force_close below is the
        // permissionless time-bounded variant).
        require_keys_eq!(
            ctx.accounts.player.owner,
            ctx.accounts.player_authority.key(),
            RaiderError::NotOwner
        );
        flow::request_action(&mut ctx.accounts.round, pending::Action::Close, Clock::get()?.slot)
    }

    // ---- Task 9: permissionless time-bounded force_close ---------------------

    /// Liveness backstop: ANY signer can settle a round FORCE_CLOSE_GRACE_SECS past its
    /// `deadline_ts`. It omits the owner check and requires the deadline has elapsed
    /// plus the grace, so the crank's own time settle at the deadline always comes first
    /// and nobody picks the settle moment while the crank runs. A stalled or abandoned
    /// round can still always be unwound, releasing the house lock and crediting the
    /// player: no round can escrow the house's capital forever.
    pub fn force_close(ctx: Context<ForceCloseRound>) -> Result<()> {
        let clock = Clock::get()?;
        let now = clock.unix_timestamp;
        let snap = price::read_fresh(&ctx.accounts.price_update, now, clock.slot)?;

        let round = &ctx.accounts.round;
        require!(pending::has_position(round.status), RaiderError::NoOpenRound);
        require!(
            flow::force_close_allowed(round.status, round.deadline_ts, now),
            RaiderError::NotYetExpired
        );

        flow::settle_round(
            &mut ctx.accounts.player,
            &mut ctx.accounts.house,
            &mut ctx.accounts.round,
            &snap,
            now,
        )
    }

    // ---- Phase 2: permissionless continuous settler (tick) ------------------

    /// Continuous settler and filler. PERMISSIONLESS heartbeat the server keeper calls
    /// every slot as the crank's backstop: fills a due request inside its window, settles
    /// a terminal (liq/cap/time/SL/TP) at the live authenticated price, or no-ops. The
    /// program reads the price and renders the verdict, so the caller can NEVER choose an
    /// outcome, and a request past its window expires without a price (flow::crank_step).
    pub fn tick(ctx: Context<ForceCloseRound>) -> Result<()> {
        // Keep the keeper-path error contract: a `tick` on a round with nothing live
        // errors with NoOpenRound (tests/keeper.ts swallows exactly that).
        require!(pending::is_live(ctx.accounts.round.status), RaiderError::NoOpenRound);
        let clock = Clock::get()?;
        let now = clock.unix_timestamp;
        let snap = price::read_fresh(&ctx.accounts.price_update, now, clock.slot)?;
        flow::crank_step(
            &mut ctx.accounts.player,
            &mut ctx.accounts.house,
            &mut ctx.accounts.round,
            &snap,
            now,
            clock.slot,
        )
    }

    // ---- Task 9: native MagicBlock crank (self-driving tick, zero client tx) ---

    /// The instruction the ER validator runs every CRANK_INTERVAL_MS for the round `open`
    /// scheduled it for. Same step as `tick`, with NO signer (the validator executes it).
    /// It fails with StaleCrank once its round is gone (settled, unwound, or a newer round
    /// on this PDA), so the validator drops the task after 10 failed runs. It NO-OPs on a
    /// stale feed: a dropped crank would leave a live round to the keeper alone.
    pub fn crank(ctx: Context<CrankClose>, round_id: i64) -> Result<()> {
        require!(flow::crank_owns(&ctx.accounts.round, round_id), RaiderError::StaleCrank);
        step_on_feed(ctx.accounts)
    }

    /// The crank instruction tasks armed by the old client call (via the removed
    /// `schedule_tick`). Kept so rounds open at the upgrade keep their crank until they
    /// settle. Same step as `crank`, without the round id.
    pub fn tick_crank(ctx: Context<CrankClose>) -> Result<()> {
        step_on_feed(ctx.accounts)
    }

    /// Unwind a request nobody filled within PENDING_TIMEOUT_SLOTS (crank and keeper both
    /// down). PERMISSIONLESS and price-free: a pending open refunds the stake and frees the
    /// house lock, a pending action leaves the position as it was.
    pub fn cancel_pending(ctx: Context<ForceCloseRound>) -> Result<()> {
        let clock = Clock::get()?;
        flow::cancel_pending(
            &mut ctx.accounts.player,
            &mut ctx.accounts.house,
            &mut ctx.accounts.round,
            clock.unix_timestamp,
            clock.slot,
        )
    }

    // ---- Phase 2: flip direction mid-round ----------------------------------

    /// Request a direction change mid-round (owner only). The crank applies it at the
    /// first due price, terminal-first like before: if that mark liq/caps (or the cap time
    /// has passed), the round SETTLES instead. Otherwise the segment is realized into
    /// `banked`, `entry_raw` re-anchors at the fill and `dir` reverses. A SAME-direction
    /// `new_dir` is a legal re-anchor, matching the off-chain engine's `applyAction`.
    pub fn flip(ctx: Context<CloseRound>, new_dir: i8) -> Result<()> {
        require!(new_dir == 1 || new_dir == -1, RaiderError::BadDirection);
        require_keys_eq!(
            ctx.accounts.player.owner,
            ctx.accounts.player_authority.key(),
            RaiderError::NotOwner
        );
        flow::request_action(&mut ctx.accounts.round, pending::Action::Flip(new_dir), Clock::get()?.slot)
    }

    /// Request a leverage change mid-round (owner only). Same terminal-first fill as
    /// `flip`, re-anchoring at the new leverage. A SAME-leverage `new_lev` is a legal
    /// re-anchor, matching the off-chain engine's `applyAction`.
    pub fn lever(ctx: Context<CloseRound>, new_lev: u32) -> Result<()> {
        require!(
            new_lev >= settle::RMIN && new_lev <= settle::RMAX,
            RaiderError::BadLeverage
        );
        require_keys_eq!(
            ctx.accounts.player.owner,
            ctx.accounts.player_authority.key(),
            RaiderError::NotOwner
        );
        flow::request_action(&mut ctx.accounts.round, pending::Action::Lever(new_lev), Clock::get()?.slot)
    }

    // ---- Task 10: commit + undelegate the session back to L1 ----------------

    /// Commit the final state of all three co-delegated PDAs (Player, House,
    /// Round) and undelegate them back to L1 atomically. After this lands, the
    /// settled balances are durable on devnet base layer and `withdraw` can pull
    /// real USDC against the player's restored on-L1 play balance.
    pub fn commit_and_undelegate(ctx: Context<SessionCommit>) -> Result<()> {
        // FIX 1: session teardown is OWNER-ONLY. `payer` is an unconstrained Signer and the
        // SessionCommit context re-derives player/house/round from `player.owner` (the stored
        // value), NOT from the signer — so without this gate ANY wallet could undelegate a
        // victim's live (status==1, locked>0) round back to L1, wedging their in-flight
        // session and stranding the locked house capital. This mirrors `close` (owner-only)
        // vs `force_close` (the permissionless liveness path); there is deliberately NO
        // permissionless teardown here (see report note on a possible keeper path).
        require_keys_eq!(
            ctx.accounts.payer.key(),
            ctx.accounts.player.owner,
            RaiderError::NotOwner
        );
        // A live round stays on the ER until it settles: frozen on L1 it would stop its
        // crank, and a later re-delegation would fill or close it at a price of its owner's
        // choosing.
        require!(!pending::is_live(ctx.accounts.round.status), RaiderError::RoundAlreadyOpen);
        let payer = ctx.accounts.payer.to_account_info();
        let magic_context = ctx.accounts.magic_context.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();
        let player_ai = ctx.accounts.player.to_account_info();
        let house_ai = ctx.accounts.house.to_account_info();
        let round_ai = ctx.accounts.round.to_account_info();

        // None for magic_fee_vault: our payer is the session signer, NOT a
        // delegated ephemeral balance account, so no commit-fee collection is
        // needed (per the v0 doc comment, None is valid in that case).
        commit_and_undelegate_accounts(
            &payer,
            vec![&player_ai, &house_ai, &round_ai],
            &magic_context,
            &magic_program,
            None,
        )?;
        Ok(())
    }

    /// Hand an ABANDONED session's seat back (ER, PERMISSIONLESS). A session with no open
    /// round whose last round opened/settled at least IDLE_RELEASE_SECS ago, or that never ran
    /// one (house::seat_idle), is committed + undelegated by anyone — the same teardown the owner's cash-out runs. No
    /// value moves: the player's balance lands on L1 (still theirs, withdrawable) and the till
    /// comes home for the permissionless `sweep_till`, which frees the seat for the next
    /// player in line. A live round is never touched (the crank settles it first).
    pub fn release_idle(ctx: Context<SessionCommit>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let round = &ctx.accounts.round;
        require!(
            house::seat_idle(round.status, ctx.accounts.house.locked, round.entry_ts, round.exit_ts, now),
            RaiderError::SessionNotIdle
        );
        let payer = ctx.accounts.payer.to_account_info();
        let magic_context = ctx.accounts.magic_context.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();
        let player_ai = ctx.accounts.player.to_account_info();
        let house_ai = ctx.accounts.house.to_account_info();
        let round_ai = ctx.accounts.round.to_account_info();
        commit_and_undelegate_accounts(
            &payer,
            vec![&player_ai, &house_ai, &round_ai],
            &magic_context,
            &magic_program,
            None,
        )?;
        Ok(())
    }

    // ---- Admin: take capital back out of the master pot (L1) ----------------

    /// Withdraw `amount` of FREE capital (balance - locked) from the master pot
    /// `[house2, mint]` to a token account of the same mint owned by the pot's authority.
    /// Only `master.authority` (the init_house signer, i.e. the upgrade authority) may
    /// call it. The master is never delegated, so this runs on L1 (a delegated account
    /// fails the typed-account check). Capital already carved into a till stays there
    /// until `sweep_till` returns it. The vault also backs player and till balances;
    /// only the master's own ledger is debited, by exactly the amount sent.
    pub fn withdraw_house(ctx: Context<WithdrawHouse>, amount: u64) -> Result<()> {
        let master = &mut ctx.accounts.master;
        master.balance = house::withdraw(master.balance, master.locked, amount).map_err(|e| {
            match e {
                house::HouseMathError::Undercapitalized => RaiderError::InsufficientHouseBalance,
                _ => RaiderError::MathOverflow,
            }
        })?;

        let mint = ctx.accounts.mint.key();
        let seeds: &[&[u8]] = &[VAULT_SEED, mint.as_ref(), &[ctx.bumps.vault_authority]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault_token.to_account_info(),
                    to: ctx.accounts.authority_token.to_account_info(),
                    authority: ctx.accounts.vault_authority.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }
}

/// Schedule the round's crank from inside `open`: the validator runs `crank { round_id }`
/// on this round every CRANK_INTERVAL_MS for crank_iterations(dur) runs. The ScheduleTask
/// payer, and so the task authority, is the round PDA itself (signed with its seeds), so
/// no player key can cancel the task. The validator charges the payer nothing. A direct
/// `invoke_signed` of `bincode(MagicBlockInstruction::ScheduleTask)`, as in the Task-8
/// crank-probe spike.
fn schedule_crank(ctx: &Context<OpenRound>, dur: i64, slot: u64) -> Result<()> {
    let round = &ctx.accounts.round;
    let feed = ctx.accounts.price_update.key();
    // Task ids are global on the ER; the feed bytes of this slot make ours unguessable.
    let task_id = {
        let data = ctx.accounts.price_update.try_borrow_data()?;
        pending::crank_task_id(&round.key(), slot, &data)
    };
    let iterations = pending::crank_iterations(dur);

    let crank_ix = Instruction {
        program_id: crate::ID,
        accounts: vec![
            AccountMeta::new(ctx.accounts.player.key(), false),
            AccountMeta::new(ctx.accounts.house.key(), false),
            AccountMeta::new(round.key(), false),
            AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            AccountMeta::new_readonly(feed, false),
        ],
        data: anchor_lang::InstructionData::data(&crate::instruction::Crank { round_id: round.exit_raw }),
    };

    let ix_data = bincode::serialize(&MagicBlockInstruction::ScheduleTask(ScheduleTaskArgs {
        task_id,
        execution_interval_millis: pending::CRANK_INTERVAL_MS,
        iterations,
        instructions: vec![crank_ix],
    }))
    .map_err(|err| {
        msg!("ERROR: failed to serialize ScheduleTask args {:?}", err);
        ProgramError::InvalidArgument
    })?;

    // The round is the payer (writable signer) and is listed once; its write privilege
    // covers the crank's writable `round` meta.
    let schedule_ix = Instruction::new_with_bytes(
        MAGIC_PROGRAM_ID,
        &ix_data,
        vec![
            AccountMeta::new(round.key(), true),
            AccountMeta::new(ctx.accounts.player.key(), false),
            AccountMeta::new(ctx.accounts.house.key(), false),
            AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            AccountMeta::new_readonly(feed, false),
        ],
    );

    let owner = round.owner;
    let seeds: &[&[u8]] = &[ROUND_SEED, owner.as_ref(), &[round.bump]];
    invoke_signed(
        &schedule_ix,
        &[
            round.to_account_info(),
            ctx.accounts.player.to_account_info(),
            ctx.accounts.house.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.price_update.to_account_info(),
        ],
        &[seeds],
    )?;

    msg!("scheduled crank task {} for round {} x{}", task_id, round.exit_raw, iterations);
    Ok(())
}

/// One crank step on the round's feed: a stale feed waits (Ok) instead of failing, so the
/// validator keeps the task alive through a feed gap.
fn step_on_feed(accts: &mut CrankClose<'_>) -> Result<()> {
    let clock = Clock::get()?;
    let (now, slot) = (clock.unix_timestamp, clock.slot);
    let Some(snap) = price::tick_price(price::read_authenticated(&accts.price_update)?, now, slot, true)? else {
        msg!("stale feed: crank waits");
        return Ok(());
    };
    flow::crank_step(&mut accts.player, &mut accts.house, &mut accts.round, &snap, now, slot)
}

// ===========================================================================
// Account contexts
// ===========================================================================

#[derive(Accounts)]
pub struct InitHouse<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = HouseBalance::SIZE,
        seeds = [HOUSE_SEED, mint.key().as_ref()],
        bump
    )]
    pub house: Account<'info, HouseBalance>,
    /// CHECK: PDA that owns the vault token account; only used as a signing authority.
    #[account(seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    // init_if_needed: the vault ATA `[vault, mint]` is NOT seed-versioned, so re-running
    // init_house after a house-seed bump on a mint whose vault already exists (wSOL) must
    // reuse it — plain `init` fails "account already in use" and the v2 pot could never be
    // created. The associated_token constraints re-validate mint+authority when it exists.
    #[account(
        init_if_needed,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    // Admin gate: only the program's upgrade authority may create a master pot. Without it
    // anyone could front-run the first init_house for a mint on a fresh deploy and become
    // that pot's authority (the one key withdraw_house pays out to).
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, crate::program::Raider>,
    #[account(
        seeds = [crate::ID.as_ref()],
        bump,
        seeds::program = bpf_loader_upgradeable::ID,
        constraint = program_data.upgrade_authority_address == Some(authority.key())
            @ RaiderError::NotUpgradeAuthority,
    )]
    pub program_data: Account<'info, ProgramData>,
}

#[derive(Accounts)]
pub struct InitFeedRegistry<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = state::FeedRegistry::SIZE,
        seeds = [state::FEEDS_SEED],
        bump
    )]
    pub registry: Account<'info, state::FeedRegistry>,
    pub system_program: Program<'info, System>,
    // Admin gate: the registry's authority (who binds asset -> price feed) must be the
    // program's upgrade authority, so nobody can front-run the singleton on a fresh deploy.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, crate::program::Raider>,
    #[account(
        seeds = [crate::ID.as_ref()],
        bump,
        seeds::program = bpf_loader_upgradeable::ID,
        constraint = program_data.upgrade_authority_address == Some(authority.key())
            @ RaiderError::NotUpgradeAuthority,
    )]
    pub program_data: Account<'info, ProgramData>,
}

#[derive(Accounts)]
pub struct SetFeed<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [state::FEEDS_SEED],
        bump = registry.bump,
        has_one = authority @ RaiderError::NotOwner,
    )]
    pub registry: Account<'info, state::FeedRegistry>,
}

#[derive(Accounts)]
pub struct BuyIn<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        init_if_needed,
        payer = owner,
        space = PlayerBalance::SIZE,
        seeds = [PLAYER_SEED, owner.key().as_ref(), mint.key().as_ref()],
        bump
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        mut,
        constraint = owner_token.mint == mint.key() @ RaiderError::BadPrice,
        constraint = owner_token.owner == owner.key() @ RaiderError::NotOwner,
    )]
    pub owner_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
    )]
    /// CHECK: vault authority PDA (token account owner)
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub mint: Account<'info, Mint>,
    // Re-derived from the SIGNER (owner) — a non-owner derives a different PDA.
    #[account(
        mut,
        seeds = [PLAYER_SEED, owner.key().as_ref(), mint.key().as_ref()],
        bump = player.bump,
        has_one = owner @ RaiderError::NotOwner,
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
    )]
    /// CHECK: vault authority PDA (token account owner / CPI signer)
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = owner_token.mint == mint.key() @ RaiderError::BadPrice,
    )]
    pub owner_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct InitRound<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        init,
        payer = owner,
        space = Round::SIZE,
        seeds = [ROUND_SEED, owner.key().as_ref()],
        bump
    )]
    pub round: Account<'info, Round>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateSession<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Account<'info, Mint>,
    /// CHECK: PlayerBalance PDA to delegate
    #[account(
        mut,
        del,
        seeds = [PLAYER_SEED, payer.key().as_ref(), mint.key().as_ref()],
        bump
    )]
    pub player: AccountInfo<'info>,
    /// CHECK: per-session HouseBalance till PDA to delegate
    #[account(mut, del, seeds = [HOUSE_SEED, mint.key().as_ref(), payer.key().as_ref()], bump)]
    pub house: AccountInfo<'info>,
    /// CHECK: Round PDA to delegate
    #[account(mut, del, seeds = [ROUND_SEED, payer.key().as_ref()], bump)]
    pub round: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct FundHouse<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref()],
        bump = house.bump,
    )]
    pub house: Account<'info, HouseBalance>,
    #[account(
        mut,
        constraint = funder_token.mint == mint.key() @ RaiderError::BadPrice,
        constraint = funder_token.owner == funder.key() @ RaiderError::NotOwner,
    )]
    pub funder_token: Account<'info, TokenAccount>,
    #[account(
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
    )]
    /// CHECK: vault authority PDA (token account owner)
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

// slice_from_pot moves value master -> till on L1, BEFORE delegation. The master is the
// singleton `[house, mint]`; the till is the per-player `[house, mint, owner]` (same
// HouseBalance layout), init_if_needed so the first session of a wallet creates it and
// later sessions reuse it. Owner-signed (the player starting their own session).
#[derive(Accounts)]
pub struct SliceFromPot<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref()],
        bump = master.bump,
    )]
    pub master: Account<'info, HouseBalance>,
    #[account(
        init_if_needed,
        payer = owner,
        space = HouseBalance::SIZE,
        seeds = [HOUSE_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub till: Account<'info, HouseBalance>,
    pub system_program: Program<'info, System>,
}

// sweep_till consolidates a till back into the master on L1, AFTER the session
// undelegated. Permissionless: `payer` is any signer (pays only the tx fee). `owner` is
// the session owner whose till is swept — an AccountInfo used ONLY to derive the till
// PDA (not a signer), so a keeper can reclaim an abandoned session's slice while the
// normal path passes payer == owner == the player.
#[derive(Accounts)]
pub struct SweepTill<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Account<'info, Mint>,
    /// CHECK: session owner whose till is swept — used only to derive the till PDA seed.
    pub owner: AccountInfo<'info>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref()],
        bump = master.bump,
    )]
    pub master: Account<'info, HouseBalance>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump = till.bump,
    )]
    pub till: Account<'info, HouseBalance>,
}

// open/close mutate the three CO-DELEGATED ledger PDAs together inside the ER.
// Per the Task-2 proven pattern they are declared as NORMAL `Account<'info, T>`
// (the `del`/AccountInfo form is ONLY for the delegate context) — Anchor
// re-serializes them and `commit_and_undelegate` lands the new state on L1.
#[derive(Accounts)]
pub struct OpenRound<'info> {
    #[account(
        mut,
        seeds = [PLAYER_SEED, player.owner.as_ref(), mint.key().as_ref()],
        bump = player.bump,
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref(), player.owner.as_ref()],
        bump = house.bump,
    )]
    pub house: Account<'info, HouseBalance>,
    #[account(
        mut,
        seeds = [ROUND_SEED, player.owner.as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    pub mint: Account<'info, Mint>,
    /// CHECK: must equal registry.feeds[asset].feed (checked in the handler); the bytes are
    /// authenticated (owner + staleness) by price::read_fresh().
    pub price_update: AccountInfo<'info>,
    #[account(seeds = [FEEDS_SEED], bump = registry.bump)]
    pub registry: Account<'info, FeedRegistry>,
    // Phase 1 = the owner; session-key-ready slot for later phases.
    pub player_authority: Signer<'info>,
    /// CHECK: the Magic program, for the ScheduleTask CPI that arms the round's crank
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseRound<'info> {
    #[account(
        mut,
        seeds = [PLAYER_SEED, player.owner.as_ref(), mint.key().as_ref()],
        bump = player.bump,
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref(), player.owner.as_ref()],
        bump = house.bump,
    )]
    pub house: Account<'info, HouseBalance>,
    #[account(
        mut,
        seeds = [ROUND_SEED, player.owner.as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    pub mint: Account<'info, Mint>,
    /// CHECK: must equal round.feed (the feed this round opened on); authenticated by read_fresh.
    #[account(constraint = price_update.key() == round.feed @ RaiderError::UntrustedFeed)]
    pub price_update: AccountInfo<'info>,
    pub player_authority: Signer<'info>,
}

// force_close has the SAME account shape as close EXCEPT the signer carries no
// ownership constraint — `caller` is ANY Signer. The Player PDA is re-derived
// from `player.owner` (the stored value), NOT from the signer, so a stranger
// can settle the round but cannot redirect funds: payout is credited to the
// round owner's PlayerBalance regardless of who calls.
//
// THREE instructions reuse this permissionless context, each with its OWN
// eligibility gate in the instruction body (the context itself authorizes nobody):
//   - `force_close`    → the deadline gate (deadline_ts + FORCE_CLOSE_GRACE_SECS);
//   - `tick`           → the fill rules (a due price inside the request's window) and
//                        the `settle::fires()` guard (a terminal or the time-cap at the
//                        live price); otherwise a no-op heartbeat;
//   - `cancel_pending` → the request timeout (PENDING_TIMEOUT_SLOTS), price-free.
// The program reads the authenticated price and renders the verdict, so a
// permissionless caller can never choose an outcome.
#[derive(Accounts)]
pub struct ForceCloseRound<'info> {
    #[account(
        mut,
        seeds = [PLAYER_SEED, player.owner.as_ref(), mint.key().as_ref()],
        bump = player.bump,
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref(), player.owner.as_ref()],
        bump = house.bump,
    )]
    pub house: Account<'info, HouseBalance>,
    #[account(
        mut,
        seeds = [ROUND_SEED, player.owner.as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    pub mint: Account<'info, Mint>,
    /// CHECK: must equal round.feed; permissionless, so the round-bound feed is the guard. Authenticated by read_fresh.
    #[account(constraint = price_update.key() == round.feed @ RaiderError::UntrustedFeed)]
    pub price_update: AccountInfo<'info>,
    // Permissionless: any signer (no owner constraint); each instruction has its own gate.
    pub caller: Signer<'info>,
}

// CrankClose mirrors ForceCloseRound MINUS the `caller: Signer` — the native crank
// is executed BY THE VALIDATOR with no client signer, so there is no signer slot.
// The Player/House/Round PDAs are re-derived from stored values (player.owner), so
// the crank can only ever settle THIS round's owner; the pinned feed + read_fresh
// authenticate the price. This is the no-signer twin of the `tick` context.
#[derive(Accounts)]
pub struct CrankClose<'info> {
    #[account(
        mut,
        seeds = [PLAYER_SEED, player.owner.as_ref(), mint.key().as_ref()],
        bump = player.bump,
    )]
    pub player: Account<'info, PlayerBalance>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref(), player.owner.as_ref()],
        bump = house.bump,
    )]
    pub house: Account<'info, HouseBalance>,
    #[account(
        mut,
        seeds = [ROUND_SEED, player.owner.as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
    pub mint: Account<'info, Mint>,
    /// CHECK: must equal round.feed; the no-signer crank is bound to the round's feed. Authenticated by read_fresh.
    #[account(constraint = price_update.key() == round.feed @ RaiderError::UntrustedFeed)]
    pub price_update: AccountInfo<'info>,
}

// commit_and_undelegate lands the three co-delegated ledger PDAs' final ER state
// back on L1 and returns ownership to the program. The `#[commit]` macro injects
// the magic_context / magic_program accounts the bundle builder needs.
#[commit]
#[derive(Accounts)]
pub struct SessionCommit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, player.owner.as_ref(), mint.key().as_ref()], bump = player.bump)]
    pub player: Account<'info, PlayerBalance>,
    #[account(mut, seeds = [HOUSE_SEED, mint.key().as_ref(), player.owner.as_ref()], bump = house.bump)]
    pub house: Account<'info, HouseBalance>,
    #[account(mut, seeds = [ROUND_SEED, player.owner.as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    pub mint: Account<'info, Mint>,
}

// withdraw_house: admin-only, L1. `master` is typed, so a delegated pot is refused.
#[derive(Accounts)]
pub struct WithdrawHouse<'info> {
    pub authority: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [HOUSE_SEED, mint.key().as_ref()],
        bump = master.bump,
        has_one = authority @ RaiderError::NotOwner,
    )]
    pub master: Account<'info, HouseBalance>,
    /// CHECK: vault authority PDA (token account owner / CPI signer)
    #[account(seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = authority,
    )]
    pub authority_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[error_code]
pub enum RaiderError {
    StalePrice,
    BadPrice,
    RoundAlreadyOpen,
    NoOpenRound,
    InsufficientPlayerBalance,
    HouseUndercapitalized,
    BadLeverage,
    NotOwner,
    NotYetExpired,
    MathOverflow,
    /// The price account is not the trusted Pyth Lazer BTC feed (wrong owner
    /// program or wrong decoded feed_id) — defense-in-depth behind the address pin.
    UntrustedFeed,
    /// flip got a direction that is not +1 or -1.
    BadDirection,
    /// open/set_feed got an asset index outside the registry, or an unregistered/disabled feed.
    UnknownAsset,
    /// slice_from_pot got a slice larger than the program's per-session ceiling
    /// (settle::max_slice: USDC_TILL_ROUNDS $10 payouts for USDC, one MAX_STAKE payout otherwise).
    SliceTooLarge,
    // ---- appended (keep every code above stable: clients match 6000–6013) ----
    /// init_house / init_feed_registry signer is not the program's upgrade authority.
    NotUpgradeAuthority,
    /// open got a stake below the mint's minimum (USDC: $1).
    StakeTooSmall,
    /// open got a stake above the mint's maximum (USDC: $10).
    StakeTooLarge,
    /// withdraw_house asked for more than the pot's free (balance - locked) amount.
    InsufficientHouseBalance,
    /// release_idle on a session that is playing, or was active within IDLE_RELEASE_SECS.
    SessionNotIdle,
    /// close/flip/lever/open while an earlier request on this round still waits for its fill.
    ActionPending,
    /// A crank scheduled for an earlier round on this PDA (the validator drops it after 10).
    StaleCrank,
    /// cancel_pending on a round with no request waiting.
    NothingPending,
}

/// Emitted on every Round state transition so the entire path is reconstructable
/// from chain history (final committed Round + this event stream = provable trail).
/// kind: 0 open (the entry fill), 1 flip, 2 lever, 3 settle, 4 request, 5 request
/// dropped. price_raw/ts come from the authenticated Lazer read (0/now for 4 and 5).
/// For kind 0/1/2, banked/dir/lev are the values AFTER the transition; for kind 3
/// (settle) they are the final realized-segment values at close (settle does not mutate
/// the position). outcome/payout: kind 3 the result; kind 4 what was requested (0 open,
/// 1 close, 2 flip, 3 lever) and its argument; kind 5 the status it unwound from.
#[event]
pub struct RoundEvent {
    pub owner: Pubkey,
    pub kind: u8,
    pub price_raw: i64,
    pub ts: i64,
    pub banked: i128,
    pub dir: i8,
    pub lev: u32,
    pub equity_fp: i128,
    pub outcome: u8, // valid when kind == 3
    pub payout: u64, // valid when kind == 3
}

#[cfg(test)]
mod program_id_tests {
    use super::*;

    /// `anchor build` (1.x) rewrites every `declare_id!` to whatever keypair sits in
    /// target/deploy, the mainnet one included. A raider.so with the wrong ID fails every call
    /// on the live program. Run with and without `--features mainnet`.
    #[test]
    fn program_id_is_the_deployed_one() {
        #[cfg(feature = "mainnet")]
        assert_eq!(crate::ID, pubkey!("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU"));
        #[cfg(not(feature = "mainnet"))]
        assert_eq!(crate::ID, pubkey!("FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv"));
    }
}
