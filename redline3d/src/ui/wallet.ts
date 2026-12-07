import { qrMatrix, qrSvg } from "./qr";
import { ACTIVE_STAKE_CURRENCY, type StakeCurrency } from "../core/stake-currency";
import { CLUSTER } from "../core/cluster";

/**
 * Wallet page — a full-screen paper overlay opened from the balance chip.
 *
 * SOL-native, on-chain only: the player funds their own wallet (the Privy embedded wallet,
 * or the dev keypair) by sending native SOL to the address shown here (QR + copy). The first
 * GO wraps that SOL into the on-chain play balance. The panel shows the play balance and the
 * End-session / Withdraw controls. There is no "connect wallet" — you're already signed in via
 * the on-chain session — and no off-chain USDC deposit.
 *
 * The address + balance run through callbacks so main owns auth and on-chain reads.
 */
export interface Wallet {
  open(): void;
  setBalance(b: number): void;
  /** hide/close during a live round (reached only when not driving) */
  setBusy(busy: boolean): void;
}

export interface WalletOpts {
  currency?: StakeCurrency;
  /** The on-chain session wallet address — CALLED on every open (a Privy wallet only exists
   *  after login). Returns "" before the wallet is ready (pre-login). */
  address: () => string;
  /** Displayed balance in centi-SOL units (1 unit = 0.01 SOL) — the on-chain play balance. */
  balance: () => number;
  /** The wallet's OWN native SOL (in SOL), read fresh on every open — so a deposit visibly
   *  arrives before the first GO moves it into the play balance. null/absent = don't show. */
  fetchWalletSol?: () => Promise<number | null>;
  /**
   * On-chain controls. `status()` is read on every open/refresh: `playCents` = the on-chain play
   * balance in centi-SOL units; `delegated` is kept for internal bookkeeping only (NOT surfaced to
   * the player). `cashOut()` is the single player action — it quietly undelegates any live ER
   * session and withdraws to the wallet, so the player never sees the session lifecycle.
   */
  onchain: {
    status: () => { delegated: boolean; playCents: number };
    cashOut: () => Promise<void>;
  };
  // ── legacy off-chain fields (no longer rendered; kept optional so callers compile) ──
  walletBalance?: () => number | null;
  onConnectWallet?: () => Promise<void>;
  onWalletPoll?: () => Promise<number>;
  onAddToPlay?: () => Promise<void>;
}

const ICONS = {
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
} as const;
const svg = (d: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
// Solana mark — three slanted bars in the brand teal→purple gradient
const solCoin = (size = 22) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}"><defs><linearGradient id="solg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9945ff"/><stop offset="1" stop-color="#19fb9b"/></linearGradient></defs><circle cx="12" cy="12" r="11" fill="#0b0820"/><g fill="url(#solg)"><path d="M7 8.6c.1-.1.3-.2.4-.2h8.2c.2 0 .3.3.2.4l-1.4 1.5c-.1.1-.3.2-.4.2H6c-.2 0-.3-.3-.2-.4z"/><path d="M7 15.4c.1-.1.3-.2.4-.2h8.2c.2 0 .3.3.2.4l-1.4 1.5c-.1.1-.3.2-.4.2H6c-.2 0-.3-.3-.2-.4z" transform="translate(0,-3.4)"/><path d="M17 12.6c-.1.1-.3.2-.4.2H8.4c-.2 0-.3-.3-.2-.4l1.4-1.5c.1-.1.3-.2.4-.2h8.2c.2 0 .3.3.2.4z"/></g></svg>`;

// USDC mark — a paper-blue coin with a "$"
const usdcCoin = (size = 22) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}"><circle cx="12" cy="12" r="11" fill="#2F5D8A"/><circle cx="12" cy="12" r="8.2" fill="none" stroke="#FAF6ED" stroke-width="1.2"/><text x="12" y="16.4" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="800" font-size="12" fill="#FAF6ED">$</text></svg>`;

const shortAddr = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);
const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    .wlt-panel{width:min(390px,94vw);max-height:92vh;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:14px;
      background:var(--grain),var(--raised);border-color:var(--line);box-shadow:var(--shadow);color:var(--ink);font-family:var(--font);
      pointer-events:auto;-webkit-overflow-scrolling:touch}
    .wlt-head{display:flex;align-items:center;gap:10px}
    .wlt-head .lbl{flex:1}
    .wlt-x{cursor:pointer;color:var(--ink2);font:700 16px/1 var(--font);padding:3px 6px;border:1px solid var(--line2);background:var(--raised);
      border-radius:6px;box-shadow:0 2px 0 var(--line2)}
    .wlt-x:hover{color:var(--ink);background:var(--sunken)}

    /* balance hero — a dark ink sheet on the cream card */
    .wlt-hero{position:relative;border-radius:var(--r);padding:17px 18px 16px;overflow:hidden;isolation:isolate;flex:0 0 auto;
      border:1px solid var(--ink);
      background:var(--crinkle) 0 0/240px 240px,var(--ink);background-blend-mode:multiply;
      box-shadow:0 2px 0 var(--line2)}
    .wlt-hero-glow{display:none} /* the old neon bloom — paper has no glow */
    .wlt-hero-top{display:flex;align-items:center;gap:8px;margin-bottom:7px}
    .wlt-hero-lbl{font:700 10px/1 var(--font);letter-spacing:.16em;text-transform:uppercase;color:rgba(250,246,237,.78)}
    .wlt-bal{display:flex;align-items:baseline;gap:6px;font:800 42px/1 var(--font);
      color:var(--raised);letter-spacing:-.01em;font-variant-numeric:tabular-nums;transform-origin:left center}
    .wlt-bal-cur{font-size:22px;color:rgba(250,246,237,.7)}
    .wlt-bal.bump{animation:wltBump .5s cubic-bezier(.2,.8,.3,1)}
    @keyframes wltBump{0%{transform:scale(1)}30%{transform:scale(1.09)}100%{transform:scale(1)}}
    .wlt-hero-sub{margin-top:6px;font:600 11px/1 var(--font);letter-spacing:.04em;color:rgba(250,246,237,.62)}

    .wlt-view{display:flex;flex-direction:column;gap:13px}

    .wlt-note{font:500 10.5px/1.5 var(--font);letter-spacing:.02em;color:var(--mut);text-align:center}
    .wlt-note.wlt-warn{color:var(--gold)}

    /* Receive — QR card + address row */
    .wlt-qr-wrap{display:flex;justify-content:center;padding:2px}
    .wlt-qr{width:188px;height:188px;padding:13px;border-radius:var(--r);background:var(--raised);
      box-shadow:0 0 0 1px var(--line2),0 3px 0 var(--line2)}
    .wlt-net{display:flex;align-items:center;justify-content:center;gap:7px;
      font:700 10px/1 var(--font);letter-spacing:.12em;text-transform:uppercase;color:var(--ink2)}
    .wlt-addr{display:flex;align-items:center;gap:9px;padding:11px 12px;border-radius:var(--r);
      background:var(--sunken);border:1px solid var(--line)}
    .wlt-addr span{flex:1;min-width:0;font:600 13px/1 var(--font);letter-spacing:.03em;color:var(--ink);font-variant-numeric:tabular-nums;
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    /* .wlt-copy is a ripped cream sheet (.torn); Copied turns the sheet green */
    .wlt-copy{display:flex;align-items:center;gap:6px;cursor:pointer;padding:8px 12px;
      font:700 11px/1 var(--font);letter-spacing:.06em;text-transform:uppercase;color:var(--ink)}
    .wlt-copy.done{--tb:var(--pos);--tf:#E4DCC3;color:var(--raised)}

    .wlt-oc{display:flex;flex-direction:column;gap:10px;padding-top:4px;border-top:1px solid var(--line)}
    .wlt-oc-btns{display:flex;gap:8px}
    /* .wlt-oc-btn is a ripped kraft sheet (.torn.kraft) — colour via --tb, never background/border */
    .wlt-oc-btn{flex:1;cursor:pointer;padding:12px 0;font:700 12px/1 var(--font);letter-spacing:.06em;text-transform:uppercase}
    .wlt-oc-btn:disabled{cursor:not-allowed}
  `;
  document.head.appendChild(s);
}

export function createWallet(parent: HTMLElement, opts: WalletOpts): Wallet {
  injectStyles();
  const currency = opts.currency ?? ACTIVE_STAKE_CURRENCY;
  const coin = (size?: number) => (currency.key === "USDC" ? usdcCoin(size) : solCoin(size));
  const net = CLUSTER === "mainnet" ? "Solana" : "Solana · devnet";
  // "$1.250" reads wrong: dollars get 2 decimals and a "$", SOL keeps 3 and its symbol
  const money = (n: number) => (currency.prefix
    ? currency.prefix + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : `${fmt(n)} ${currency.symbol}`);

  const overlay = document.createElement("div");
  overlay.style.cssText = [
    "position:fixed", "inset:0", "z-index:10", "display:none", "align-items:center", "justify-content:center",
    "padding:max(22px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(22px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))",
    "background:rgba(42,37,32,.35)", "backdrop-filter:blur(3px)", "pointer-events:auto",
  ].join(";");

  const panel = document.createElement("div");
  panel.className = "panel wlt-panel";
  panel.innerHTML =
    `<div class="wlt-head"><span class="lbl">wallet</span><button class="wlt-x" data-act="close" aria-label="Close">✕</button></div>` +
    `<div class="wlt-hero"><div class="wlt-hero-glow"></div>
       <div class="wlt-hero-top">${coin(22)}<span class="wlt-hero-lbl">Balance</span></div>
       <div class="wlt-bal"><span id="wltBal">0.000</span><span class="wlt-bal-cur">${currency.symbol}</span></div>
       <div class="wlt-hero-sub">${net}</div>
     </div>` +
    // recv view is filled live by renderAddressUI() on each open — a Privy address only exists
    // AFTER login, so it must be read fresh, never snapshotted at build time.
    `<div class="wlt-view" id="wltRecv"></div>` +
    `<div id="wltOnchain"></div>`;

  const q = <T extends HTMLElement>(s: string) => panel.querySelector(s) as T;
  const balEl = q("#wltBal");
  const heroSub = q(".wlt-hero-sub");

  // Breakdown line under the total: wallet SOL vs money currently in play. Refreshed on
  // every open — deposits show up here (and in the total) before the first GO.
  const renderWalletSol = () => {
    if (!opts.fetchWalletSol) return;
    void opts.fetchWalletSol().then((sol) => {
      if (sol == null) { heroSub.textContent = net; return; }
      const inPlay = opts.onchain.status().playCents / 10 ** currency.displayUnitDecimals;
      heroSub.textContent = `${net} · wallet ${money(sol)} · in play ${money(inPlay)}`;
    }).catch(() => { /* keep the plain network line */ });
  };

  let busy = false;

  const renderBalance = (bump = false) => {
    const v = opts.balance() / 10 ** currency.displayUnitDecimals;
    balEl.textContent = currency.prefix ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : fmt(v);
    if (bump) { balEl.parentElement!.classList.remove("bump"); void balEl.offsetWidth; balEl.parentElement!.classList.add("bump"); }
  };

  // Re-render the Receive QR + address from the live wallet address on every open. A Privy
  // address only exists after login, so a build-time snapshot would never appear; an empty
  // address shows a "wallet loading" hint instead of a sendable address.
  const renderAddressUI = () => {
    const addr = opts.address();
    const recv = q<HTMLElement>("#wltRecv");
    if (addr) {
      const qr = qrSvg(qrMatrix(addr, "M"), { dark: "#2A2520", light: "#FAF6ED", margin: 3 });
      recv.innerHTML =
        `<div class="wlt-qr-wrap"><div class="wlt-qr">${qr}</div></div>` +
        `<div class="wlt-net">${coin(15)} ${currency.symbol} · ${CLUSTER === "mainnet" ? "Solana" : "Solana devnet"}</div>` +
        `<div class="wlt-addr"><span title="${addr}">${shortAddr(addr)}</span><button class="wlt-copy torn" id="wltCopy">${svg(ICONS.copy, 13)}Copy</button></div>` +
        `<div class="wlt-note wlt-warn">Send ${currency.symbol} to this address to fund your wallet${currency.key === "SOL" ? "" : ", plus a little SOL (about 0.02) for network fees"}. Your first GO moves it into your play balance.</div>`;
      const copyBtn = recv.querySelector<HTMLButtonElement>("#wltCopy");
      if (copyBtn) {
        let copyTimer = 0;
        copyBtn.onclick = async () => {
          try { await navigator.clipboard?.writeText(addr); } catch { /* clipboard unavailable */ }
          copyBtn.classList.add("done");
          copyBtn.innerHTML = `${svg(ICONS.check, 13)}Copied`;
          clearTimeout(copyTimer);
          copyTimer = window.setTimeout(() => { copyBtn.classList.remove("done"); copyBtn.innerHTML = `${svg(ICONS.copy, 13)}Copy`; }, 1400);
        };
      }
    } else {
      recv.innerHTML =
        `<div class="wlt-note wlt-warn">Setting up your wallet… sign in if prompted, then reopen this panel to see your deposit address.</div>`;
    }
  };

  const ocEl = q<HTMLElement>("#wltOnchain");
  let ocBusy = false;
  const renderOnchain = () => {
    const { playCents } = opts.onchain.status();
    // One button. "Cash out" moves the whole play balance to the wallet; it handles undelegating a
    // live session under the hood (see main's onchain.cashOut), so there is no player-facing "End".
    ocEl.innerHTML =
      `<div class="wlt-oc">
         <div class="wlt-oc-btns">
           <button class="wlt-oc-btn wd torn kraft" id="wltOcCash" ${playCents > 0 ? "" : "disabled"}>Cash out to wallet</button>
         </div>
       </div>`;
    const cashBtn = ocEl.querySelector<HTMLButtonElement>("#wltOcCash");
    const run = async (btn: HTMLButtonElement, label: string, fn: () => Promise<void>) => {
      if (ocBusy) return;
      ocBusy = true; btn.disabled = true; const prev = btn.textContent; btn.textContent = label;
      try { await fn(); } catch { /* surfaced by main's status line */ }
      finally { ocBusy = false; btn.textContent = prev ?? ""; renderOnchain(); renderBalance(); }
    };
    if (cashBtn) cashBtn.onclick = () => void run(cashBtn, "Cashing out…", opts.onchain.cashOut);
  };

  const setOpen = (open: boolean) => {
    overlay.style.display = open ? "flex" : "none";
    if (open) {
      renderBalance();
      renderAddressUI();
      renderOnchain();
      renderWalletSol();
    }
  };
  overlay.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t === overlay || t.closest("[data-act='close']")) setOpen(false);
  };
  addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay.style.display !== "none") setOpen(false); });

  overlay.appendChild(panel);
  parent.appendChild(overlay);

  return {
    open() { if (!busy) setOpen(true); },
    setBalance() { renderBalance(); renderOnchain(); },
    setBusy(b) { busy = b; if (b) setOpen(false); },
  };
}
