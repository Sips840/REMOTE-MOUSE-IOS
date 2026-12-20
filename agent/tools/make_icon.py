"""Placeholder app icon for the agent: agent/RemotePad.Agent/app.ico (Windows exe and tray icon; on Linux the app menu,
notification and tray icons, which is why there's a 22 px one too).

A charcoal rounded square with a soft orange glowing ring and a white cursor. Every size is drawn on its own
(8x supersampled, then scaled down) so the small ones stay crisp. Needs Pillow:

    python3 -m pip install Pillow
    python3 agent/tools/make_icon.py
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFilter

SIZES = [16, 22, 24, 32, 48, 64, 256]
SS = 8  # supersampling

CHARCOAL = (0x2B, 0x2E, 0x33, 255)
ORANGE = (0xF0, 0x91, 0x3A)
WHITE = (255, 255, 255, 255)

# Arrow cursor in a 0..1 box, tip at the top left.
ARROW = [(0.00, 0.00), (0.00, 0.80), (0.21, 0.62), (0.35, 0.95), (0.50, 0.88), (0.36, 0.57), (0.64, 0.57)]


def draw(size):
    n = size * SS
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))

    # Small sizes get less margin and thicker strokes, otherwise the ring turns to mush at 16 px.
    small = size <= 24
    pad = n * (0.02 if small else 0.04)
    ImageDraw.Draw(img).rounded_rectangle([pad, pad, n - pad, n - pad], radius=n * 0.22, fill=CHARCOAL)

    c = n / 2
    r = n * (0.32 if small else 0.30)
    width = n * (0.085 if small else 0.06)
    box = [c - r, c - r, c + r, c + r]

    if size >= 32:
        glow = Image.new("RGBA", (n, n), (0, 0, 0, 0))
        ImageDraw.Draw(glow).ellipse(box, outline=ORANGE + (200,), width=int(width * 2.2))
        glow = glow.filter(ImageFilter.GaussianBlur(n * 0.045))
        img.alpha_composite(glow)

    ImageDraw.Draw(img).ellipse(box, outline=ORANGE + (255,), width=int(width))

    # Cursor sits in the ring with its tip a little up and left of the centre.
    h = n * (0.40 if small else 0.36)
    x0, y0 = c - h * 0.28, c - h * 0.48
    pts = [(x0 + x * h, y0 + y * h) for x, y in ARROW]
    shadow = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x + n * 0.01, y + n * 0.015) for x, y in pts], fill=(0, 0, 0, 140))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(n * 0.01)))
    ImageDraw.Draw(img).polygon(pts, fill=WHITE)

    return img.resize((size, size), Image.LANCZOS)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "..", "RemotePad.Agent", "app.ico")
    images = [draw(s) for s in SIZES]
    # Pillow stores every entry as PNG, which Windows has read since Vista.
    images[-1].save(out, format="ICO", sizes=[(s, s) for s in SIZES], append_images=images[:-1])
    print(f"wrote {os.path.normpath(out)}")


if __name__ == "__main__":
    main()
