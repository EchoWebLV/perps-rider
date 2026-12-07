import { sol3 } from "../core/money";
import { ACTIVE_STAKE_CURRENCY, type StakeCurrency } from "../core/stake-currency";
import { onTap } from "./tap";

export interface Hud {
  root: HTMLElement;
  tachMount: HTMLElement;
  ctrlMount: HTMLElement;
  goMount: HTMLElement;
  highwayMount: HTMLElement;
  pedalMount: HTMLElement;
  miniCanvas: HTMLCanvasElement;
  setPrice(px: number, live: boolean): void;
  setBalance(b: number): void;
  onAsset(cb: (asset: string) => void): void;
  setActiveAsset(asset: string): void;
  setMultiplier(equity: number, phase: "idle" | "live" | "settled" | "liquidated"): void;
  setTimer(secLeft: number, live: boolean): void;
  setOpenPosition(open: boolean): void;
  setStatus(text: string): void;
  /** cruise chrome: hide the whole trading cluster (price chip, timer, ×N, the graph) —
   *  cruising the strip keeps ONLY the balance chip (+ the hamburger, owned elsewhere) */
  setMinimal(on: boolean): void;
  /** guest practice mode: the money chip reads "practice" instead of a SOL balance
   *  (tapping it is the sign-in upsell — wired via onWallet) */
  setTryMode(on: boolean): void;
  /** tapping the balance chip opens the wallet page */
  onWallet(cb: () => void): void;
}

// Race HUD top: ONE bar (balance · coins · paper … home · ☰), the 70px price chart under it carrying
// the market tabs + price, and the ×N with the timer tucked under it. The bottom dock is unchanged
// (speedometer beside LONG/SHORT + stake, GO/BAIL under them). coins/scrap/mapbutton mount into the
// bar's #tally / #navslot; the ☰ (#menuwrap, carpicker.ts) is pinned over #menuslot by play/index.html.
const T = "max(10px,env(safe-area-inset-top))";
const SIDE = "left:max(10px,env(safe-area-inset-left));right:max(10px,env(safe-area-inset-right))";

// One-shot <style> for the countdown's final-10s pulse (guarded so many HUD mounts share it).
let timerPulseInjected = false;
function injectTimerPulse(): void {
  if (timerPulseInjected || typeof document === "undefined" || !document.head) return;
  const style = document.createElement("style");
  style.textContent = "@keyframes hudTimerPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.13)}}";
  document.head.appendChild(style);
  timerPulseInjected = true;
}

export function createHud(parent: HTMLElement, currency: StakeCurrency = ACTIVE_STAKE_CURRENCY): Hud {
  parent.innerHTML = `
    <div id="hudtop" style="position:absolute;top:${T};${SIDE};display:flex;flex-direction:column;gap:6px">
      <div id="topbar" style="display:flex;align-items:center;gap:5px;height:40px">
        <div id="balchip" class="pe panel pill" style="cursor:pointer" aria-label="Open wallet">
          <span class="lbl" style="display:none">guest</span>
          <span id="bal" class="num">0.000 ${currency.symbol}</span>
          <span id="baladd" style="display:grid;place-items:center;width:17px;height:17px;border-radius:50%;font-size:14px;font-weight:700;line-height:0;color:var(--raised);background:var(--kraft);box-shadow:0 1px 0 var(--kraft2)">+</span>
        </div>
        <div id="tally" style="display:flex;gap:5px"></div>
        <div style="flex:1"></div>
        <div id="navslot" style="display:flex;gap:5px"></div>
        <div id="menuslot" style="flex:none;width:40px;height:40px"></div>
      </div>
      <div id="minipanel" class="panel" style="position:relative;height:70px;overflow:hidden;padding:0">
        <canvas id="mini" style="width:100%;height:100%;display:block"></canvas>
        <div class="pe" style="position:absolute;top:5px;left:6px;display:flex;gap:4px">
          <div class="atab" data-asset="BTC">BTC</div>
          <div class="atab" data-asset="ETH">ETH</div>
          <div class="atab" data-asset="SOL">SOL</div>
        </div>
        <div id="pxchip" style="position:absolute;top:4px;right:6px;display:flex;align-items:baseline;gap:6px;white-space:nowrap;padding:1px 5px;border-radius:5px;background:var(--raised)">
          <span class="lbl"><span id="asset">SOL</span> · <span id="feed" style="color:var(--gold)">connecting</span></span>
          <span id="solpx" class="num" style="font-size:14px">$—</span>
        </div>
      </div>
    </div>

    <div id="ctr" style="position:absolute;left:0;right:0;top:calc(${T} + 130px);display:flex;flex-direction:column;align-items:center;gap:5px;pointer-events:none">
      <div id="multi" class="num" style="font-size:clamp(44px,13vw,58px);line-height:1;letter-spacing:.02em;-webkit-text-stroke:2.5px var(--raised);text-stroke:2.5px var(--raised);paint-order:stroke;color:var(--pos);text-shadow:0 3px 0 rgba(42,37,32,.22)">×1.00</div>
      <div id="tmrchip" class="panel" style="padding:3px 11px;border-radius:999px">
        <span id="timer" class="num" style="font-size:13px;letter-spacing:.1em;color:var(--mut)">1:00</span></div>
    </div>

    <div id="dock" class="pe" style="position:absolute;left:50%;transform:translateX(-50%);bottom:max(28px,env(safe-area-inset-bottom));width:min(448px,96%);display:flex;flex-direction:column;gap:9px">
      <div id="status" class="lbl" style="text-align:center;letter-spacing:.08em;color:var(--ink2);min-height:13px;text-shadow:0 1px 0 rgba(250,246,237,.85)"></div>
      <div style="display:flex;gap:10px;align-items:flex-end">
        <div id="driveCol" style="flex:1;display:flex;flex-direction:column">
          <div id="tachMount"></div>
          <div id="pedalMount"></div>
        </div>
        <div id="ctrlMount" style="flex:1;display:flex;flex-direction:column;gap:8px;justify-content:center"></div>
      </div>
      <div id="highwayMount"></div>
      <div id="goMount"></div>
    </div>`;

  const q = (s: string) => parent.querySelector(s) as HTMLElement;
  const bal = q("#bal"), px = q("#solpx"), feed = q("#feed"), multi = q("#multi"),
    status = q("#status"), assetEl = q("#asset"), timer = q("#timer"), balchip = q("#balchip");
  const tabs = Array.from(parent.querySelectorAll<HTMLElement>(".atab"));

  // Last-written values for the setters the rAF loop hits at 60fps (price/multiplier/timer).
  // Most frames the strings are unchanged (idle price, 1s timer granularity) — skipping the
  // identical DOM/style writes keeps text/CSSOM churn out of the WebView's frame budget.
  let lastPx = "", lastFeed = "", lastMulti = "", lastMultiCol = "", lastTimer = "", lastTimerCol = "";
  let lastTimerUrgent = false; // final-10s red-pulse state (toggled only on the transition, not per-frame)
  let openPosition = false;

  return {
    root: parent,
    tachMount: q("#tachMount"),
    ctrlMount: q("#ctrlMount"),
    goMount: q("#goMount"),
    highwayMount: q("#highwayMount"),
    pedalMount: q("#pedalMount"),
    miniCanvas: q("#mini") as HTMLCanvasElement,
    setPrice(p, live) {
      // ~7 significant digits on every asset: SOL ticks move fractions of a cent, BTC whole dollars
      const t = "$" + (p ? p.toFixed(p >= 10_000 ? 2 : p >= 1_000 ? 3 : 4) : "—");
      if (t !== lastPx) { lastPx = t; px.textContent = t; }
      const f = live ? "live" : "connecting"; // never a made-up price: no live feed reads as connecting
      if (f !== lastFeed) { lastFeed = f; feed.textContent = f; feed.style.color = live ? "var(--pos)" : "var(--gold)"; }
    },
    setBalance(b) { bal.textContent = sol3(b); }, // centi-SOL units → "0.917 SOL"
    // wired once (main.ts calls onAsset a single time) — onTap uses addEventListener, which would
    // STACK on repeat calls, unlike the old idempotent onclick assignment. Single-caller by design.
    onAsset(cb) { for (const t of tabs) onTap(t, () => cb(t.dataset.asset!)); },
    setActiveAsset(a) {
      assetEl.textContent = a;
      for (const t of tabs) {
        const on = t.dataset.asset === a;
        t.style.borderColor = on ? "var(--ink)" : "var(--line)";
        t.style.color = on ? "var(--raised)" : "var(--ink2)";
        t.style.background = on ? "var(--ink)" : "var(--raised)";
      }
    },
    setMultiplier(equity, phase) {
      const t = "×" + equity.toFixed(2);
      if (t !== lastMulti) { lastMulti = t; multi.textContent = t; }
      const col = phase === "liquidated" ? "var(--neg)" : phase === "settled" ? (equity >= 1 ? "var(--pos)" : "var(--gold)") : equity >= 1 ? "var(--pos)" : "var(--neg)";
      if (col !== lastMultiCol) { lastMultiCol = col; multi.style.color = col; }
    },
    setTimer(secLeft, live) {
      if (openPosition) {
        if (lastTimer !== "OPEN") { lastTimer = "OPEN"; timer.textContent = "OPEN"; }
        if (lastTimerCol !== "var(--pos)") { lastTimerCol = "var(--pos)"; timer.style.color = "var(--pos)"; }
        if (lastTimerUrgent) {
          lastTimerUrgent = false;
          timer.style.display = "";
          timer.style.animation = "";
          timer.style.textShadow = "";
        }
        return;
      }
      const s = Math.max(0, Math.ceil(secLeft));
      const t = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
      if (t !== lastTimer) { lastTimer = t; timer.textContent = t; }
      // dim when idle; colour-coded by urgency once a round is live. The final 10s go RED + a soft pulse.
      const urgent = live && s > 0 && s <= 10;
      const col = !live ? "var(--mut)" : s > 20 ? "var(--pos)" : s > 10 ? "var(--gold)" : "var(--neg)";
      if (col !== lastTimerCol) { lastTimerCol = col; timer.style.color = col; }
      if (urgent !== lastTimerUrgent) { // toggle the pulse only on the boundary, not every frame
        lastTimerUrgent = urgent;
        if (urgent) injectTimerPulse();
        timer.style.display = urgent ? "inline-block" : ""; // inline-block so the scale transform applies
        timer.style.animation = urgent ? "hudTimerPulse 1s ease-in-out infinite" : "";
      }
    },
    setOpenPosition(open) {
      openPosition = open;
      lastTimer = "";
      lastTimerCol = "";
      if (open) {
        lastTimer = "OPEN";
        lastTimerCol = "var(--pos)";
        timer.textContent = "OPEN";
        timer.style.color = "var(--pos)";
      }
    },
    setStatus(t) { status.textContent = t; },
    setTryMode(on) {
      const label = balchip.querySelector(".lbl") as HTMLElement | null;
      const add = balchip.querySelector("#baladd") as HTMLElement | null;
      // one-line pill: only a guest gets a label ("guest practice"); a balance reads on its own (+ the kraft +)
      if (label) label.style.display = on ? "" : "none";
      if (add) add.style.display = on ? "none" : "grid";
      if (on) bal.textContent = "practice";
    },
    setMinimal(on) {
      // restore each element's own display (#pxchip and #ctr are flex boxes, "" would drop that)
      q("#pxchip").style.display = on ? "none" : "flex";
      q("#tmrchip").style.display = on ? "none" : "";
      q("#ctr").style.display = on ? "none" : "flex";
      q("#minipanel").style.display = on ? "none" : "";
      q("#dock").style.display = on ? "none" : "flex";
    },
    onWallet(cb) { balchip.onclick = cb; },
  };
}
