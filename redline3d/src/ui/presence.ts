import type { PresenceEmoteKind } from "../core/presence";

export type PresenceState = "offline" | "connecting" | "live";

export interface PresenceHud {
  setVisible(visible: boolean): void;
  setState(state: PresenceState, count: number): void;
  pulse(kind: PresenceEmoteKind): void;
}

/** Lobby-only presence readout. Emote buttons were emoji and are gone — home is the side control. */
export function createPresenceHud(
  parent: HTMLElement,
  _onEmote: (kind: PresenceEmoteKind) => void,
): PresenceHud {
  const status = document.createElement("div");
  status.dataset.presenceStatus = "1";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  status.style.cssText = [
    "position:absolute",
    "top:max(10px,env(safe-area-inset-top))",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:7",
    "display:none",
    "pointer-events:none",
    "padding:7px 10px",
    "border:1px solid rgba(45,95,58,.42)",
    "border-radius:6px",
    "background:var(--grain),var(--panel)",
    "box-shadow:0 2px 0 var(--line2)",
    "color:var(--pos)",
    "font:800 10px/1 var(--font)",
    "letter-spacing:.1em",
    "font-variant-numeric:tabular-nums",
  ].join(";");
  status.style.display = "none";
  status.textContent = "LIVE OFFLINE";

  parent.appendChild(status);

  return {
    setVisible(visible) {
      status.style.display = visible ? "block" : "none";
    },
    setState(state, liveCount) {
      if (state === "live") {
        status.textContent = `LIVE ${liveCount}`;
        status.style.color = "var(--pos)";
        return;
      }
      status.textContent = state === "connecting" ? "CONNECTING" : "LIVE OFFLINE";
      status.style.color = state === "connecting" ? "var(--gold)" : "var(--mut)";
    },
    pulse() { /* HUD emotes removed — 3D ghosts can still pulse via the lobby renderer */ },
  };
}
