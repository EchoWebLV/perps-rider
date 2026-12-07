import { coinLabel, coinPulseClass } from "../core/coins";

export interface CoinCounter {
  set(total: number, animate?: boolean): void;
  /** Show or hide the counter. */
  setVisible(visible: boolean): void;
  /** kept for callers: the counter sits in the top bar in both the lobby and the race now */
  setLobbyPosition(lobby: boolean): void;
}

let stylesInjected = false;
function injectCoinStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  // the count only moves when it goes up: an always-running glow kept the phone's WebView
  // repainting the whole screen ~77 times a second through a 30fps race
  s.textContent = `
    @keyframes coinPopGlow{
      0%{transform:scale(1)}
      36%{transform:scale(1.24)}
      100%{transform:scale(1)}
    }
    .coin-total{display:inline-block;transform-origin:center center}
    .coin-total.coin-pop{animation:coinPopGlow .42s ease-out}
  `;
  document.head.appendChild(s);
}

export function createCoinCounter(parent: HTMLElement): CoinCounter {
  injectCoinStyles();
  const wrap = document.createElement("div");
  wrap.className = "pe panel pill";
  wrap.setAttribute("aria-label", "Coins collected");
  // a one-line pill in the HUD's top bar (#tally, hud.ts) — same spot in the lobby and the race
  wrap.style.cssText = "flex:none;gap:5px;padding:0 9px";

  wrap.innerHTML = `
    <span aria-hidden="true" style="display:grid;place-items:center;width:15px;height:15px;border-radius:50%;background:var(--gold);border:1.5px solid var(--ink);font-size:9px;font-weight:800;line-height:1;color:var(--ink)">$</span>
    <span id="coinTotal" class="num coin-total" style="font-size:14px;color:var(--ink)">0</span>`;

  const totalEl = wrap.querySelector("#coinTotal") as HTMLElement;
  let previous = 0;
  (parent.querySelector?.("#tally") as HTMLElement | null ?? parent).appendChild(wrap);

  return {
    set(total, animate = true) {
      totalEl.textContent = coinLabel(total);
      const pulse = animate ? coinPulseClass(previous, total) : "";
      if (pulse) {
        totalEl.classList.remove(pulse);
        void totalEl.offsetWidth;
        totalEl.classList.add(pulse);
      }
      previous = total;
    },
    setVisible(visible) { wrap.style.display = visible ? "inline-flex" : "none"; },
    setLobbyPosition() { /* the top bar holds it in both modes */ },
  };
}
