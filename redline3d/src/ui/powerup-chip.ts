import { POWERUP_NAMES, type PowerUpChip } from "../core/powerups";

// The road power-up chip: a pill under the round timer (#ctr, the ×N / timer column) naming each
// running road effect with its seconds left, e.g. "Magnet 3.1 · Coin Rush 7.4". Not in the top bar:
// at phone width that row is full and the pill ran under the ☰. Hidden while nothing runs. Static
// apart from the numbers; the DOM is only written when the text changes.
export interface PowerupChip {
  set(chips: readonly PowerUpChip[]): void;
}

export function createPowerupChip(parent: HTMLElement): PowerupChip {
  const wrap = document.createElement("div");
  wrap.className = "panel"; // the timer chip's look, so the two read as one stack
  wrap.setAttribute("aria-label", "Power-ups running");
  wrap.style.cssText = "padding:3px 11px;border-radius:999px;display:none";
  const text = document.createElement("span");
  text.className = "num";
  text.style.cssText = "font-size:13px;color:var(--ink);white-space:nowrap";
  wrap.appendChild(text);
  (parent.querySelector?.("#ctr") as HTMLElement | null ?? parent).appendChild(wrap);

  let shown = "";
  return {
    set(chips) {
      let s = "";
      for (const c of chips) s += `${s ? " · " : ""}${POWERUP_NAMES[c.kind]} ${c.secs.toFixed(1)}`;
      if (s === shown) return;
      shown = s;
      text.textContent = s;
      wrap.style.display = s ? "inline-flex" : "none";
    },
  };
}
