/** The paper look's two noise textures, --crinkle and --grain (:root in play/index.html), are SVG
 *  feTurbulence filters used as CSS backgrounds under most of the HUD. The race HUD repaints bits of
 *  itself all race long (the BAIL gauge's fill, the pickup counters), and on the Seeker's Mali those
 *  repaints over the SVG noise took the GPU time the WebGL frame needed: steering at the 30fps cap
 *  ran 21–29fps, with up to 33 frames over 50ms per 5s. Drawn once into PNGs at the screen's pixel
 *  ratio they look the same (1 pixel in 3.2M off by more than 8/255) and steering held 30fps. */
const TEXTURES = ["--crinkle", "--grain"] as const;

/** the URL inside a CSS `url(...)` value, quoted or not; null for anything else (an image-set, a baked value) */
export function cssUrl(value: string): string | null {
  const m = /^url\(\s*(["']?)(.*)\1\s*\)$/s.exec(value.trim());
  return m ? m[2] : null;
}

/** Points each texture variable on `root` at a PNG drawn from its SVG. Fire and forget at boot:
 *  until it lands, and wherever a step fails, the SVG stays in place. Skipped where image-set()
 *  is unsupported — the variable would then blank every background that uses it. */
export async function bakePaperTextures(root: HTMLElement = document.documentElement): Promise<void> {
  if (!globalThis.CSS?.supports?.("background-image", "image-set(url(x.png) 1x)")) return;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const cs = getComputedStyle(root);
  await Promise.all(TEXTURES.map(async (name) => {
    const src = cssUrl(cs.getPropertyValue(name));
    if (!src?.startsWith("data:image/svg+xml")) return;
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) return;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const g = canvas.getContext("2d");
      if (!g) return;
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (!png) return;
      // the resolution keeps each tile at the SVG's own CSS size (240px / 220px) for the
      // backgrounds that take the image's intrinsic size
      root.style.setProperty(name, `image-set(url(${URL.createObjectURL(png)}) ${canvas.width / w}x)`);
    } catch {
      // keep the SVG
    }
  }));
}
