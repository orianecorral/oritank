"""Draw the oritank PWA icons (a loaded barbell). Run: uv run --with pillow scripts/make_icons.py"""

from pathlib import Path

from PIL import Image, ImageDraw

BG = "#14161a"
ACCENT = "#ff7a3d"
BAR = "#eef0f3"
OUT = Path(__file__).resolve().parent.parent / "public" / "icons"


def draw(size: int, safe: float) -> Image.Image:
    """`safe` is the fraction of the canvas the artwork may use (maskable icons need ~0.6)."""
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)
    s = size * safe
    o = (size - s) / 2
    cy = size / 2

    def box(x0, y0, x1, y1, fill, r):
        d.rounded_rectangle([o + x0 * s, cy + y0 * s, o + x1 * s, cy + y1 * s], r * s, fill=fill)

    box(0.06, -0.035, 0.94, 0.035, BAR, 0.02)  # the bar
    for x0, x1, h in [(0.14, 0.24, 0.36), (0.25, 0.32, 0.27), (0.68, 0.75, 0.27), (0.76, 0.86, 0.36)]:
        box(x0, -h, x1, h, ACCENT, 0.025)  # plates
    return img


OUT.mkdir(parents=True, exist_ok=True)
draw(192, 0.86).save(OUT / "icon-192.png")
draw(512, 0.86).save(OUT / "icon-512.png")
draw(512, 0.62).save(OUT / "icon-maskable-512.png")
draw(180, 0.8).convert("RGB").save(OUT / "apple-touch-icon.png")
print("icons written to", OUT)
