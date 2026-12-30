"""Generate the Buffer Room extension icons (16/32/48/128 PNG)."""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "extension" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

INK = (23, 18, 15, 255)
PAPER = (241, 231, 214, 255)
ORANGE = (255, 91, 44, 255)
GOLD = (240, 178, 63, 255)


def make_icon() -> Image.Image:
    scale = 4
    size = 512 * scale
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    def s(value: float) -> int:
        return int(round(value * scale))

    # Rounded ink tile with a thin warm outline and an offset orange edge.
    draw.rounded_rectangle((s(40), s(52), s(488), s(500)), radius=s(118), fill=(180, 52, 26, 255))
    draw.rounded_rectangle((s(28), s(28), s(484), s(484)), radius=s(118), fill=INK)
    draw.rounded_rectangle((s(28), s(28), s(484), s(484)), radius=s(118), outline=(73, 56, 44, 255), width=s(5))

    # Outer paper ring.
    draw.ellipse((s(86), s(86), s(426), s(426)), fill=PAPER)
    draw.ellipse((s(112), s(112), s(400), s(400)), fill=INK)

    # Split disc: cream top-left, orange bottom-right, dark slash between.
    disc = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(disc)
    d.ellipse((s(134), s(134), s(378), s(378)), fill=PAPER)
    d.pieslice((s(134), s(134), s(378), s(378)), start=-45, end=135, fill=ORANGE)
    d.line((s(306), s(206), s(206), s(306)), fill=INK, width=s(12))
    disc = disc.rotate(-7, resample=Image.Resampling.BICUBIC, center=(s(256), s(256)))
    img.alpha_composite(disc)

    # Tiny gold tick, a nod to the console's playhead.
    draw.ellipse((s(360), s(356), s(398), s(394)), fill=INK)
    d2 = ImageDraw.Draw(img)
    d2.ellipse((s(366), s(362), s(392), s(388)), fill=GOLD)

    return img.resize((512, 512), Image.Resampling.LANCZOS)


def main() -> None:
    base = make_icon()
    for size in (16, 32, 48, 128):
        base.resize((size, size), Image.Resampling.LANCZOS).save(OUT / f"icon{size}.png", optimize=True)
    print("icons written:", ", ".join(sorted(p.name for p in OUT.glob("icon*.png"))))


if __name__ == "__main__":
    main()
