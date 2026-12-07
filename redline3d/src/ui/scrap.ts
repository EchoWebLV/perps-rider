import { coinLabel } from "../core/coins";

// The scrap chip, shown to players as PAPER (PaperWheels) — a sibling of the coin chip. Scrap is
// caught while driving (every 3rd–5th pickup comes up as paper instead of a coin) and from crate
// melts; it's spent on leverage upgrades and later at the Paper Mill. Code and saves keep "scrap".
export interface ScrapCounter {
  set(total: number, animate?: boolean): void;
  /** Show or hide the counter. */
  setVisible(visible: boolean): void;
  /** kept for callers: the counter sits in the top bar in both the lobby and the race now */
  setLobbyPosition(lobby: boolean): void;
}

let stylesInjected = false;
function injectScrapStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  // pops on a pickup and is still otherwise (an endless glow repainted the whole WebView, see coins.ts)
  s.textContent = `
    @keyframes scrapPopGlow{
      0%{transform:scale(1)}
      36%{transform:scale(1.22)}
      100%{transform:scale(1)}
    }
    .scrap-total{display:inline-block;transform-origin:center center}
    .scrap-total.scrap-pop{animation:scrapPopGlow .42s ease-out}
  `;
  document.head.appendChild(s);
}

export function createScrapCounter(parent: HTMLElement): ScrapCounter {
  injectScrapStyles();
  const wrap = document.createElement("div");
  wrap.className = "pe panel pill";
  wrap.setAttribute("aria-label", "Paper collected");
  // a one-line pill beside the coins in the HUD's top bar (#tally, hud.ts) — lobby and race alike
  wrap.style.cssText = "flex:none;gap:5px;padding:0 9px";

  wrap.innerHTML = `
    <svg width="13" height="15" viewBox="0 0 13 15" aria-hidden="true"><path d="M1 1h7.5L12 4.5V14H1z" fill="#FAF6ED" stroke="#2A2520" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.5 1v3.5H12" fill="none" stroke="#2A2520" stroke-width="1.2"/><path d="M3.5 7.5h6M3.5 10h6" stroke="#A39686" stroke-width="1.1"/></svg>
    <span id="scrapTotal" class="num scrap-total" style="font-size:14px;color:var(--ink)">0</span>`;

  const totalEl = wrap.querySelector("#scrapTotal") as HTMLElement;
  let previous = 0;
  (parent.querySelector?.("#tally") as HTMLElement | null ?? parent).appendChild(wrap);

  return {
    set(total, animate = true) {
      totalEl.textContent = coinLabel(total);
      if (animate && total > previous) {
        totalEl.classList.remove("scrap-pop");
        void totalEl.offsetWidth; // restart the pop animation
        totalEl.classList.add("scrap-pop");
      }
      previous = total;
    },
    setVisible(visible) { wrap.style.display = visible ? "inline-flex" : "none"; },
    setLobbyPosition() { /* the top bar holds it in both modes */ },
  };
}
