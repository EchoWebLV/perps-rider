import { CONFIG } from "../core/config";
import { addCoins as addCoinsRaw } from "../core/coins";

export type Track = "tank" | "turbo" | "suspension";
export const MAX_LEVEL = 10;

/** coins AND scrap to go from `level` → `level+1` (escalating) */
export function upgradeCost(level: number): number {
  return 20 * (level + 1);
}
/** a track's effective value at a given level */
export function trackValue(base: number, step: number, level: number): number {
  return base + step * level;
}

interface TrackDef {
  key: Track; name: string; sub: string; icon: string;
  field: "MAXSEC" | "RMAX" | "LIQ"; step: number;
  fmt: (v: number) => string;
  /** wired end-to-end (the on-chain program honors it). Non-live tracks are hidden until the
   *  program supports them per-round — showing them would spend coins+scrap for no real effect. */
  live: boolean;
}

const ICONS: Record<string, string> = {
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.4 2"/>',
  gauge: '<path d="M4.5 18a7.5 7.5 0 1 1 15 0"/><path d="M12 14l4.2-3.2"/><circle cx="12" cy="14" r="1.3" fill="currentColor"/>',
  shield: '<path d="M12 3l7 2.5v5.5c0 4.2-3 7-7 8-4-1-7-3.8-7-8V5.5L12 3z"/>',
  level: '<path d="M6 13l6-6 6 6"/><path d="M6 18l6-6 6 6"/>',
};
const svg = (id: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[id] || ""}</svg>`;

const TRACKS: TrackDef[] = [
  { key: "turbo", name: "Turbo Kit", sub: "max leverage", icon: "gauge", field: "RMAX", step: 50, fmt: (v) => `${Math.round(v)}×`, live: true },
  { key: "tank", name: "Long-Range Tank", sub: "round time", icon: "clock", field: "MAXSEC", step: 6, fmt: (v) => `${Math.round(v)}s`, live: true },
  { key: "suspension", name: "Suspension", sub: "liquidation floor", icon: "shield", field: "LIQ", step: -0.01, fmt: (v) => `${Math.round(v * 100)}%`, live: true },
];
// Only the tracks the on-chain program actually honors are shown + applied.
const ACTIVE = TRACKS.filter((t) => t.live);

const STORE_KEY = "redline.garage.v1";
type Saved = { coins: number; scrap: number; levels: Record<Track, number>; finishes: Record<string, string> };
function loadSaved(): Saved {
  const fresh: Saved = { coins: 0, scrap: 0, levels: { tank: 0, turbo: 0, suspension: 0 }, finishes: {} };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return fresh;
    const p = JSON.parse(raw);
    return {
      coins: Number.isFinite(p.coins) ? Math.max(0, Math.floor(p.coins)) : 0,
      scrap: Number.isFinite(p.scrap) ? Math.max(0, Math.floor(p.scrap)) : 0,
      levels: {
        tank: clampLevel(p.levels?.tank), turbo: clampLevel(p.levels?.turbo), suspension: clampLevel(p.levels?.suspension),
      },
      finishes: (p.finishes && typeof p.finishes === "object") ? p.finishes : {},
    };
  } catch { return fresh; }
}
const clampLevel = (n: unknown) => Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(n) || 0)));

export interface Upgrades {
  coins(): number;
  /** credit collected coins (persists + notifies) */
  addCoins(n: number): void;
  /** debit coins for a purchase (e.g. a crate); returns false + no-op if the balance can't cover it */
  spend(n: number): boolean;
  /** Quiet escrow debit for an async purchase (VRF crate): debits + persists + updates the HUD but
   *  fires NO onMutate — the server forward is deferred to settleHold. false if it can't cover n. */
  holdCoins(n: number): boolean;
  /** Settle a prior hold: commit=true forwards the spend to the server (one coinsSpend); commit=false
   *  restores the coins quietly (no events — a coinsEarn refund would be eaten by the earn cap). */
  settleHold(n: number, commit: boolean): void;
  /** scrap earned by driving (every 3rd–5th pickup) and crate melts; spent on upgrades
   *  together with coins, and later at the Scrap Yard */
  scrap(): number;
  addScrap(n: number): void;
  /** debit scrap for a Scrap Yard purchase; false + no-op if the balance can't cover it */
  spendScrap(n: number): boolean;
  /** the cosmetic finish applied to a car (by name), or undefined if unpainted */
  finish(carId: string): string | undefined;
  /** paint a car — persists the finish (the live car is repainted by the caller) */
  setFinish(carId: string, finishId: string): void;
  open(): void;
  /** the shop panel is on screen (a GO press must not launch behind it) */
  isOpen(): boolean;
  /** hide the button + close the panel during a live round */
  setBusy(busy: boolean): void;
  /** overwrite the cached balances (+ upgrade levels when the server sends them) from server
   *  truth (no onMutate fired) + refresh the HUD. Missing `levels` = an old server → the local
   *  tree is preserved, never zeroed. */
  hydrate(s: { coins: number; scrap: number; levels?: { turbo: number; tank: number; suspension: number } }): void;
  /** the current upgrade levels (a copy) — the local snapshot handed to accountSync.hydrate */
  levels(): { turbo: number; tank: number; suspension: number };
}

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    .upg-panel{width:min(384px,94vw);padding:16px;display:flex;flex-direction:column;gap:12px;pointer-events:auto}
    .upg-head{display:flex;align-items:center;gap:10px}
    .upg-head .lbl{flex:1}
    .upg-coins{display:flex;align-items:center;gap:5px;font:700 14px/1 var(--font);font-variant-numeric:tabular-nums;color:var(--gold)}
    .upg-scrap{display:flex;align-items:center;gap:5px;font:700 14px/1 var(--font);font-variant-numeric:tabular-nums;color:var(--ink2)}
    .upg-x{cursor:pointer;color:var(--ink2);font:700 16px/1 var(--font);padding:3px 5px;border:1px solid var(--line2);border-radius:6px;
      background:var(--raised);box-shadow:0 2px 0 var(--line2)}
    .upg-row{display:flex;flex-direction:column;gap:8px;padding:13px;border-radius:var(--r);
      background:var(--grain),var(--raised);border:1px solid var(--line);box-shadow:0 2px 0 var(--line2)}
    .upg-top{display:flex;align-items:center;gap:11px}
    .upg-ic{display:flex;color:var(--pos)}
    .upg-tx{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
    .upg-tx b{font:700 13px/1 var(--font);letter-spacing:.04em;color:var(--ink)}
    .upg-tx small{font:500 10px/1.2 var(--font);color:var(--mut)}
    .upg-val{font:800 17px/1 var(--font);font-variant-numeric:tabular-nums;color:var(--ink)}
    .upg-bar{display:flex;gap:3px}
    .upg-pip{flex:1;height:6px;border-radius:2px;background:var(--sunken);box-shadow:inset 0 0 0 1px var(--line)}
    .upg-pip.on{background:var(--pos);box-shadow:none}
    .upg-foot{display:flex;align-items:center;gap:10px}
    .upg-next{flex:1;font:600 11px/1.2 var(--font);font-variant-numeric:tabular-nums;color:var(--ink2)}
    .upg-next b{color:var(--pos)}
    .upg-buy{padding:9px 14px;cursor:pointer;font:800 12px/1 var(--font);font-variant-numeric:tabular-nums;
      letter-spacing:.08em;text-transform:uppercase}
    .upg-buy:disabled{cursor:not-allowed}
    .upg-buy.torn.max{--tb:var(--gold);--tf:#F6EBD2;color:var(--ink)}
    /* each row's Buy sits at the same index, so rows 2 + 3 get their own tears */
    .upg-row:nth-child(3) .upg-buy::before{clip-path:var(--torn-c)} .upg-row:nth-child(3) .upg-buy::after{clip-path:var(--torn-c2)}
    .upg-row:nth-child(4) .upg-buy::before{clip-path:var(--torn-d)} .upg-row:nth-child(4) .upg-buy::after{clip-path:var(--torn-d2)}
  `;
  document.head.appendChild(s);
}

export function createUpgrades(
  parent: HTMLElement,
  opts: { onCoins?: (n: number) => void; onScrap?: (n: number) => void; onApply?: () => void; leverageValue?: (upgradedRmax: number) => number; economicEffects?: boolean; onClose?: () => void; onMutate?: (ev: { kind: "coinsEarn" | "coinsSpend" | "scrapEarn" | "scrapSpend"; amount: number } | { kind: "levelBought"; track: Track; cost: number }) => void } = {},
): Upgrades {
  injectStyles();
  const saved = loadSaved();
  // capture base config values BEFORE applying any upgrade
  const base = { MAXSEC: CONFIG.MAXSEC, RMAX: CONFIG.RMAX, LIQ: CONFIG.LIQ };

  const apply = () => {
    if (opts.economicEffects) {
      for (const t of ACTIVE) CONFIG[t.field] = trackValue(base[t.field], t.step, saved.levels[t.key]);
    }
    opts.onApply?.(); // gauge rescales/redraws to the new RMAX
  };
  const persist = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch { /* ignore */ } };
  apply();

  // ---- overlay + panel (opened from the garage menu's "Upgrades" item) ----
  const overlay = document.createElement("div");
  overlay.style.cssText = [
    "position:fixed", "inset:0", "z-index:9", "display:none", "align-items:center", "justify-content:center",
    "padding:max(22px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(22px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))",
    "background:rgba(42,37,32,.35)", "backdrop-filter:blur(2px)", "pointer-events:auto",
  ].join(";");
  const panel = document.createElement("div");
  panel.className = "panel upg-panel";
  const coinsChip = `<span class="upg-coins">◈ <span id="upgCoins">0</span></span>`;
  const scrapChip = `<span class="upg-scrap">paper <span id="upgScrap">0</span></span>`;
  panel.innerHTML =
    `<div class="upg-head"><span class="lbl">upgrades</span>${coinsChip}${scrapChip}<button class="upg-x" aria-label="Close">✕</button></div>` +
    ACTIVE.map((t) => `
      <div class="upg-row" data-row="${t.key}">
        <div class="upg-top">
          <span class="upg-ic">${svg(t.icon)}</span>
          <span class="upg-tx"><b>${t.name}</b><small>${t.sub}</small></span>
          <span class="upg-val" data-val="${t.key}">–</span>
        </div>
        <div class="upg-bar" data-bar="${t.key}">${Array.from({ length: MAX_LEVEL }, () => `<span class="upg-pip"></span>`).join("")}</div>
        <div class="upg-foot"><span class="upg-next" data-next="${t.key}"></span><button class="upg-buy torn pos" data-buy="${t.key}">Buy</button></div>
      </div>`).join("");

  const coinsEl = panel.querySelector("#upgCoins") as HTMLElement;
  const scrapEl = panel.querySelector("#upgScrap") as HTMLElement;
  const shownValue = (track: TrackDef, value: number) =>
    track.key === "turbo" && opts.leverageValue ? opts.leverageValue(value) : value;

  const render = () => {
    coinsEl.textContent = String(saved.coins);
    scrapEl.textContent = String(saved.scrap);
    for (const t of ACTIVE) {
      const lvl = saved.levels[t.key];
      const val = trackValue(base[t.field], t.step, lvl);
      (panel.querySelector(`[data-val="${t.key}"]`) as HTMLElement).textContent = t.fmt(shownValue(t, val));
      const pips = panel.querySelectorAll(`[data-bar="${t.key}"] .upg-pip`);
      pips.forEach((p, i) => p.classList.toggle("on", i < lvl));
      const nextEl = panel.querySelector(`[data-next="${t.key}"]`) as HTMLElement;
      const buy = panel.querySelector(`[data-buy="${t.key}"]`) as HTMLButtonElement;
      if (lvl >= MAX_LEVEL) {
        nextEl.innerHTML = `<b>MAX</b> · Lv ${MAX_LEVEL}/${MAX_LEVEL}`;
        buy.textContent = "MAX"; buy.disabled = true; buy.classList.add("max");
      } else {
        const cost = upgradeCost(lvl);
        const nextVal = trackValue(base[t.field], t.step, lvl + 1);
        nextEl.innerHTML = `Lv ${lvl}/${MAX_LEVEL} → <b>${t.fmt(shownValue(t, nextVal))}</b> · ${cost} ◈ + ${cost} paper`;
        buy.textContent = `${cost} ◈ + ${cost} paper`; buy.classList.remove("max");
        buy.disabled = saved.coins < cost || saved.scrap < cost;
      }
    }
  };

  const buy = (key: Track) => {
    const lvl = saved.levels[key];
    if (lvl >= MAX_LEVEL) return;
    const cost = upgradeCost(lvl);
    if (saved.coins < cost || saved.scrap < cost) return;
    saved.coins -= cost;
    saved.scrap -= cost;
    saved.levels[key] = lvl + 1;
    apply(); persist(); render();
    opts.onCoins?.(saved.coins);
    opts.onScrap?.(saved.scrap);
    // Server /v1/upgrades/buy debits both currencies itself — do not also fire coinsSpend/scrapSpend.
    opts.onMutate?.({ kind: "levelBought", track: key, cost });
  };
  panel.querySelectorAll("[data-buy]").forEach((b) =>
    b.addEventListener("click", () => buy((b as HTMLElement).dataset.buy as Track)));

  const setOpen = (open: boolean) => {
    overlay.style.display = open ? "flex" : "none";
    if (open) render();
    else opts.onClose?.();
  };
  (panel.querySelector(".upg-x") as HTMLElement).onclick = () => setOpen(false);
  overlay.onclick = (e) => { if (e.target === overlay) setOpen(false); };
  addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay.style.display !== "none") setOpen(false); });

  overlay.appendChild(panel);
  parent.appendChild(overlay);

  return {
    coins: () => saved.coins,
    addCoins(n) { saved.coins = addCoinsRaw(saved.coins, n); persist(); opts.onCoins?.(saved.coins); opts.onMutate?.({ kind: "coinsEarn", amount: Math.floor(n) }); },
    spend(n) { if (saved.coins < n) return false; const amt = Math.floor(n); saved.coins = Math.max(0, saved.coins - amt); persist(); opts.onCoins?.(saved.coins); opts.onMutate?.({ kind: "coinsSpend", amount: amt }); return true; },
    holdCoins(n) {
      const amt = Math.floor(n);
      if (saved.coins < amt) return false;
      saved.coins -= amt;
      persist(); opts.onCoins?.(saved.coins);
      return true;
    },
    settleHold(n, commit) {
      const amt = Math.floor(n);
      if (commit) { opts.onMutate?.({ kind: "coinsSpend", amount: amt }); return; }
      saved.coins += amt;
      persist(); opts.onCoins?.(saved.coins);
    },
    scrap: () => saved.scrap,
    addScrap(n) { saved.scrap = addCoinsRaw(saved.scrap, n); persist(); opts.onScrap?.(saved.scrap); opts.onMutate?.({ kind: "scrapEarn", amount: Math.floor(n) }); },
    spendScrap(n) { if (saved.scrap < n) return false; const amt = Math.floor(n); saved.scrap = Math.max(0, saved.scrap - amt); persist(); opts.onScrap?.(saved.scrap); opts.onMutate?.({ kind: "scrapSpend", amount: amt }); return true; },
    finish: (carId) => saved.finishes[carId],
    setFinish(carId, finishId) { saved.finishes[carId] = finishId; persist(); },
    open: () => setOpen(true),
    isOpen: () => overlay.style.display !== "none",
    setBusy(b) { if (b) setOpen(false); }, // reachable only via the garage menu, which is itself gated
    hydrate(s) {
      saved.coins = Math.max(0, Math.floor(s.coins)); saved.scrap = Math.max(0, Math.floor(s.scrap));
      if (s.levels) { // server wins, up OR down; absent (old server) → keep the local tree
        saved.levels.turbo = clampLevel(s.levels.turbo);
        saved.levels.tank = clampLevel(s.levels.tank);
        saved.levels.suspension = clampLevel(s.levels.suspension);
        apply(); // CONFIG reflects the authoritative levels + onApply rebuilds the tach gauge
      }
      persist(); opts.onCoins?.(saved.coins); opts.onScrap?.(saved.scrap); if (overlay.style.display !== "none") render();
    },
    levels: () => ({ turbo: saved.levels.turbo, tank: saved.levels.tank, suspension: saved.levels.suspension }),
  };
}
