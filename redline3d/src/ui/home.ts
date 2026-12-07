// The PaperWheels boot hub: a small paper page (graph-paper sheet, card buttons). Race is one tap onto the Perps Track.
// Cars / Crates / Upgrades open existing overlays. Lobby is hangout. No collection grid,
// no Grand Prix. Pure DOM — home must cost nothing on the GPU.
import type { CarOption } from "./carpicker";
import { tierOf } from "../core/rarity";
import { onTap } from "./tap";

export interface HomeDeps {
  onRace: () => void;
  onCars: () => void;
  onCrates: () => void;
  onUpgrades: () => void;
  onLobby: () => void;
  onConnectWallet?: () => void;
  /** Tap on the wallet button once signed in (it shows the address then). */
  onOpenWallet?: () => void;
}
export interface Home {
  el: HTMLElement;
  show(): void;
  hide(): void;
  isOpen(): boolean;
  setBusy(busy: boolean): void;
  /** The signed-in wallet address, or null when signed out: the button reads "Connect wallet"
   *  and signs in, or shows the address and opens the wallet page. */
  setWallet(address: string | null): void;
  dispose(): void;
}

/** Slug a card's DISPLAY name exactly like scripts/bake-cards.mjs (~L87). */
export const cardSlug = (displayName: string): string =>
  displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export interface TierGroup { rarity: number; cars: CarOption[]; }
/** Arrange the roster BY STARS — kept for garage/card tools; the hub itself does not render cards. */
export function groupByTier(defs: CarOption[], owns: (n: string) => boolean): TierGroup[] {
  const byRarity = new Map<number, CarOption[]>();
  for (const c of defs) {
    const r = tierOf(c.rarity).id;
    (byRarity.get(r) ?? byRarity.set(r, []).get(r)!).push(c);
  }
  const groups: TierGroup[] = [];
  for (let r = 5; r >= 1; r--) {
    const cars = byRarity.get(r);
    if (!cars?.length) continue;
    cars.sort((a, b) => {
      const ao = owns(a.name) ? 1 : 0, bo = owns(b.name) ? 1 : 0;
      if (ao !== bo) return bo - ao;
      return a.name.localeCompare(b.name);
    });
    groups.push({ rarity: r, cars });
  }
  return groups;
}

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    .sw-home{position:fixed;inset:0;z-index:30;display:none;flex-direction:column;align-items:center;justify-content:center;
      pointer-events:auto;gap:22px;padding:max(18px,env(safe-area-inset-top)) 20px max(20px,env(safe-area-inset-bottom));
      background:var(--grain),
        linear-gradient(rgba(42,37,32,.07) 1px,transparent 1px) 0 0/18px 18px,
        linear-gradient(90deg,rgba(42,37,32,.07) 1px,transparent 1px) 0 0/18px 18px,
        radial-gradient(90% 60% at 50% 0%,rgba(250,246,237,.9),transparent 60%),var(--page);
      color:var(--ink);font-family:var(--font)}
    .sw-home.on{display:flex}
    .sw-head{display:flex;flex-direction:column;align-items:center;gap:10px}
    .sw-wordmark{height:128px;width:auto;max-width:92vw;object-fit:contain}
    .sw-connect{color:var(--ink2);padding:8px 14px;cursor:pointer;font:700 11px/1 var(--font);letter-spacing:.12em;text-transform:uppercase}
    .sw-connect:hover{color:var(--ink)}
    .sw-connect.signed{text-transform:none;letter-spacing:.04em}
    .sw-hub{display:flex;flex-direction:column;gap:10px;width:min(360px,92vw)}
    .sw-hub-btn{padding:15px 16px;cursor:pointer;
      font:800 15px/1 var(--font);letter-spacing:.14em;text-transform:uppercase;color:var(--ink)}
    .sw-hub-btn[data-hub="race"]{font-size:19px;padding:20px 16px}
    .sw-hub-btn:disabled{cursor:wait}
    .sw-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .sw-hub-sub{margin:0;color:var(--mut);font:600 11px/1.4 var(--font);letter-spacing:.08em;text-transform:uppercase;text-align:center}
  `;
  document.head.appendChild(s);
}

export function createHome(parent: HTMLElement, deps: HomeDeps): Home {
  injectStyles();

  const el = document.createElement("div");
  el.className = "sw-home";
  el.dataset.home = "1";

  const head = document.createElement("div");
  head.className = "sw-head";
  const wordmark = document.createElement("img");
  wordmark.className = "sw-wordmark";
  wordmark.src = "/assets/brands/paperwheels-alpha.png";
  wordmark.alt = "PaperWheels";
  head.appendChild(wordmark);
  // Signed out: "Connect wallet". Signed in: the address, and a tap opens the wallet page. It
  // used to say "Connect wallet" after sign-in too, and the gate it opened signs out first, so
  // signed-in players were logged out and asked again on every tap.
  let walletAddress: string | null = null;
  let connect: HTMLButtonElement | null = null;
  if (deps.onConnectWallet) {
    connect = document.createElement("button");
    connect.className = "sw-connect torn";
    connect.textContent = "Connect wallet";
    onTap(connect, () => (walletAddress ? deps.onOpenWallet?.() : deps.onConnectWallet?.()));
    head.appendChild(connect);
  }
  el.appendChild(head);

  const hub = document.createElement("div");
  hub.className = "sw-hub";

  const mk = (key: string, label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.className = key === "race" ? "sw-hub-btn torn kraft" : "sw-hub-btn torn";
    b.dataset.hub = key;
    b.textContent = label;
    onTap(b, () => { if (!b.disabled) fn(); });
    return b;
  };

  const race = mk("race", "Race", () => deps.onRace());
  hub.appendChild(race);

  const row = document.createElement("div");
  row.className = "sw-row";
  row.append(
    mk("cars", "Cars", () => { hide(); deps.onCars(); }),
    mk("crates", "Crates", () => { hide(); deps.onCrates(); }),
    mk("upgrades", "Upgrades", () => { hide(); deps.onUpgrades(); }),
    mk("lobby", "Lobby", () => deps.onLobby()),
  );
  hub.appendChild(row);
  el.appendChild(hub);

  const sub = document.createElement("p");
  sub.className = "sw-hub-sub";
  sub.textContent = "Race the live price · hang out in the lobby";
  el.appendChild(sub);

  parent.appendChild(el);

  function show() { el.classList.add("on"); }
  function hide() { el.classList.remove("on"); }

  return {
    el,
    show,
    hide,
    isOpen: () => el.classList.contains("on"),
    setBusy(busy) {
      race.disabled = busy;
      race.textContent = busy ? "Building track…" : "Race";
    },
    setWallet(address) {
      walletAddress = address || null;
      if (!connect) return;
      connect.textContent = walletAddress ? `${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}` : "Connect wallet";
      connect.classList.toggle("signed", !!walletAddress);
    },
    dispose() { el.remove(); },
  };
}
