"""App icon, adaptive icon, splash logo and notification icon, from assets/src/.
Run: python3 scripts/make-icons.py (needs Pillow). The icon source is a 1000x1000 square
PFP on paper; swap assets/src/icon-source.png and run again to change it."""
from pathlib import Path
from PIL import Image, ImageDraw

A = Path(__file__).resolve().parent.parent / "assets"
src = Image.open(A / "src" / "icon-source.png").convert("RGB")

# legacy icon: the square, full bleed
src.resize((1024, 1024), Image.LANCZOS).save(A / "icon.png")

# adaptive foreground: launchers show the middle 72 of 108 dp (2/3) through their mask, so the
# square goes in at 70% (its edges sit just outside the mask) and the wheel inside the safe circle
fg = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
inner = round(1024 * 0.70)
fg.paste(src.resize((inner, inner), Image.LANCZOS), ((1024 - inner) // 2,) * 2)
fg.save(A / "adaptive-icon.png")

# splash and Welcome: the wordmark, trimmed to its pixels
logo = Image.open(A / "src" / "logo-source.png").convert("RGBA")
logo.crop(logo.getbbox()).save(A / "logo.png")
logo.crop(logo.getbbox()).save(A / "splash.png")

# notification icon: Android draws it as a white silhouette, so a plain wheel (tyre, hub, spokes)
n = 384
ic = Image.new("RGBA", (n, n), (0, 0, 0, 0))
d = ImageDraw.Draw(ic)
c = n / 2
d.ellipse([c - 170, c - 170, c + 170, c + 170], outline="white", width=56)
d.ellipse([c - 48, c - 48, c + 48, c + 48], fill="white")
for a, b in [((c, c - 120), (c, c + 120)), ((c - 120, c), (c + 120, c))]:
    d.line([a, b], fill="white", width=30)
ic.resize((96, 96), Image.LANCZOS).save(A / "notification-icon.png")
print("ok")
