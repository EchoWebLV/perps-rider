import { onTap } from "./tap";

export interface MapButton {
  el: HTMLButtonElement;
  setVisible(visible: boolean): void;
}

// home-base glyph (roof + walls + door) — "back to the lobby" reads instantly, inked line
// style consistent with the carpicker icons. Replaced the old map-pin (too generic).
const HOME_SVG =
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.6V20h13V9.6"/><path d="M10 20v-5.5h4V20"/></svg>`;

/** Home control — returns to the PaperWheels hub. Sits in the HUD top bar's #navslot (left of the ☰);
 *  without a top bar (bare mounts, tests) it pins itself to the right rail instead. Static: it had
 *  an endless box-shadow pulse, which kept the phone's WebView repainting the whole screen. */
export function createMapButton(parent: HTMLElement, onClick: () => void): MapButton {
  const slot = parent.querySelector?.("#navslot") as HTMLElement | null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pe"; // pointer-events:auto under #hud; the button styles itself inline below
  btn.setAttribute("aria-label", "Back to hub");
  btn.innerHTML = HOME_SVG;
  btn.style.cssText = [
    ...(slot ? ["flex:none"] : [
      "position:absolute",
      "top:max(10px,env(safe-area-inset-top))",
      "right:calc(max(10px,env(safe-area-inset-right)) + 45px)",
      "z-index:8",
    ]),
    "width:40px", "height:40px", "padding:0",
    "display:grid", "place-items:center",
    "border:1px solid var(--line2)",
    "border-radius:var(--r)", "cursor:pointer",
    "background:var(--raised)",
    "box-shadow:0 2px 0 var(--line2)",
    "color:var(--ink2)",
  ].join(";");
  onTap(btn, onClick);
  (slot ?? parent).appendChild(btn);

  return {
    el: btn,
    setVisible(visible) { btn.style.display = visible ? "grid" : "none"; },
  };
}
