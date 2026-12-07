/**
 * First-launch identity gate — pick a driver name, then ride as guest or sign in.
 * Guests get straight onto the strip (the wallet stays lazy: their first GO pops the
 * login exactly like today). The name is social identity from second one: it's what
 * the jumbotron prints and what a presence tag will show over the car later.
 */

import { ACTIVE_STAKE_CURRENCY } from "../core/stake-currency";

export interface Identity { name: string; mode: "guest" | "privy" }

export interface IdentityGate {
  el: HTMLElement;
  close(): void;
}

/** normalize a driver name: trim, lowercase; 3-16 chars of [a-z0-9_] — or null */
export function validateName(raw: string): string | null {
  const name = raw.trim().toLowerCase();
  return /^[a-z0-9_]{3,16}$/.test(name) ? name : null;
}

const IDENT_KEY = "raider.identity";
const NAME_ERROR = "3-16 characters: letters, numbers, underscores";

export function loadIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem(IDENT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return typeof p?.name === "string" && validateName(p.name) ? { name: p.name, mode: p.mode === "privy" ? "privy" : "guest" } : null;
  } catch { return null; }
}

export function saveIdentity(id: Identity): void {
  try { localStorage.setItem(IDENT_KEY, JSON.stringify(id)); } catch { /* private mode — gate shows again next boot */ }
}

/** log out / switch driver: forget who this is so the gate greets the next boot too */
export function clearIdentity(): void {
  try { localStorage.removeItem(IDENT_KEY); } catch { /* ignore */ }
}

export function createIdentityGate(
  parent: HTMLElement,
  opts: {
    /** guests need a driver name — it's all they are */
    onGuest(name: string): void;
    /** run the wallet sign-in. The name is OPTIONAL here (null = none typed): sign-in is
     *  the wallet's email/social auth, not the name — the caller derives a default. */
    onSignIn(name: string | null): Promise<boolean>;
    /** pre-fill the name field (re-opening the gate as an existing rider) */
    prefill?: string;
    /** when set, the gate gets a ✕ (an existing rider peeked at it — let them back out) */
    onDismiss?: () => void;
  },
): IdentityGate {
  const el = document.createElement("div");
  el.style.cssText = [
    "position:fixed", "inset:0", "z-index:30", "display:flex", "align-items:center", "justify-content:center",
    "background:rgba(42,37,32,.35)", "backdrop-filter:blur(3px)", "pointer-events:auto",
    "padding:max(20px,env(safe-area-inset-top)) 18px max(20px,env(safe-area-inset-bottom))",
  ].join(";");

  const card = document.createElement("div");
  card.className = "panel";
  card.style.cssText = "position:relative;width:min(400px,94vw);max-height:calc(100dvh - max(20px,env(safe-area-inset-top)) - max(20px,env(safe-area-inset-bottom)));overflow-y:auto;box-sizing:border-box;padding:22px 20px 18px;border-radius:var(--r);background:var(--grain),var(--raised);box-shadow:var(--shadow);text-align:center;display:flex;flex-direction:column;gap:13px";
  card.innerHTML =
    (opts.onDismiss ? `<button id="idclose" type="button" aria-label="Close"
      style="position:absolute;top:10px;right:10px;width:32px;height:32px;padding:0;display:grid;place-items:center;border-radius:6px;border:1px solid var(--line2);background:var(--raised);box-shadow:0 2px 0 var(--line2);color:var(--ink2);cursor:pointer;font:700 14px/1 var(--font)">✕</button>` : "") +
    `<style>
  #idsignin.identity-primary:focus-visible {
    outline:none;
    box-shadow:inset 0 0 0 3px var(--ink),inset 0 0 0 5px var(--raised);
    --tf:var(--ink);
  }
  #idguest.identity-secondary:focus-visible,
  #idname:focus-visible {
    outline:2px solid var(--cyan);
    outline-offset:3px;
  }
  /* a ripped cream sheet (.torn): colour via --tb, never background/border/box-shadow */
  #idguest.identity-secondary {
    width:100%;
    min-height:44px;
    padding:11px 13px;
    color:var(--ink2);
    cursor:pointer;
    font:700 12px var(--font);
    letter-spacing:.1em;
  }
  #idsignin:disabled,
  #idguest:disabled { cursor:progress; }
  #idsignin:disabled { --tb:var(--faint); }
</style>` +
    `<div class="num" style="font-size:26px;letter-spacing:.14em;color:var(--ink);font-weight:800">PAPERWHEELS</div>` +
    `<label for="idname" class="lbl" style="letter-spacing:.08em;color:var(--ink2)">driver name · optional for sign in</label>` +
    `<input id="idname" maxlength="16" autocomplete="off" spellcheck="false" aria-describedby="idmsg" placeholder="e.g. liq_dodger"
      style="width:100%;box-sizing:border-box;padding:13px 14px;border-radius:6px;border:1px solid var(--line2);background:var(--raised);box-shadow:0 2px 0 var(--line2);color:var(--ink);font:700 17px var(--font);letter-spacing:.06em;text-align:center"/>` +
    `<div id="idmsg" class="lbl" role="status" aria-live="polite" style="min-height:13px;color:var(--neg)"></div>` +
    `<button id="idsignin" class="cta identity-primary" type="button" style="width:100%"><span></span><span id="idsigninlabel">SIGN IN</span></button>` +
    `<div class="lbl" style="color:var(--pos);letter-spacing:.1em;line-height:1.45">save progress · collect cars · play for real ${ACTIVE_STAKE_CURRENCY.symbol}</div>` +
    `<div style="height:1px;background:var(--line);margin:1px 0"></div>` +
    `<button id="idguest" class="identity-secondary torn" type="button">RIDE AS GUEST</button>` +
    `<div class="lbl" style="color:var(--mut);letter-spacing:.1em">practice mode · no wallet required</div>` +
    `<div class="lbl" style="opacity:.75;line-height:1.6">driver name required for guests<br>hold the road to drive · park at <b style="color:var(--pos)">TRACK</b> to race</div>`;
  el.appendChild(card);
  parent.appendChild(el);

  const input = card.querySelector("#idname") as HTMLInputElement;
  const msg = card.querySelector("#idmsg") as HTMLElement;
  const guestBtn = card.querySelector("#idguest") as HTMLButtonElement;
  const signBtn = card.querySelector("#idsignin") as HTMLButtonElement;
  const signLabel = card.querySelector("#idsigninlabel") as HTMLSpanElement;

  const takeName = (): string | null => {
    const name = validateName(input.value);
    if (!name) {
      msg.textContent = NAME_ERROR;
      input.focus();
      return null;
    }
    return name;
  };

  const setBusy = (busy: boolean) => {
    guestBtn.disabled = busy; signBtn.disabled = busy;
    signLabel.textContent = busy ? "CONNECTING…" : "SIGN IN";
    el.style.opacity = busy ? "0.85" : "1";
  };

  const close = () => {
    el.remove();
    document.removeEventListener("keydown", onEscape);
    // The Privy sign-in flow mounts a cross-origin iframe (auth.privy.io). If it keeps keyboard
    // focus after the modal closes, driving keys are delivered to the IFRAME, not the game's
    // window handlers — WASD goes dead in the lobby AND the race until you click the canvas.
    // Blur a lingering focused iframe so keyboard control returns to the game immediately.
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae.tagName === "IFRAME") ae.blur();
  };

  guestBtn.onclick = () => {
    const name = takeName();
    if (!name) return;
    opts.onGuest(name);
    close();
  };
  signBtn.onclick = async () => {
    // sign-in doesn't need a name — but if one was typed, it must be valid (it'll be kept)
    let name: string | null = null;
    if (input.value.trim()) {
      name = takeName();
      if (!name) return;
    }
    msg.textContent = "";
    setBusy(true);
    try {
      if (await opts.onSignIn(name)) { close(); return; }
      msg.textContent = "Sign-in didn't finish — try again, or ride as guest.";
    } catch {
      msg.textContent = "Sign-in didn't finish — try again, or ride as guest.";
    }
    setBusy(false);
  };
  input.addEventListener("input", () => {
    if (msg.textContent === NAME_ERROR && (!input.value.trim() || validateName(input.value))) msg.textContent = "";
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") guestBtn.click(); e.stopPropagation(); });
  input.addEventListener("keyup", (e) => e.stopPropagation());
  if (opts.prefill) input.value = opts.prefill;
  const closeBtn = card.querySelector("#idclose") as HTMLButtonElement | null;
  if (closeBtn && opts.onDismiss) {
    closeBtn.onclick = () => { opts.onDismiss!(); close(); };
    document.addEventListener("keydown", onEscape);
  }
  // Escape (Android back, in the app) backs out the way the ✕ does, where there is one
  function onEscape(e: KeyboardEvent) { if (e.key === "Escape") closeBtn?.click(); }
  setTimeout(() => input.focus(), 50);

  return { el, close };
}
