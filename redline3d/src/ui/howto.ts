import { browserStore, type KvStore } from "../core/identity";

// First-run onboarding walkthrough: a 5-card paged explainer in plain player terms, reusing the
// game's real on-screen labels. Shown once to new players (flag below) and from the hamburger menu.
const KEY = "raider.howto.v1";
const seenKey = (namespace?: string): string => namespace ? `${KEY}:${namespace}` : KEY;

/** true once this guest device or signed-in account has seen/skipped the walkthrough. */
export function howToSeen(store: KvStore = browserStore, namespace?: string): boolean {
  return store.get(seenKey(namespace)) === "1";
}

/** mark this guest device or signed-in account as having seen the walkthrough. */
export function markHowToSeen(store: KvStore = browserStore, namespace?: string): void {
  store.set(seenKey(namespace), "1");
}

interface LobbyStop {
  key: "track" | "garage" | "upgrades" | "crates";
  label: string;
  copy: string;
  color: string;
}

interface Card {
  title: string;
  body: string;
  media: string;
  poster: string;
  stops?: LobbyStop[];
}

const CARDS: Card[] = [
  {
    title: "Take the wheel",
    body: "Hold to drive. Drag left or right to steer.",
    media: "/tutorial/drive",
    poster: "/tutorial/drive.webp",
  },
  {
    title: "Know the strip",
    body: "Four stops. One quick tour.",
    media: "/tutorial/lobby",
    poster: "/tutorial/lobby.webp",
    stops: [
      { key: "track", label: "TRACK", copy: "start a price race", color: "var(--pos)" },
      { key: "garage", label: "GARAGE", copy: "choose your car", color: "var(--kraft)" },
      { key: "upgrades", label: "UPGRADES", copy: "increase risk and time", color: "var(--gold)" },
      { key: "crates", label: "CRATES", copy: "unlock new cars", color: "var(--warm)" },
    ],
  },
  {
    title: "Call the market",
    body: "Long if price goes up. Short if it goes down. Then tap GO.",
    media: "/tutorial/market-side",
    poster: "/tutorial/market-side.webp",
  },
  {
    title: "Choose your risk",
    body: "More revs means more leverage. Bigger wins, faster wrecks.",
    media: "/tutorial/leverage",
    poster: "/tutorial/leverage.webp",
  },
  {
    title: "Bank it before you wreck",
    body: "Cash out to keep the win. Hit liquidation and lose the play amount.",
    media: "/tutorial/cash-out",
    poster: "/tutorial/cash-out.webp",
  },
];

export interface HowToOptions {
  reducedMotion?: () => boolean;
}

function stopsHtml(stops: LobbyStop[] | undefined): string {
  if (!stops) return "";
  return `<div class="ht-stops">${stops.map((stop) =>
    `<div class="ht-stop" data-stop="${stop.key}" style="--stop:${stop.color}">` +
      `<b>${stop.label}</b><small>${stop.copy}</small>` +
    `</div>`
  ).join("")}</div>`;
}

function mediaHtml(card: Card, next: Card | undefined, reducedMotion: boolean): string {
  const active = reducedMotion ? "" :
    `<video class="ht-video" muted loop playsinline autoplay preload="auto" poster="${card.poster}">` +
      `<source src="${card.media}.webm" type="video/webm">` +
      `<source src="${card.media}.mp4" type="video/mp4">` +
    `</video>` +
    `<button class="ht-play" data-ht="play" aria-label="Play tutorial clip" hidden>▶</button>`;
  const preload = !reducedMotion && next ?
    `<video class="ht-preload" aria-hidden="true" muted preload="metadata">` +
      `<source src="${next.media}.webm" type="video/webm">` +
    `</video>` : "";
  return `<div class="ht-media">` +
    `<img class="ht-poster" src="${card.poster}" alt="">` +
    active + preload +
  `</div>`;
}

export interface HowTo { open(onClose?: () => void): void; isOpen(): boolean }

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return; stylesInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    @keyframes htIn{0%{transform:translateY(12px);opacity:0}100%{transform:translateY(0);opacity:1}}
    .ht-panel{width:min(400px,94vw);max-height:calc(100dvh - 40px);overflow:auto;padding:20px 20px 16px;display:flex;flex-direction:column;align-items:center;gap:12px;background:var(--grain),var(--raised);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);color:var(--ink);font-family:var(--font);position:relative}
    /* SKIP / ‹ / NEXT are ripped paper sheets (.torn) — colour via --tb, never background/border/box-shadow */
    .ht-skip{position:absolute;top:12px;right:14px;cursor:pointer;padding:7px 10px;color:var(--ink2);font:700 12px/1 var(--font);letter-spacing:.1em}
    .ht-media{position:relative;width:100%;aspect-ratio:16/9;max-height:202px;margin-top:8px;overflow:hidden;border:1px solid var(--line2);border-radius:var(--r);background:var(--sunken);box-shadow:0 2px 0 var(--line2);animation:htIn .35s ease both}
    .ht-poster,.ht-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    .ht-poster{z-index:0}.ht-video{z-index:1}.ht-video[hidden]{display:none}
    .ht-play{position:absolute;z-index:2;left:50%;top:50%;transform:translate(-50%,-50%);width:52px;height:52px;border:1px solid var(--line2);border-radius:50%;background:var(--raised);color:var(--ink);cursor:pointer;font:800 18px/1 var(--font);box-shadow:0 2px 0 var(--line2)}
    .ht-play[hidden],.ht-preload{display:none}
    .ht-t{font:800 22px/1 var(--font);color:var(--ink);letter-spacing:.04em;animation:htIn .35s ease .04s both}
    .ht-body{min-height:0;text-align:center;font:500 15px/1.45 var(--font);color:var(--ink2);animation:htIn .35s ease .08s both}
    .ht-body b{color:var(--ink)}
    .ht-stops{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;width:100%}
    .ht-stop{padding:8px 7px;border:1px solid color-mix(in srgb,var(--stop) 45%,var(--line));border-radius:6px;background:color-mix(in srgb,var(--stop) 7%,var(--raised));text-align:left}
    .ht-stop b{display:block;color:color-mix(in srgb,var(--stop) 80%,var(--ink));font:700 10px/1 var(--font);letter-spacing:.07em}
    .ht-stop small{display:block;margin-top:4px;color:var(--mut);font:500 9px/1.2 var(--font)}
    .ht-dots{display:flex;gap:7px}
    .ht-dot{width:8px;height:8px;border-radius:50%;background:var(--line2)}
    .ht-dot.on{background:var(--ink)}
    .ht-nav{display:flex;gap:10px;width:100%;margin-top:4px}
    .ht-prev{flex:none;width:52px;color:var(--ink2);cursor:pointer;font:800 16px/1 var(--font)}
    .ht-prev:disabled{cursor:not-allowed;color:var(--faint)}
    .ht-next{flex:1;padding:13px;cursor:pointer;font:800 14px/1 var(--font);letter-spacing:.06em;text-transform:uppercase}
    @media(max-height:620px){.ht-media{max-height:150px}.ht-panel{gap:9px}}
  `;
  document.head.appendChild(s);
}

export function createHowTo(parent: HTMLElement, options: HowToOptions = {}): HowTo {
  injectStyles();
  const overlay = document.createElement("div");
  overlay.style.cssText = ["position:fixed","inset:0","z-index:12","display:none","align-items:center","justify-content:center","padding:20px","background:rgba(42,37,32,.35)","backdrop-filter:blur(3px)","pointer-events:auto"].join(";");
  const panel = document.createElement("div");
  panel.className = "ht-panel";
  overlay.appendChild(panel);
  parent.appendChild(overlay);

  let i = 0;
  let closer: (() => void) | undefined;
  const reducedMotion = options.reducedMotion?.() ??
    (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

  let activeVideo: HTMLVideoElement | null = null;
  let activePlay: HTMLButtonElement | null = null;

  const pauseActive = () => {
    activeVideo?.pause();
    activeVideo = null;
    activePlay = null;
  };

  const playActive = () => {
    const video = activeVideo;
    const playButton = activePlay;
    if (!video || !playButton) return;
    const attempt = video.play();
    void attempt.then(() => {
      if (video === activeVideo) playButton.hidden = true;
    }).catch(() => {
      if (video === activeVideo) playButton.hidden = false;
    });
  };

  const activateMedia = () => {
    const frame = panel.querySelector<HTMLElement>(".ht-media");
    activeVideo = panel.querySelector<HTMLVideoElement>(".ht-video");
    activePlay = panel.querySelector<HTMLButtonElement>(".ht-play");
    if (!frame || !activeVideo || !activePlay) return;

    const video = activeVideo;
    const playButton = activePlay;
    video.addEventListener("error", () => {
      if (video !== activeVideo) return;
      frame.classList.add("is-fallback");
      video.hidden = true;
      playButton.hidden = true;
      activeVideo = null;
      activePlay = null;
    }, { once: true });
    playActive();
  };

  const render = () => {
    pauseActive();
    const card = CARDS[i];
    const last = i === CARDS.length - 1;
    panel.innerHTML =
      `<button class="ht-skip torn" data-ht="skip" aria-label="Skip">SKIP</button>` +
      mediaHtml(card, CARDS[i + 1], reducedMotion) +
      `<div class="ht-t">${card.title}</div>` +
      `<div class="ht-body">${card.body}</div>` +
      stopsHtml(card.stops) +
      `<div class="ht-dots">${CARDS.map((_, index) =>
        `<span class="ht-dot${index === i ? " on" : ""}"></span>`
      ).join("")}</div>` +
      `<div class="ht-nav">` +
        `<button class="ht-prev torn" data-ht="prev"${i === 0 ? " disabled" : ""}>‹</button>` +
        `<button class="ht-next torn kraft" data-ht="next">${last ? "LET'S GO" : "NEXT ›"}</button>` +
      `</div>`;
    activateMedia();
  };
  const close = () => {
    pauseActive();
    overlay.style.display = "none";
    const cb = closer;
    closer = undefined;
    cb?.();
  };
  const go = (d: number) => { i = Math.max(0, Math.min(CARDS.length - 1, i + d)); render(); };

  panel.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest("[data-ht]") as HTMLElement | null;
    if (!el) return;
    const k = el.dataset.ht;
    if (k === "play") playActive();
    else if (k === "skip") close();
    else if (k === "prev") go(-1);
    else if (k === "next") { if (i === CARDS.length - 1) close(); else go(1); }
  });
  // swipe (a real drag, not a tap on a button)
  let sx = 0;
  overlay.addEventListener("pointerdown", (e) => { sx = e.clientX; });
  overlay.addEventListener("pointerup", (e) => { const dx = e.clientX - sx; if (Math.abs(dx) > 45) go(dx < 0 ? 1 : -1); });
  // arrow keys / Esc, only while open
  addEventListener("keydown", (e) => {
    if (overlay.style.display === "none") return;
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "Escape") close();
  });

  return {
    open(onClose) { closer = onClose; i = 0; render(); overlay.style.display = "flex"; },
    isOpen: () => overlay.style.display !== "none",
  };
}
