// Presentation-only crate open: drop → shake → rip → card flip. No economics.
// PaperWheels paper: a kraft cardboard box that rips into a gold paper starburst. The caller
// injects the revealed card HTML.
import { mutedHex, inkTone } from "../render/paper-material";

export type CinematicPhase = "idle" | "drop" | "shake" | "rip" | "flip";

export interface CinematicOpts {
  color: string;
  rarity: number;
  cratePng?: string;
  revealHtml?: string;
  /** shake loops while this stays true (VRF wait). When false, finish the rip/flip. */
  pending?: () => boolean;
}

export interface CrateCinematic {
  play(opts: CinematicOpts): Promise<void>;
  phase(): CinematicPhase;
  dispose(): void;
}

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    @keyframes ccDrop{0%{transform:translateY(-42%) scale(.7);opacity:0}100%{transform:none;opacity:1}}
    @keyframes ccShake{0%,100%{transform:translateX(0) rotate(0)}25%{transform:translateX(-7px) rotate(-4deg)}75%{transform:translateX(7px) rotate(4deg)}}
    @keyframes ccRip{0%{transform:scale(1);filter:brightness(1)}40%{transform:scale(1.18);filter:brightness(1.8)}100%{transform:scale(.2);opacity:0}}
    @keyframes ccFlash{0%{opacity:0}30%{opacity:1}100%{opacity:0}}
    @keyframes ccFlip{0%{transform:rotateY(88deg) scale(.86);opacity:0}100%{transform:none;opacity:1}}
    .cc-stage{position:relative;display:grid;place-items:center;min-height:220px;perspective:900px}
    /* kraft box: darker kraft edges + lid seam, packing tape down the front, a round stamp in the
       crate's colour (--cc muted card, --ci its ink). !important: it replaces the 3D render's inline image */
    .cc-crate{width:140px;height:140px;--st:15px;border:2px solid var(--kraft2);border-radius:4px;
      background:radial-gradient(circle at 50% 68%,var(--cc,var(--sunken)) 0 var(--st),var(--ci,var(--ink)) var(--st) calc(var(--st) + 1.5px),transparent calc(var(--st) + 2px)),
        linear-gradient(rgba(232,222,200,.9),rgba(232,222,200,.9)) 50% 0/22% 46% no-repeat,
        linear-gradient(var(--kraft2),var(--kraft2)) 0 32%/100% 2px no-repeat,
        var(--grain),var(--kraft) !important;
      box-shadow:0 3px 0 var(--kraft2),0 8px 14px rgba(42,37,32,.16)}
    .cc-crate.drop{animation:ccDrop .38s cubic-bezier(.2,1.2,.3,1) both}
    .cc-crate.shake{animation:ccShake .16s linear infinite}
    .cc-crate.rip{animation:ccRip .28s ease-in forwards}
    .cc-flash{position:absolute;inset:0;margin:auto;width:220px;height:220px;background:var(--gold);opacity:0;pointer-events:none;
      clip-path:polygon(50% 0%,59.3% 15.2%,75% 6.7%,75.5% 24.5%,93.3% 25%,84.8% 40.7%,100% 50%,84.8% 59.3%,93.3% 75%,75.5% 75.5%,75% 93.3%,59.3% 84.8%,50% 100%,40.7% 84.8%,25% 93.3%,24.5% 75.5%,6.7% 75%,15.2% 59.3%,0% 50%,15.2% 40.7%,6.7% 25%,24.5% 24.5%,25% 6.7%,40.7% 15.2%)}
    .cc-flash.go{animation:ccFlash .32s ease-out}
    .cc-flip{animation:ccFlip .48s cubic-bezier(.22,1.15,.36,1) both;transform-origin:center}
  `;
  document.head.appendChild(s);
}

export function createCrateCinematic(stage: HTMLElement): CrateCinematic {
  injectStyles();
  let current: CinematicPhase = "idle";

  return {
    phase: () => current,
    dispose() { stage.replaceChildren(); current = "idle"; },
    async play(opts) {
      current = "drop";
      const shakeMs = 90 + Math.min(4, Math.max(0, opts.rarity)) * 35;
      stage.innerHTML =
        `<div class="cc-stage">` +
          `<div class="cc-crate drop${opts.cratePng ? "" : ""}" style="--cc:${mutedHex(opts.color)};--ci:${inkTone(opts.color)}${opts.cratePng ? `;background-image:url(${opts.cratePng})` : ""}"></div>` +
          `<div class="cc-flash"></div>` +
        `</div>`;
      const crate = stage.querySelector(".cc-crate") as HTMLElement;
      const flash = stage.querySelector(".cc-flash") as HTMLElement;
      await wait(380);
      current = "shake";
      crate.classList.remove("drop");
      crate.classList.add("shake");
      if (opts.pending) {
        while (opts.pending()) await wait(120);
      } else {
        await wait(shakeMs);
      }
      current = "rip";
      crate.classList.remove("shake");
      crate.classList.add("rip");
      flash.classList.add("go");
      await wait(260);
      current = "flip";
      if (opts.revealHtml) {
        stage.innerHTML = `<div class="cc-flip">${opts.revealHtml}</div>`;
        await wait(480);
      }
      current = "idle";
    },
  };
}
