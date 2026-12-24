"""Generate Qimu's brand icon (build/icon.ico + build/icon.png).

The mark is deliberately quiet: a cream leaf on a deep-green rounded tile,
with one small warm-gold dot. Drawn at 1024px and downsampled with Lanczos
so the 16px taskbar and installer icons stay crisp.

Usage: python scripts/make_icon.py   (requires Pillow)
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
S = 1024


def vertical_gradient(size: int, top: str, bottom: str) -> Image.Image:
    ramp = Image.linear_gradient("L").resize((size, size), Image.Resampling.BICUBIC)
    return ImageOps.colorize(ramp, black=top, white=bottom).convert("RGBA")


def build_icon() -> Image.Image:
    tile_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(tile_mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=232, fill=255)

    background = vertical_gradient(S, "#396957", "#1a3d32")

    # A soft pool of light in the upper-left gives the flat tile some depth.
    glow = Image.new("L", (S, S), 0)
    ImageDraw.Draw(glow).ellipse((-240, -300, 760, 700), fill=95)
    glow = glow.filter(ImageFilter.GaussianBlur(140))
    lighter = Image.new("RGBA", (S, S), (255, 246, 220, 255))
    background = Image.composite(lighter, background, glow.point(lambda v: int(v * 0.16)))

    # Leaf body: a tall ellipse rotated clockwise, so it leans toward the light.
    leaf_shape = Image.new("L", (S, S), 0)
    ImageDraw.Draw(leaf_shape).ellipse((345, 238, 649, 778), fill=255)
    leaf_shape = leaf_shape.rotate(-30, resample=Image.Resampling.BICUBIC, center=(497, 508))
    leaf_shape = leaf_shape.filter(ImageFilter.GaussianBlur(0.8))

    # Soft shadow beneath the leaf.
    shadow_mask = leaf_shape.filter(ImageFilter.GaussianBlur(22))
    shadow = Image.new("RGBA", (S, S), (8, 33, 26, 0))
    shadow.putalpha(shadow_mask.point(lambda v: int(v * 0.42)))
    shifted_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shifted_shadow.alpha_composite(shadow, dest=(16, 26))
    background.alpha_composite(shifted_shadow)

    leaf_gradient = vertical_gradient(S, "#fff9ea", "#e7d2a9")
    background.paste(leaf_gradient, (0, 0), leaf_shape)

    # One curved vein, cut into the leaf with the tile's deep green.
    vein = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(vein)

    def quadratic(start, control, end, steps=48):
        points = []
        for i in range(steps + 1):
            t = i / steps
            x = (1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t ** 2 * end[0]
            y = (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1] + t ** 2 * end[1]
            points.append((x, y))
        return points

    stem = quadratic((404, 724), (468, 586), (520, 470))
    tip = quadratic((520, 470), (560, 392), (598, 336))
    for curve, width in ((stem, 20), (tip, 13)):
        draw.line(curve, fill=(38, 77, 64, 205), width=width, joint="curve")
        # Round caps.
        for point in (curve[0], curve[-1]):
            r = width / 2
            draw.ellipse((point[0] - r, point[1] - r, point[0] + r, point[1] + r), fill=(38, 77, 64, 205))

    # Tiny offshoot vein for a hand-drawn touch.
    offshoot = quadratic((498, 532), (540, 540), (566, 572))
    draw.line(offshoot, fill=(38, 77, 64, 105), width=9, joint="curve")
    background.alpha_composite(vein)

    # A single warm-gold dot, echoing the hero card's accent.
    dot_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(dot_mask).ellipse((742, 724, 842, 824), fill=255)
    dot_mask = dot_mask.rotate(-25, resample=Image.Resampling.BICUBIC, center=(792, 774))
    dot_shadow = dot_mask.filter(ImageFilter.GaussianBlur(16))
    dot_layer = Image.new("RGBA", (S, S), (11, 35, 28, 0))
    dot_layer.putalpha(dot_shadow.point(lambda v: int(v * 0.35)))
    background.alpha_composite(dot_layer, dest=(3, 10))
    dot_gradient = vertical_gradient(S, "#e8bd78", "#c38c40")
    background.paste(dot_gradient, (0, 0), dot_mask)

    # Keep the edge clean: a crisp rounded tile reads best at 16px.
    result = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    result.paste(background, (0, 0), tile_mask)

    # Subtle outer softness is intentionally omitted: Windows draws its own shadow.
    return result


def main() -> None:
    BUILD.mkdir(parents=True, exist_ok=True)
    master = build_icon()

    png = master.resize((512, 512), Image.Resampling.LANCZOS)
    png.save(BUILD / "icon.png", optimize=True)

    sizes = [16, 24, 32, 48, 64, 128, 256]
    ico_base = master.resize((256, 256), Image.Resampling.LANCZOS)
    ico_base.save(BUILD / "icon.ico", format="ICO", sizes=[(s, s) for s in sizes])

    print(f"Icon written: {BUILD / 'icon.ico'}")
    print(f"Preview written: {BUILD / 'icon.png'} (512px)")
    print("ICO sizes:", ", ".join(f"{s}x{s}" for s in sizes))


if __name__ == "__main__":
    main()
