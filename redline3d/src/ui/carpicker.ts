import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createGltfLoader } from "../render/gltf-loader";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { TIERS, poolable, tierOf, type Rarity } from "../core/rarity";
import { onTap } from "./tap";
import { isNativeShell, postNative } from "../platform/native-bridge";
import { PAPER, inkTone, mutedHex } from "../render/paper-material";
import { pColor } from "../config/visual-presets";

/** a car's special ability id; drives in-game effects when that card is selected */
export type CarAbility = "laneBet" | "nitro" | "rainbow" | "skull" | "pinkRod" | "sixWheeler" | "cartRod" | "flux" | "swerve" | "slots" | "airbag" | "magnet";
/** card-face display of the car's power (the ability shown on the card) */
export interface CarPower { name: string; desc: string; icon: string }
export interface CarOption {
  name: string; displayName?: string; url: string; scale?: number; yaw?: number;
  ability?: CarAbility; power?: CarPower;
  baseLev?: number;         // car's base max leverage (raises the dial ceiling, e.g. Cybertruck 1500)
  rarity?: Rarity;          // collectible tier 1–5 (Common→Legendary); colored gems on the card
  pool?: boolean;           // false → out of the crate drop pool (free Solana Paper, benched cars)
  locked?: boolean;         // not yet owned → shown sealed in the collection
  comingSoon?: boolean;     // ability still in the shop → card shown taped off, can't be picked
}
export const carDisplayName = (car: CarOption): string => car.displayName ?? car.name;
export interface Garage {
  /** the wrap element (hamburger button + overlay) — lets the lobby toggle its chrome */
  el: HTMLElement;
  /** while a round is live: the menu stays open, but cars can't be switched */
  setBusy(busy: boolean): void;
  /** open the overlay straight to the garage (car collection) view — used by the lobby Garage building */
  openGarage(): void;
  /** Opens the menu on its World view (the native app's menu → World). */
  openWorlds(): void;
  /** unlock a car in the collection after a crate pull — flips its card from LOCKED to owned + renders its art */
  grant(name: string): void;
  /** replace live card locks from an authoritative inventory snapshot */
  reconcileOwnership(owns: (name: string) => boolean): void;
  /** the menu/garage/help overlay is on screen (a GO press must not launch behind it) */
  isOpen(): boolean;
  /** cruise chrome: lift the hamburger to the top corner (the price chip's slot is empty
   *  on the strip); false drops it back to its usual row under the racing HUD */
  setMenuTop(on: boolean): void;
  /** showroom (drive-in garage): translucent backdrop + right-anchored panel so the 3D garage
   *  shows behind the collection cards. off restores the opaque strip/hamburger overlay. */
  setShowroom(on: boolean): void;
}

const MODEL_YAW = Math.PI;       // base facing (matches the in-game car)
const HERO_YAW = -0.6;           // 3/4 pose for the captured card art
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ink line-icons (no emoji) — stroked, inherit currentColor
const ICONS: Record<string, string> = {
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.4 2"/>',
  shield: '<path d="M12 3l7 2.5v5.5c0 4.2-3 7-7 8-4-1-7-3.8-7-8V5.5L12 3z"/>',
  flame: '<path d="M13 3c.6 3-2.4 4.2-2.4 7.2a2.2 2.2 0 0 0 4.3 0c0-.6-.1-1.1-.3-1.6 1.5 1 2.4 2.6 2.4 4.4a5 5 0 0 1-10 0C6.6 9 10 7 13 3z"/>',
  magnet: '<path d="M7 3v8a5 5 0 0 0 10 0V3"/><path d="M7 7h3M14 7h3"/>',
  chute: '<path d="M3 11a9 9 0 0 1 18 0H3z"/><path d="M3 11l9 9 9-9M8.5 11l3.5 9M15.5 11l-3.5 9"/>',
  swap: '<path d="M4 9h13M14 6l3 3-3 3"/><path d="M20 15H7M10 18l-3-3 3-3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  key: '<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21M17 12v3M20 12v2"/>',
  car: '<path d="M4 13l1.6-4.2A2.5 2.5 0 0 1 8 7h8a2.5 2.5 0 0 1 2.4 1.8L20 13v5h-2.4v-1.6h-11.2V18H4z"/><circle cx="7.6" cy="14.8" r="1.4"/><circle cx="16.4" cy="14.8" r="1.4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.4 2.4 0 1 1 3.4 2.2c-.8.4-1.1.9-1.1 1.7"/><path d="M12 16.4h.01"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  level: '<path d="M6 13l6-6 6 6"/><path d="M6 18l6-6 6 6"/>',
  logout: '<path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3"/><path d="M16 12H9"/><path d="M13 8l4 4-4 4"/>',
  skull: '<path d="M12 3c-4.4 0-7 3-7 6.6 0 2.3 1.2 3.5 2 4.3V16a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 15.9v-2c.8-.8 2-2 2-4.3C19 6 16.4 3 12 3Z"/><circle cx="9.3" cy="10.2" r="1.7"/><circle cx="14.7" cy="10.2" r="1.7"/><path d="M10 17.5v2M12 17.5v2.2M14 17.5v2"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  weight: '<rect x="9.5" y="4" width="5" height="3.2" rx="1"/><path d="M9.8 7.2L5.6 18a1.6 1.6 0 0 0 1.5 2.2h9.8a1.6 1.6 0 0 0 1.5-2.2L14.2 7.2"/><path d="M9 15.5h6"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6l3.2 4.4-3.2 4.4-3.2-4.4z"/>',
  swerve: '<path d="M5 19c7 0 3-7 9-7h5.5"/><path d="M16.5 8.5L20 12l-3.5 3.5"/>',
  bell: '<path d="M12 3.5a5.5 5.5 0 0 1 5.5 5.5v3.6l1.7 2.9H4.8l1.7-2.9V9A5.5 5.5 0 0 1 12 3.5z"/><path d="M10.3 18.5a1.8 1.8 0 0 0 3.4 0"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18 4.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z"/>',
};
// exported so the PaperWheels home action-sheet can render a car's perk glyph from the SAME line-icon
// set (id is a developer constant from CAR_DEFS, never user input — safe to inline as SVG).
export const icon = (id: string, size = 15) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[id] || ""}</svg>`;
const backIcon = (size: number) => icon("chevron", size).replace('d="M9 6l6 6-6 6"', 'd="M15 6l-6 6 6 6"');
// rarity pips: count = tier (1–5), each printed in its tier's muted card colour (gray→green→blue→purple→gold);
// 0 renders nothing (locked cards show no pips).
const gems = (r: number) => {
  if (!r) return "";
  const c = mutedHex(tierOf(r).color);
  return Array.from({ length: r }, () => `<span class="gem on" style="background:${c}"></span>`).join("");
};
// paper studio lights for the card art: the Light Lab's paper ambient + key, a soft cream rim (no neon tint)
const artLights = (scene: THREE.Scene) => {
  scene.add(new THREE.AmbientLight(pColor("paper", "ambientColor", "#FFF8EC"), 0.5));
  const key = new THREE.DirectionalLight(pColor("paper", "keyColor", "#FFF4E0"), 1.25); key.position.set(2.2, 3, 2.4); scene.add(key);
  const rim = new THREE.DirectionalLight(PAPER.raised, 0.45); rim.position.set(-2.4, 1.2, -2); scene.add(rim);
};

const hudDisplayBeforeMenu = new WeakMap<HTMLElement, string>();

export function setHudMenuMode(parent: HTMLElement, menuRoot: HTMLElement, open: boolean): void {
  for (const child of Array.from(parent.children) as HTMLElement[]) {
    if (child === menuRoot) continue;
    if (open) {
      if (!hudDisplayBeforeMenu.has(child)) hudDisplayBeforeMenu.set(child, child.style.display);
      child.style.display = "none";
    } else {
      child.style.display = hudDisplayBeforeMenu.get(child) ?? "";
      hudDisplayBeforeMenu.delete(child);
    }
  }
}

interface Card { art: HTMLImageElement | null; spinner: HTMLElement | null; locked: boolean; }

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    .gpanel{width:min(384px,94vw);max-height:100%;padding:15px;display:flex;flex-direction:column;gap:13px;
      background:var(--grain),var(--panel);border-color:var(--line);pointer-events:auto}
    /* drive-in showroom: translucent so the 3D garage shows behind the cards */
    .gover-showroom{background:rgba(42,37,32,.16)!important;backdrop-filter:blur(1px)!important;-webkit-backdrop-filter:blur(1px)!important}
    /* landscape → a side panel on the right (car sits left) */
    @media (orientation:landscape){ .gover-showroom{justify-content:flex-end!important} }
    /* portrait (the mobile game) → a bottom sheet so the hero car owns the top third */
    @media (orientation:portrait){
      .gover-showroom{align-items:flex-end!important;justify-content:center!important;padding:0!important}
      .gover-showroom .gpanel{width:100%!important;max-width:none!important;max-height:66vh!important;
        border-radius:var(--r) var(--r) 0 0;padding-bottom:max(15px,env(safe-area-inset-bottom));
        box-shadow:0 -2px 0 var(--line2),0 -10px 24px -8px rgba(42,37,32,.22)}
    }
    .ghead{display:flex;align-items:center;gap:10px}
    .ghead .lbl{flex:1}
    .gicon-btn{display:grid;place-items:center;width:30px;height:30px;border:1px solid var(--line2);background:var(--raised);cursor:pointer;
      color:var(--ink2);border-radius:6px;box-shadow:0 2px 0 var(--line2);font-family:var(--font)}
    .gicon-btn:hover{color:var(--ink);background:var(--page)}
    /* main menu: flat paper cards (.gm-sec) of short rows split by dashed rules — a big ink title,
       the current value on the right in green ink; captions above each card in dark ink */
    .gmenu.gm-main{gap:6px;overflow-y:auto;min-height:0;padding-bottom:2px;overscroll-behavior:contain}
    .gm-cap{margin:8px 4px 0;font:700 11px/1 var(--font);letter-spacing:.14em;text-transform:uppercase;color:var(--ink2)}
    .gm-sec{display:flex;flex-direction:column;background:var(--raised);border:1px solid var(--line2);border-radius:8px;
      box-shadow:0 2px 0 var(--line2);overflow:hidden}
    .gm-row{display:flex;align-items:center;gap:12px;min-height:48px;padding:0 14px;width:100%;box-sizing:border-box;margin:0;
      background:none;border:0;border-radius:0;box-shadow:none;cursor:pointer;text-align:left;color:var(--ink);font-family:var(--font);
      -webkit-tap-highlight-color:transparent}
    .gm-row+.gm-row{border-top:1px dashed var(--line2)}
    button.gm-row:hover,button.gm-row:focus-visible{background:var(--page)}
    .gm-ic{display:flex;flex:none;color:var(--kraft)}
    .gm-t{flex:1;min-width:0;font:600 15px/1.2 var(--font);color:var(--ink)}
    .gm-v{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
      font:600 13px/1.2 var(--font);color:var(--pos)}
    .gm-arr{display:flex;flex:none;color:var(--faint)}
    .gm-vol{cursor:default}
    .gm-vol .gm-t{flex:none;width:50px}
    .gm-vol .gm-v{width:34px;text-align:right;font-variant-numeric:tabular-nums}
    .gm-glyph{width:18px;justify-content:center;font:700 17px/1 var(--font)}
    /* world rows are torn cream paper slips (.torn); selected = an ink slip, sealed = a sunken one */
    .gmenu{display:flex;flex-direction:column;gap:10px}
    .gmenu-item{display:flex;align-items:center;gap:13px;padding:14px;cursor:pointer;text-align:left;
      color:var(--ink);font-family:var(--font);transition:transform .1s ease,filter .1s ease}
    .gmenu-item:hover{transform:translateX(3px) rotate(var(--tilt))}
    .gmenu-ic{display:flex;color:var(--pos)}
    .gmenu-tx{display:flex;flex-direction:column;gap:3px;flex:1;min-width:0}
    .gmenu-tx b{font:700 14px/1 var(--font);letter-spacing:.05em}
    .gmenu-tx small{font:500 10px/1.2 var(--font);color:var(--mut)}
    .gmenu-arr{display:flex;color:var(--mut)}
    .gmenu-item[data-world] .gmenu-arr{color:var(--pos)}
    .gmenu-item.on{--tb:var(--ink);--tf:#DCD0B8;color:var(--raised)}
    .gmenu-item.on small{color:var(--faint)}
    .gmenu-item.on .gmenu-arr{color:var(--raised)}
    .gmenu-item.locked{cursor:not-allowed;--tb:var(--sunken);color:var(--mut)}
    .gmenu-item.locked:hover{transform:rotate(var(--tilt))}
    .gmenu-item.locked .gmenu-ic{filter:grayscale(.85);opacity:.55}
    .gmenu-item.locked .gmenu-arr{color:var(--faint)}
    .gbusy{display:flex;align-items:center;gap:7px;margin:0 6px;padding:7px 10px;border-radius:6px;
      background:rgba(139,32,32,.08);border:1px solid rgba(139,32,32,.35);color:var(--neg);
      font:700 9px/1 var(--font);letter-spacing:.1em;text-transform:uppercase}
    /* audio volume faders (Music / SFX) — a green fill on a sunken track */
    .gaudio-range{flex:1;-webkit-appearance:none;appearance:none;height:5px;border-radius:999px;margin:0;
      background:var(--sunken);box-shadow:inset 0 0 0 1px var(--line);outline:none;cursor:pointer}
    .gaudio-range::-webkit-slider-runnable-track{height:5px;border-radius:999px;background:transparent}
    .gaudio-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;box-sizing:border-box;width:16px;height:16px;margin-top:-6px;
      border-radius:50%;background:var(--raised);border:1px solid var(--line2);box-shadow:0 2px 0 var(--line2);cursor:pointer}
    .gaudio-range::-moz-range-track{height:5px;border-radius:999px;background:var(--sunken)}
    .gaudio-range::-moz-range-progress{height:5px;border-radius:999px;background:var(--pos)}
    .gaudio-range::-moz-range-thumb{box-sizing:border-box;width:16px;height:16px;border:1px solid var(--line2);border-radius:50%;
      background:var(--raised);box-shadow:0 2px 0 var(--line2)}
    .ggrid.locked .gcard:not(.locked){cursor:not-allowed}
    .ggrid.locked .gcard:not(.locked):hover{transform:none;box-shadow:0 2px 0 var(--line2),0 6px 14px rgba(42,37,32,.12)}
    .ggrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:13px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;
      min-height:0;max-height:min(72vh,560px);padding:16px 6px 16px;
      scrollbar-width:thin;scrollbar-color:var(--line2) transparent;-webkit-overflow-scrolling:touch}
    .ggrid::-webkit-scrollbar{width:8px}
    .ggrid::-webkit-scrollbar-thumb{background:var(--line2);border-radius:8px}
    .ggrid::-webkit-scrollbar-track{background:transparent}
    /* a car card = a printed trading card on cream card stock: thin ink border, the tier as a muted
       colour band across the top (--tier, set per card from the rarity data), no glow */
    .gcard{position:relative;border-radius:8px;cursor:pointer;padding:9px 8px 7px;isolation:isolate;
      display:flex;flex-direction:column;gap:6px;border:1px solid var(--ink);
      background:var(--grain),var(--raised);
      box-shadow:0 2px 0 var(--line2),0 6px 14px rgba(42,37,32,.12);transition:transform .16s cubic-bezier(.2,.7,.3,1),box-shadow .2s ease}
    .gcard:not(.locked):hover{transform:translateY(-6px) scale(1.045);z-index:6;box-shadow:0 2px 0 var(--line2),0 14px 24px rgba(42,37,32,.2)}
    .gcard:not(.locked):active{transform:translateY(-2px) scale(1.02)}
    .gcard.sel{box-shadow:0 0 0 2px var(--raised),0 0 0 4px var(--pos),0 6px 14px rgba(42,37,32,.14)}
    .gcard::before{content:"";position:absolute;left:0;right:0;top:0;height:5px;border-radius:7px 7px 0 0;pointer-events:none;z-index:4;
      background:var(--tier,var(--line2));box-shadow:0 1px 0 rgba(42,37,32,.22)}
    /* paper has no foil: the hologram layer stays (it still tracks the pointer) but draws nothing */
    .gcard-holo{position:absolute;inset:0;border-radius:7px;pointer-events:none;z-index:3;display:none}
    .gtitle{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:1px 3px 0;position:relative;z-index:2}
    .gtitle-name{font:700 12px/1 var(--font);letter-spacing:.03em;color:var(--ink);text-transform:uppercase;
      white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .grarity{display:flex;gap:3px;flex:none}
    .gem{width:6px;height:6px;transform:rotate(45deg);background:var(--line);border-radius:1px}
    .gem.on{background:var(--gold);box-shadow:inset 0 0 0 1px rgba(42,37,32,.3)}
    .godds{display:flex;flex-wrap:wrap;align-items:center;gap:5px 11px;padding:7px 12px 9px;border-bottom:1px solid var(--line)}
    .godds-lbl{font:800 9px/1 var(--font);letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
    .godds-t{display:flex;align-items:center;gap:5px;font:700 10px/1 var(--font);letter-spacing:.03em;color:var(--ink2)}
    .godds-t i{width:8px;height:8px;transform:rotate(45deg);border-radius:1px;background:var(--tc);box-shadow:inset 0 0 0 1px rgba(42,37,32,.3)}
    .gcard-win{position:relative;height:116px;border-radius:5px;overflow:hidden;z-index:1;border:1px solid var(--line);
      background:var(--sunken);box-shadow:inset 0 1px 0 rgba(42,37,32,.06)}
    .gcard-art{position:absolute;inset:2px;width:calc(100% - 4px);height:calc(100% - 4px);object-fit:contain;z-index:1;opacity:0;transition:opacity .35s ease}
    .gcard-art.on{opacity:1}
    .gcard-ld{position:absolute;inset:0;display:grid;place-items:center;z-index:1}
    .gcard-ld i{width:22px;height:22px;border-radius:50%;border:2px solid var(--line);border-top-color:var(--kraft);animation:gspin .8s linear infinite}
    @keyframes gspin{to{transform:rotate(360deg)}}
    .gcard-ab{display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:5px;position:relative;z-index:2;min-height:34px;
      background:var(--page);border:1px solid var(--line)}
    .gcard-ab-ic{display:flex;color:var(--gold)}
    .gcard-ab-tx{display:flex;flex-direction:column;min-width:0;gap:2px}
    .gcard-ab-name{font:700 10px/1 var(--font);letter-spacing:.05em;color:var(--pos);text-transform:uppercase}
    .gcard-ab-desc{font:500 8.5px/1.1 var(--font);color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .gfoot{display:flex;align-items:center;justify-content:space-between;padding:0 3px 1px;position:relative;z-index:2;
      font:700 8px/1 var(--font);letter-spacing:.16em}
    .gfoot-brand{color:var(--kraft)}
    .gfoot-no{color:var(--faint);letter-spacing:.1em;font-variant-numeric:tabular-nums}
    /* a sealed (unowned) card = an empty dashed slot in the album */
    .gcard.locked{cursor:not-allowed;background:var(--grain),var(--sunken);border:1px dashed var(--line2);box-shadow:none}
    .gcard.locked::before{display:none}
    .gcard-lock{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--faint);z-index:1}
    .gcard-lock span{font:700 10px/1 var(--font);letter-spacing:.22em}
    /* --- "coming soon" construction tape (Skull now; reused for future cars) --- */
    .gcard.soon{cursor:not-allowed}
    .gcard.soon:hover{transform:none;box-shadow:0 2px 0 var(--line2),0 6px 14px rgba(42,37,32,.12)}
    .gcard.soon .gcard-win,.gcard.soon .gcard-ab{filter:grayscale(.8);opacity:.55}
    .gcard.soon .gtitle-name{color:var(--faint)}
    .gcard-tape{position:absolute;left:-9%;width:118%;height:30px;z-index:7;pointer-events:none;
      display:grid;place-items:center;overflow:hidden;
      background:var(--grain),repeating-linear-gradient(-45deg,var(--gold) 0 13px,var(--ink) 13px 26px);
      border-top:1px solid rgba(42,37,32,.45);border-bottom:1px solid rgba(42,37,32,.45);
      box-shadow:0 2px 0 rgba(42,37,32,.18)}
    .gcard-tape-txt{font:800 11px/1 var(--font);letter-spacing:.18em;color:var(--ink);white-space:nowrap;
      padding:3px 7px;background:var(--gold)}
    .tape-1{top:43%;transform:translateY(-50%) rotate(-16deg)}
    .tape-2{top:52%;transform:translateY(-50%) rotate(11deg)}
    .tape-3{top:38%;transform:translateY(-50%) rotate(-6deg)}
    /* ---- card detail zoom (tap a card → big trading card: a muted tier-colour frame round a cream face) ---- */
    .gdetail-scrim{position:fixed;inset:0;z-index:12;display:none;align-items:center;justify-content:center;padding:20px;
      background:rgba(42,37,32,.35);backdrop-filter:blur(3px);perspective:1400px}
    .gdetail-scrim.on{display:flex}
    .gdcard{width:min(330px,90vw);border-radius:14px;padding:9px;position:relative;transform-style:preserve-3d;transition:transform .14s ease;
      background:var(--grain),var(--tier,var(--kraft));border:1px solid var(--ink);
      box-shadow:0 2px 0 rgba(42,37,32,.25),0 18px 40px -14px rgba(42,37,32,.45)}
    .gdcard-face{position:relative;overflow:hidden;border-radius:8px;padding:13px;
      background:var(--grain),var(--raised);box-shadow:inset 0 0 0 1px rgba(42,37,32,.3)}
    .gdcard-glare{position:absolute;inset:0;z-index:6;pointer-events:none;display:none}
    .gdcard-x{position:absolute;top:9px;left:9px;z-index:7;width:30px;height:30px;display:grid;place-items:center;
      border:1px solid var(--line2);border-radius:6px;cursor:pointer;color:var(--ink2);background:var(--raised);box-shadow:0 2px 0 var(--line2)}
    .gdcard-x:hover{color:var(--ink);background:var(--page)}
    .gdcard-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:2px 0 10px 34px;position:relative;z-index:2}
    .gdcard-name{font:800 20px/1 var(--font);letter-spacing:.03em;color:var(--ink)}
    .gdcard-rar{display:flex;gap:4px}
    .gdcard-rar .gem{width:9px;height:9px}
    .gdcard-tier{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-4px 0 10px 34px;position:relative;z-index:2;
      font:800 11px/1 var(--font);letter-spacing:.15em;text-transform:uppercase}
    .gdcard-win{position:relative;height:200px;border-radius:6px;overflow:hidden;border:1px solid var(--line);z-index:1;
      background:var(--sunken)}
    .gdcard-win::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,rgba(42,37,32,.05) 0 1px,transparent 1px 28px)}
    .gdcard-holo{position:absolute;inset:0;z-index:1;display:none}
    .gdcard-shine{position:absolute;inset:-40% -60%;z-index:3;pointer-events:none;
      background:linear-gradient(115deg,transparent 44%,rgba(255,253,247,.4) 50%,transparent 56%);animation:gdshine 4.2s ease-in-out infinite}
    @keyframes gdshine{0%,100%{transform:translateX(-32%)}50%{transform:translateX(32%)}}
    .gdcard-art{position:absolute;inset:8px;width:calc(100% - 16px);height:calc(100% - 16px);object-fit:contain;z-index:4;filter:drop-shadow(0 6px 8px rgba(42,37,32,.25));transition:opacity .4s ease}
    .gdcard-art.hide{opacity:0}
    .gdcard-3d{position:absolute;inset:8px;width:calc(100% - 16px);height:calc(100% - 16px);z-index:5;opacity:0;transition:opacity .45s ease;pointer-events:none}
    .gdcard-3d.on{opacity:1}
    .gdcard-ab{display:flex;align-items:flex-start;gap:10px;margin:12px 0;padding:10px 12px;border-radius:6px;position:relative;z-index:2;
      background:var(--page);border:1px solid var(--line)}
    .gdcard-ab-ic{display:flex;color:var(--gold);margin-top:1px}
    .gdcard-ab-tx{display:flex;flex-direction:column;gap:3px;min-width:0}
    .gdcard-ab-nm{font:700 13px/1 var(--font);letter-spacing:.05em;color:var(--pos);text-transform:uppercase}
    .gdcard-ab-ds{font:500 11px/1.4 var(--font);color:var(--ink2)}
    /* EQUIP is a ripped kraft sheet (.torn.kraft); busy → a sunken sheet in red ink */
    .gdcard-equip{position:relative;z-index:2;width:100%;padding:12px;cursor:pointer;
      font:800 13px/1 var(--font);letter-spacing:.12em}
    .gdcard-equip.dis{--tb:var(--sunken);--tf:#FFFDF7;color:var(--neg);cursor:not-allowed;letter-spacing:.06em}
  `;
  document.head.appendChild(s);
}

/** Game menu → Garage. Cars are rendered ONCE to static card art (light, no live canvas). */
/** A bottom-of-menu volume fader (Music, SFX, …). Value is 0..1, owned by the caller via get/set;
 *  0 = fully off. Rendered as a styled range slider. */
export interface MenuSlider {
  label: string;
  sub?: string;
  glyph?: string;
  get: () => number;      // 0..1
  set: (v: number) => void; // 0..1
}

/** race-level skin picker for the menu — `list()` is the seam the crate-reward system filters later */
export interface WorldPicker {
  list: () => { key: string; name: string; colors: string[]; locked?: boolean }[];
  current: () => string;
  set: (key: string) => void;
}

export interface MenuFeatures {
  showGarageAndUpgrades?: boolean;
  onHistory?: () => void;
  onAccessCode?: () => void;
  driverName?: {
    current(): string | null;
    edit(): void;
  };
  /** DEV art-style switch (paper → toon → classic) as a menu row; tapping cycles in place (menu stays open) */
  style?: {
    get(): string;                               // the active style's label
    toggle(): void;
    subscribe(cb: (label: string) => void): void; // re-sync the row label on any flip
  };
}

export function createCarPicker(
  parent: HTMLElement,
  cars: CarOption[],
  onPick: (c: CarOption) => void,
  onUpgrades?: () => void,
  sliders: MenuSlider[] = [],
  onLogout?: () => void,
  onClose?: (reason?: "dismiss" | "chain") => void,
  accountInfo?: () => { label: string; sub: string },
  worlds?: WorldPicker,
  menuFeatures: MenuFeatures = {},
): Garage {
  injectStyles();

  const wrap = document.createElement("div");
  wrap.className = "pe";
  wrap.id = "menuwrap";
  // top rides the same base as hud.ts: base+134 sits 10px under the graph at any inset (144 on desktop)
  wrap.style.cssText = "position:absolute;top:calc(max(10px,env(safe-area-inset-top)) + 134px);right:max(12px,env(safe-area-inset-right));z-index:8;display:block";

  const overlay = document.createElement("div");
  overlay.style.cssText = [
    "position:fixed", "inset:0", "z-index:9", "display:none", "align-items:center", "justify-content:center",
    "padding:max(22px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(22px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))",
    "background:rgba(42,37,32,.35)", "backdrop-filter:blur(2px)", "pointer-events:auto",
  ].join(";");

  // showroom (drive-in garage): the `.gover-showroom` class makes the backdrop translucent and
  // re-anchors the panel — a right-side panel in landscape, a bottom sheet in portrait (mobile) —
  // so the rotating car stays visible. off = the opaque strip/hamburger overlay.
  overlay.className = "gover";
  let showroom = false;
  const applyShowroom = () => { overlay.classList.toggle("gover-showroom", showroom); };

  type View = "menu" | "garage" | "worlds";
  let view: View = "menu";

  const menuPanel = document.createElement("div");
  menuPanel.className = "panel gpanel";
  menuPanel.innerHTML =
    `<div class="ghead"><span class="lbl">menu</span><button class="gicon-btn" data-act="close" aria-label="Close">✕</button></div>` +
    `<div class="gmenu gm-main"></div>`;
  // the main menu is a few flat paper cards (play · info · sound · account) of short rows: one big
  // title per row, the current value on the right where there is one, no sub-lines
  const gmenu = menuPanel.querySelector(".gm-main") as HTMLElement;
  const section = (caption?: string) => {
    if (caption) {
      const cap = document.createElement("div");
      cap.className = "gm-cap";
      cap.textContent = caption;
      gmenu.appendChild(cap);
    }
    const sec = document.createElement("div");
    sec.className = "gm-sec";
    gmenu.appendChild(sec);
    return sec;
  };
  const addRow = (sec: HTMLElement, hook: { act?: string; go?: string }, ic: string, title: string, value = "") => {
    const b = document.createElement("button");
    b.className = "gm-row";
    if (hook.act) b.dataset.act = hook.act;
    if (hook.go) b.dataset.go = hook.go;
    b.innerHTML =
      `<span class="gm-ic">${icon(ic, 18)}</span><b class="gm-t">${title}</b>${value}` +
      `<span class="gm-arr">${icon("chevron", 14)}</span>`;
    sec.appendChild(b);
    return b;
  };

  const play = section();
  if (menuFeatures.showGarageAndUpgrades !== false) {
    addRow(play, { go: "garage" }, "car", "Garage");
    addRow(play, { act: "upgrades" }, "level", "Upgrades");
  }
  // World (race-level skin) picker — opens a sub-view listing every skin; the value is the active one
  if (worlds) addRow(play, { go: "worlds" }, "sparkle", "World", `<small class="gm-v" data-world-name="1"></small>`);
  // Style (art style) switch — PAPER / TOON / CLASSIC (dev builds only). Tapping cycles in place (menu stays open); the value
  // on the right reflects the current mode and re-syncs whenever the style flips anywhere (subscribe).
  if (menuFeatures.style) {
    const b = addRow(play, { act: "style" }, "swap", "Style", `<small class="gm-v" data-style-mode="1"></small>`);
    b.querySelector(".gm-arr")?.remove();
    const modeEl = b.querySelector("[data-style-mode]") as HTMLElement;
    const paintStyle = (label: string) => { modeEl.textContent = label; };
    paintStyle(menuFeatures.style.get());
    menuFeatures.style.subscribe(paintStyle);
  }
  if (!play.childElementCount) play.remove();

  const info = section("info");
  addRow(info, { act: "howto" }, "help", "How to play");
  addRow(info, { act: "history" }, "clock", "History");
  addRow(info, { act: "access-code" }, "key", "Redeem access code");

  // audio volume faders (Music / SFX) — a styled range slider per channel; 0 = off
  const sliderEls: { input: HTMLInputElement; val: HTMLElement }[] = [];
  const paintSlider = (input: HTMLInputElement, val: HTMLElement) => {
    const v = +input.value;
    val.textContent = v === 0 ? "off" : v + "%";
    input.style.background = `linear-gradient(90deg,var(--pos) ${v}%,var(--sunken) ${v}%)`;
  };
  if (sliders.length) {
    const sound = section("sound");
    sliders.forEach((sl) => {
      const row = document.createElement("div");
      row.className = "gm-row gm-vol";
      row.innerHTML =
        `<span class="gm-ic gm-glyph">${sl.glyph ?? "♪"}</span>` +
        `<b class="gm-t">${sl.label}</b>` +
        `<input type="range" class="gaudio-range" min="0" max="100" step="1" aria-label="${sl.label} volume">` +
        `<small class="gm-v"></small>`;
      sound.appendChild(row);
      const input = row.querySelector(".gaudio-range") as HTMLInputElement;
      const val = row.querySelector(".gm-v") as HTMLElement;
      input.value = String(Math.round(clamp01(sl.get()) * 100));
      paintSlider(input, val);
      input.addEventListener("input", () => { sl.set(clamp01(+input.value / 100)); paintSlider(input, val); });
      // keep a slider drag from bubbling to the overlay's click/dismiss delegation
      input.addEventListener("click", (e) => e.stopPropagation());
      sliderEls.push({ input, val });
    });
  }

  // account — the driver name (shown on the right), then Sign in / Log out when the caller supplies it
  if (menuFeatures.driverName || onLogout) {
    const acc = section("account");
    if (menuFeatures.driverName) {
      addRow(acc, { act: "driver-name" }, "target", "Driver name", `<small class="gm-v" data-driver-name="1">choose your name</small>`);
    }
    if (onLogout) addRow(acc, { act: "logout" }, "logout", `<span data-acclabel="1">Log out</span>`);
  }

  const refreshMenu = () => {
    // the account row says what the action is (guest → "Sign in", signed-in → "Log out"); who is
    // riding goes in its tooltip — refreshed on every menu open
    if (accountInfo) {
      const info = accountInfo();
      const label = menuPanel.querySelector("[data-acclabel]") as HTMLElement | null;
      if (label) label.textContent = info.label;
      const accRow = menuPanel.querySelector('[data-act="logout"]') as HTMLElement | null;
      if (accRow) accRow.title = info.sub;
    }
    const worldName = menuPanel.querySelector("[data-world-name]") as HTMLElement | null;
    if (worldName && worlds) {
      const cur = worlds.current();
      worldName.textContent = worlds.list().find((w) => w.key === cur)?.name ?? "";
    }
    const driverName = menuPanel.querySelector("[data-driver-name]") as HTMLElement | null;
    if (driverName) driverName.textContent = menuFeatures.driverName?.current() ?? "choose your name";
    // reflect the current Music/SFX volumes (they can change elsewhere) on every menu open
    sliders.forEach((sl, i) => {
      const el = sliderEls[i];
      if (!el) return;
      el.input.value = String(Math.round(clamp01(sl.get()) * 100));
      paintSlider(el.input, el.val);
    });
  };

  // ---- world (race-level skin) picker sub-view ----
  const worldsPanel = document.createElement("div");
  worldsPanel.className = "panel gpanel";
  worldsPanel.style.display = "none";
  worldsPanel.innerHTML =
    `<div class="ghead"><button class="gicon-btn" data-act="back" aria-label="Back">${backIcon(18)}</button><span class="lbl">world · level skin</span><button class="gicon-btn" data-act="close" aria-label="Close">✕</button></div>` +
    `<div class="gmenu" data-worlds-list></div>`;
  const renderWorlds = () => {
    if (!worlds) return;
    const list = worldsPanel.querySelector("[data-worlds-list]") as HTMLElement;
    const cur = worlds.current();
    list.innerHTML = worlds.list().map((w) => {
      const locked = !!w.locked;                 // unowned skins show sealed (like a locked card), not hidden
      const active = !locked && w.key === cur;
      // the skin's palette as flat printed stripes (muted card colours), not a neon gradient
      const n = w.colors.length || 1;
      const sw = `linear-gradient(135deg, ${w.colors.map((c, k) => `${mutedHex(c)} ${(k * 100 / n).toFixed(1)}% ${((k + 1) * 100 / n).toFixed(1)}%`).join(", ")})`;
      return `<button class="gmenu-item torn${locked ? " locked" : ""}${active ? " on" : ""}" data-world="${w.key}">` +
        `<span class="gmenu-ic" style="width:22px;height:22px;border-radius:4px;background:${sw};box-shadow:inset 0 0 0 1px rgba(42,37,32,.35)"></span>` +
        `<span class="gmenu-tx"><b>${w.name}</b><small>${locked ? "locked · unlock from crates" : active ? "active" : "tap to switch"}</small></span>` +
        `<span class="gmenu-arr"${locked ? "" : ' style="font:700 15px/1 var(--font)"'}>${locked ? icon("lock", 15) : active ? "✓" : ""}</span>` +
        `</button>`;
    }).join("");
  };

  const garagePanel = document.createElement("div");
  garagePanel.className = "panel gpanel";
  garagePanel.style.display = "none";
  const garageHead = document.createElement("div");
  garageHead.className = "ghead";
  garageHead.innerHTML =
    `<button class="gicon-btn" data-act="back" aria-label="Back">${backIcon(18)}</button>` +
    `<span class="lbl">garage · your collection</span>` +
    `<button class="gicon-btn" data-act="close" aria-label="Close">✕</button>`;
  garagePanel.appendChild(garageHead);
  // rarity legend — a colour key for the gem tiers on the cards (collection info). Crate DROP ODDS
  // are deliberately NOT shown here: they belong at the point of purchase (the crate shop), never the
  // garage/your-collection. Keep the tier names + colours; drop every percentage.
  const rarityLegend = document.createElement("div");
  rarityLegend.className = "godds";
  rarityLegend.innerHTML = `<span class="godds-lbl">rarity</span>` + TIERS.map((t) =>
    `<span class="godds-t" style="--tc:${mutedHex(t.color)}"><i></i>${t.name.charAt(0) + t.name.slice(1).toLowerCase()}</span>`).join("");
  garagePanel.appendChild(rarityLegend);
  const busyNote = document.createElement("div");
  busyNote.className = "gbusy";
  busyNote.style.display = "none";
  busyNote.innerHTML = `${icon("lock", 13)}<span>round live — cash out to switch cars</span>`;
  garagePanel.appendChild(busyNote);
  const grid = document.createElement("div");
  grid.className = "ggrid";
  garagePanel.appendChild(grid);

  let busy = false;
  const updateBusyUI = () => { busyNote.style.display = busy ? "flex" : "none"; grid.classList.toggle("locked", busy); };

  const cards: Card[] = [];
  let selectedEl: HTMLElement | null = null;
  let selectedCar: CarOption | null = null;
  const select = (el: HTMLElement, c: CarOption, authoritative = false) => {
    if (c.locked || c.comingSoon) return; // taped-off cards aren't drivable yet
    if (busy && !authoritative) { busyNote.animate([{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 240 }); return; }
    if (selectedEl) selectedEl.classList.remove("sel");
    el.classList.add("sel");
    selectedEl = el;
    selectedCar = c;
    onPick(c);
  };

  let tapeSeen = 0; // cycles the 3 tape angles across taped cards so no two adjacent match
  // (re)paint a card element for car `c` — locked (sealed) vs unlocked (art + ability). Extracted
  // so grant() can flip a card from LOCKED to owned after a crate pull without duplicating the build.
  const fillCard = (card: HTMLElement, c: CarOption, i: number): Card => {
    card.onpointermove = null;
    card.className = "gcard" + (c.locked ? " locked" : "") + (c.comingSoon ? " soon" : "");
    const displayName = carDisplayName(c);
    const series = `${String(i + 1).padStart(2, "0")} / ${String(cars.length).padStart(2, "0")}`;
    const rarity = c.rarity ?? 1;
    card.style.setProperty("--tier", mutedHex(tierOf(rarity).color)); // the card's muted tier band
    if (c.locked) {
      card.innerHTML =
        `<div class="gtitle"><span class="gtitle-name" style="color:var(--mut)">${displayName}</span><span class="grarity">${gems(0)}</span></div>` +
        `<div class="gcard-win"><div class="gcard-lock">${icon("lock", 30)}<span>LOCKED</span></div></div>` +
        `<div class="gcard-ab"><span class="gcard-ab-ic">${icon("lock")}</span><span class="gcard-ab-tx"><span class="gcard-ab-name" style="color:var(--mut)">Locked</span><span class="gcard-ab-desc">unlock to reveal</span></span></div>` +
        `<div class="gfoot"><span class="gfoot-brand" style="color:var(--mut);text-shadow:none">PAPERWHEELS</span><span class="gfoot-no">${series}</span></div>`;
    } else {
      const p = c.power;
      const ability = p
        ? `<span class="gcard-ab-ic">${icon(p.icon)}</span><span class="gcard-ab-tx"><span class="gcard-ab-name">${p.name}</span><span class="gcard-ab-desc">${p.desc}</span></span>`
        : `<span class="gcard-ab-tx"><span class="gcard-ab-name" style="color:var(--mut)">Stock</span><span class="gcard-ab-desc">no special ability</span></span>`;
      card.innerHTML =
        `<div class="gcard-holo"></div>` +
        `<div class="gtitle"><span class="gtitle-name">${displayName}</span><span class="grarity">${gems(rarity)}</span></div>` +
        `<div class="gcard-win"><img class="gcard-art" alt="${displayName}"><div class="gcard-ld"><i></i></div></div>` +
        `<div class="gcard-ab">${ability}</div>` +
        `<div class="gfoot"><span class="gfoot-brand">PAPERWHEELS</span><span class="gfoot-no">${series}</span></div>`;
      const holo = card.querySelector(".gcard-holo") as HTMLElement;
      card.onpointermove = (e) => {
        const r = card.getBoundingClientRect();
        holo.style.setProperty("--gx", `${((e.clientX - r.left) / r.width) * 100}%`);
        holo.style.setProperty("--gy", `${((e.clientY - r.top) / r.height) * 100}%`);
      };
      if (c.comingSoon) {
        // construction tape stretched across the card: 3 angle variants, cycled so the
        // wall of "coming soon" cards reads varied rather than stamped
        const v = (tapeSeen++ % 3) + 1;
        const tape = document.createElement("div");
        tape.className = `gcard-tape tape-${v}`;
        tape.innerHTML = `<span class="gcard-tape-txt">COMING SOON</span>`;
        card.appendChild(tape);
      }
    }
    const art = card.querySelector<HTMLImageElement>(".gcard-art");
    const spinner = card.querySelector<HTMLElement>(".gcard-ld");
    card.onclick = () => { if (c.locked || c.comingSoon) return; openDetail(c, i, card); };
    return { art, spinner, locked: !!c.locked };
  };
  cars.forEach((c, i) => {
    const card = document.createElement("div");
    cards.push(fillCard(card, c, i));
    grid.appendChild(card);
  });
  // the boot car must be PICKED, not just painted — a class-only "sel" leaves the
  // default card's ability dead until the player re-clicks it in the garage
  const firstOpen = cars.findIndex((c) => !c.locked && !c.comingSoon);
  if (firstOpen >= 0) select(grid.children[firstOpen] as HTMLElement, cars[firstOpen]);

  // ---- render each car to a STATIC image once (no persistent canvas → light + no stuck frames) ----
  let rendered = false;
  let artGeneration = 0;
  const invalidateArt = () => { rendered = false; artGeneration++; };
  const renderArt = () => {
    if (rendered) return;
    rendered = true;
    const generation = artGeneration;
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(2);
    r.setSize(300, 224, false);
    const cam = new THREE.PerspectiveCamera(32, 300 / 224, 0.1, 100);
    cam.position.set(1.19, 0.85, 2.25); // framing tuned so the car sits ~20% smaller in the card
    cam.lookAt(0, -0.05, 0);
    const pmrem = new THREE.PMREMGenerator(r);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const loader = createGltfLoader();
    // ONE model in flight at a time: 13 parallel GLB decodes into this second WebGL
    // context was the mobile memory peak (tab-killed Chrome/Safari on phones). The
    // queue drains sequentially and the renderer tears down even if a load errors.
    const queue = cars.map((c, i) => ({ c, i })).filter(({ c }) => !c.locked);
    let disposed = false;
    const disposeRender = () => {
      if (disposed) return;
      disposed = true;
      env.dispose();
      r.dispose();
    };
    const disposeModel = (model: THREE.Object3D) => {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.geometry) geometries.add(m.geometry);
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((material) => {
          if (!material) return;
          materials.add(material);
          Object.values(material).forEach((value) => {
            if ((value as THREE.Texture | undefined)?.isTexture) textures.add(value as THREE.Texture);
          });
        });
      });
      textures.forEach((texture) => texture.dispose());
      materials.forEach((material) => material.dispose());
      geometries.forEach((geometry) => geometry.dispose());
    };
    const next = () => {
      if (generation !== artGeneration) { disposeRender(); return; }
      const item = queue.shift();
      if (!item) { disposeRender(); return; }
      const { c, i } = item;
      loader.load(c.url, (gltf) => {
        const model = gltf.scene;
        if (generation !== artGeneration) { disposeModel(model); disposeRender(); return; }
        model.rotation.y = MODEL_YAW + (c.yaw ?? 0);
        const box = new THREE.Box3().setFromObject(model);
        const sph = box.getBoundingSphere(new THREE.Sphere());
        model.scale.setScalar((1 / (sph.radius || 1)) * (c.scale ?? 1));
        const box2 = new THREE.Box3().setFromObject(model);
        const ctr = box2.getCenter(new THREE.Vector3());
        model.position.set(-ctr.x, -ctr.y, -ctr.z);
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => {
            if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) (m as THREE.MeshStandardMaterial).envMapIntensity = 0.7;
          });
        });
        const scene = new THREE.Scene();
        scene.environment = env;
        artLights(scene);
        const pivot = new THREE.Group(); pivot.rotation.y = HERO_YAW; pivot.add(model); scene.add(pivot);
        r.render(scene, cam);
        const url = r.domElement.toDataURL("image/png");
        const card = cards[i];
        if (card.art && card.spinner) {
          card.art.src = url;
          card.art.classList.add("on");
          card.spinner.style.display = "none";
        }
        // free the GPU resources for this car
        disposeModel(model);
        next();
      }, undefined, (err) => {
        if (generation !== artGeneration) { disposeRender(); return; }
        console.warn("[garage] GLB failed:", c.url, err);
        next();
      });
    };
    next();
  };

  // ---- card detail zoom: tap a grid card → big collectible card with Equip ----
  const detailScrim = document.createElement("div");
  detailScrim.className = "gdetail-scrim";
  const detailCard = document.createElement("div");
  detailCard.className = "gdcard";
  detailScrim.appendChild(detailCard);
  let detailPoll = 0;
  let detailCar: CarOption | null = null;

  // ---- lazy live-3D for the OPEN detail card ----
  // one shared renderer/canvas, one model at a time, rAF only while a card is open, model
  // disposed on close. The grid stays static PNGs (25 live models tank mobile); a single open
  // card is cheap. The static PNG shows instantly and the live model fades in over it.
  let live: { canvas: HTMLCanvasElement; renderer: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; pivot: THREE.Group; loader: GLTFLoader } | null = null;
  let liveModel: THREE.Object3D | null = null;
  let liveRaf = 0;
  let liveToken = 0;
  const disposeTree = (root: THREE.Object3D) => root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.geometry?.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach((mm) => mm?.dispose()); }
  });
  const ensureLive = () => {
    if (live) return live;
    const canvas = document.createElement("canvas");
    canvas.className = "gdcard-3d";
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(300, 200, false);
    const cam = new THREE.PerspectiveCamera(32, 1.5, 0.1, 100);
    cam.position.set(1.19, 0.85, 2.25); cam.lookAt(0, -0.05, 0);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();
    const scene = new THREE.Scene();
    scene.environment = env;
    artLights(scene);
    const pivot = new THREE.Group(); scene.add(pivot);
    live = { canvas, renderer, scene, cam, pivot, loader: createGltfLoader() };
    return live;
  };
  const stopLive = () => {
    liveToken++; // invalidate any in-flight load / running loop
    if (liveRaf) { cancelAnimationFrame(liveRaf); liveRaf = 0; }
    if (live && liveModel) { live.pivot.remove(liveModel); disposeTree(liveModel); liveModel = null; }
    live?.canvas.classList.remove("on");
  };
  const startLive = (c: CarOption) => {
    const L = ensureLive();
    detailCard.querySelector(".gdcard-win")?.appendChild(L.canvas); // move the shared canvas into this card
    L.pivot.rotation.set(0, HERO_YAW, 0);
    const token = ++liveToken;
    L.loader.load(c.url, (gltf) => {
      const model = gltf.scene;
      if (token !== liveToken) { disposeTree(model); return; } // superseded by a newer open/close
      model.rotation.y = MODEL_YAW + (c.yaw ?? 0);
      const sph = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
      model.scale.setScalar((1 / (sph.radius || 1)) * (c.scale ?? 1));
      const ctr = new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
      model.position.set(-ctr.x, -ctr.y, -ctr.z);
      model.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => { if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) (m as THREE.MeshStandardMaterial).envMapIntensity = 0.7; }); });
      L.pivot.add(model); liveModel = model; L.canvas.classList.add("on");
      detailCard.querySelector(".gdcard-art")?.classList.add("hide"); // drop the placeholder PNG so only the live car shows
      let last = 0;
      const loop = (t: number) => {
        if (token !== liveToken) return;
        const dt = last ? Math.min(0.05, (t - last) / 1000) : 0; last = t;
        L.pivot.rotation.y += dt * 0.5;
        L.renderer.render(L.scene, L.cam);
        liveRaf = requestAnimationFrame(loop);
      };
      liveRaf = requestAnimationFrame(loop);
    }, undefined, (err) => { console.warn("[garage] live GLB failed:", c.url, err); });
  };

  const closeDetail = () => {
    stopLive();
    detailCar = null;
    detailScrim.classList.remove("on");
    detailCard.style.transform = "";
    if (detailPoll) { clearInterval(detailPoll); detailPoll = 0; }
  };
  const openDetail = (c: CarOption, i: number, gridEl: HTMLElement) => {
    detailCar = c;
    const displayName = carDisplayName(c);
    const rarity = c.rarity ?? 1;
    const t = tierOf(rarity);
    const p = c.power;
    const ab = p
      ? `<span class="gdcard-ab-ic">${icon(p.icon, 18)}</span><span class="gdcard-ab-tx"><span class="gdcard-ab-nm">${p.name}</span><span class="gdcard-ab-ds">${p.desc}</span></span>`
      : `<span class="gdcard-ab-tx"><span class="gdcard-ab-nm" style="color:var(--mut)">Stock</span><span class="gdcard-ab-ds">no special ability — pure drive</span></span>`;
    const holo = rarity >= 4 ? `<div class="gdcard-holo"></div><div class="gdcard-shine"></div>` : "";
    detailCard.style.setProperty("--tier", mutedHex(t.color)); // the frame is printed in the muted tier colour
    detailCard.innerHTML =
      `<div class="gdcard-face">` +
        `<div class="gdcard-glare"></div>` +
        `<button class="gdcard-x" data-dact="close" aria-label="Back">${backIcon(18)}</button>` +
        `<div class="gdcard-head"><span class="gdcard-name">${displayName}</span><span class="gdcard-rar">${gems(rarity)}</span></div>` +
        `<div class="gdcard-tier" style="color:${inkTone(t.color)}"><span>${t.name}</span></div>` +
        `<div class="gdcard-win">${holo}<img class="gdcard-art" alt="${displayName}"></div>` +
        `<div class="gdcard-ab">${ab}</div>` +
        `<button class="gdcard-equip torn kraft${busy ? " dis" : ""}" data-dact="equip">${busy ? "ROUND LIVE — CASH OUT TO SWITCH" : "EQUIP"}</button>` +
      `</div>`;
    const dart = detailCard.querySelector(".gdcard-art") as HTMLImageElement;
    const setArt = () => { const src = cards[i].art?.src; if (src) { dart.src = src; return true; } return false; };
    if (!setArt()) detailPoll = window.setInterval(() => { if (setArt()) { clearInterval(detailPoll); detailPoll = 0; } }, 160);
    (detailCard.querySelector('[data-dact="equip"]') as HTMLButtonElement).onclick = () => { if (busy) return; select(gridEl, c); closeDetail(); };
    (detailCard.querySelector('[data-dact="close"]') as HTMLButtonElement).onclick = closeDetail;
    startLive(c); // lazy live-3D fades in over the static PNG
    detailScrim.classList.add("on");
  };
  detailScrim.addEventListener("click", (e) => { if (e.target === detailScrim) closeDetail(); });
  detailCard.addEventListener("pointermove", (e) => {
    const r = detailCard.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    detailCard.style.transform = `rotateY(${((px - 0.5) * 12).toFixed(2)}deg) rotateX(${((0.5 - py) * 12).toFixed(2)}deg)`;
    const g = detailCard.querySelector(".gdcard-glare") as HTMLElement | null;
    if (g) { g.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`); g.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`); }
  });
  detailCard.addEventListener("pointerleave", () => { detailCard.style.transform = ""; });

  const menuButton = document.createElement("button");
  menuButton.type = "button";
  menuButton.setAttribute("aria-label", "Open menu");
  menuButton.className = "panel";
  menuButton.style.cssText = ["width:42px", "height:42px", "padding:0", "display:grid", "place-items:center", "border-radius:var(--r)", "cursor:pointer"].join(";"); // paper look comes from .panel
  menuButton.innerHTML = `<span style="display:flex;flex-direction:column;gap:5px;width:18px">
    <span style="height:2px;background:var(--ink);border-radius:2px"></span>
    <span style="height:2px;background:var(--ink);border-radius:2px"></span>
    <span style="height:2px;background:var(--ink);border-radius:2px"></span>
  </span>`;

  const setView = (v: View) => {
    view = v;
    menuPanel.style.display = v === "menu" ? "flex" : "none";
    garagePanel.style.display = v === "garage" ? "flex" : "none";
    worldsPanel.style.display = v === "worlds" ? "flex" : "none";
    if (v === "garage") { renderArt(); updateBusyUI(); }
    if (v === "worlds") renderWorlds(); // reflect the active skin + highlight it
    if (v === "menu") refreshMenu(); // reflect current Music/SFX volumes each time the menu shows
  };

  const open = () => {
    overlay.style.display = "flex";
    menuButton.style.display = "none";
    setHudMenuMode(parent, wrap, true);
    applyShowroom(); // reopening via the hamburger in the garage keeps the translucent backdrop
    setView("menu");
  };
  const close = (reason: "dismiss" | "chain" = "dismiss") => {
    overlay.style.display = "none";
    setHudMenuMode(parent, wrap, false);
    menuButton.style.display = "grid"; // the menu button is always available
    // reason "dismiss" (✕/Esc/backdrop) → the lobby/showroom may fully close; "chain" (Upgrades/
    // Logout) opens another panel over the same place, so the showroom must stay standing
    onClose?.(reason);
  };

  // any-finger tap (the ☰ opener); every other carpicker onclick is an overlay control, left as-is.
  // In the native app the ☰ opens the app's own menu instead of this one.
  onTap(menuButton, () => { if (isNativeShell()) postNative({ t: "open", screen: "menu" }); else open(); });
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || overlay.style.display === "none") return;
    if (detailScrim.classList.contains("on")) { closeDetail(); return; }
    // the app's menu replaces this one, so Esc (Android back) never steps back into it there
    if (view === "menu" || isNativeShell()) close(); else setView("menu");
  });
  overlay.addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("[data-act],[data-go],[data-toggle],[data-world]") as HTMLElement | null;
    if (!t) return;
    if (t.dataset.world !== undefined) { if (t.classList.contains("locked")) return; worlds?.set(t.dataset.world); renderWorlds(); return; } // switch level skin (sealed skins ignore the tap), stay open
    if (t.dataset.act === "style") { menuFeatures.style?.toggle(); return; } // cycle art style, stay open (label re-syncs via subscribe)
    if (t.dataset.act === "history") { close("chain"); menuButton.focus(); menuFeatures.onHistory?.(); return; }
    if (t.dataset.act === "access-code") { close("chain"); menuButton.focus(); menuFeatures.onAccessCode?.(); return; }
    if (t.dataset.act === "driver-name") { close("chain"); menuButton.focus(); menuFeatures.driverName?.edit(); return; }
    if (t.dataset.act === "close") close();
    else if (t.dataset.act === "back") setView("menu");
    else if (t.dataset.act === "upgrades") { close("chain"); onUpgrades?.(); }
    else if (t.dataset.act === "logout") { close("chain"); onLogout?.(); }
    else if (t.dataset.act === "howto") { close(); parent.dispatchEvent(new CustomEvent("raider:howto")); }
    else if (t.dataset.go) setView(t.dataset.go as View);
  });

  overlay.appendChild(menuPanel);
  overlay.appendChild(garagePanel);
  overlay.appendChild(worldsPanel);
  overlay.appendChild(detailScrim);
  wrap.appendChild(menuButton);
  wrap.appendChild(overlay);
  parent.appendChild(wrap);

  return {
    el: wrap,
    setBusy(b: boolean) { busy = b; updateBusyUI(); },
    openGarage() { wrap.style.display = "block"; open(); setView("garage"); },
    openWorlds() { open(); setView("worlds"); },
    grant(name: string) {
      const idx = cars.findIndex((c) => c.name === name);
      if (idx < 0 || !cars[idx].locked) return; // unknown car or already owned
      cars[idx].locked = false;
      cards[idx] = fillCard(grid.children[idx] as HTMLElement, cars[idx], idx);
      invalidateArt(); renderArt(); // re-render owned card art (the newly-unlocked one now included)
    },
    reconcileOwnership(owns) {
      let changed = false;
      cars.forEach((c, i) => {
        const locked = poolable(c) && !owns(c.name);
        if (!!c.locked === locked) return;
        c.locked = locked;
        cards[i] = fillCard(grid.children[i] as HTMLElement, c, i);
        changed = true;
      });
      if (!changed) return;
      invalidateArt();
      if (detailCar?.locked) closeDetail();
      if (selectedCar?.locked) {
        selectedEl = null;
        selectedCar = null;
        const firstOpen = cars.findIndex((c) => !c.locked && !c.comingSoon);
        if (firstOpen >= 0) select(grid.children[firstOpen] as HTMLElement, cars[firstOpen], true);
      }
      if (view === "garage") renderArt();
    },
    isOpen: () => overlay.style.display !== "none",
    // on: the hamburger takes the price chip's top-row slot; off: the below-graph row (base+134 = 144 on desktop)
    setMenuTop(on: boolean) { wrap.style.top = on ? "max(10px,env(safe-area-inset-top))" : "calc(max(10px,env(safe-area-inset-top)) + 134px)"; },
    setShowroom(on: boolean) { showroom = on; applyShowroom(); },
  };
}
