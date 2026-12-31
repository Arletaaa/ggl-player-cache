"""Generate the GGL Player Cache toolbar icons. Requires Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "extension" / "icons"


def make_icon(size: int) -> Image.Image:
    # Work on a 128-unit grid. Enlarge the play symbol at toolbar sizes.
    image = Image.new("RGBA", (1024, 1024))
    draw = ImageDraw.Draw(image)
    ink = "#191B24"
    orange = "#FF8549"
    draw.rounded_rectangle((0, 0, 1023, 1023), radius=244, fill=ink)
    draw.arc((132, 132, 892, 892), 42, 318, fill=orange, width=120)
    for y in (298, 726):
        draw.ellipse((690, y-60, 810, y+60), fill=orange)
    draw.rounded_rectangle((715, 458, 892, 566), radius=54, fill=orange)
    points = [(405, 343), (405, 681), (660, 512)] if size <= 32 else [(417, 359), (417, 665), (650, 512)]
    draw.polygon(points, fill="#FFFFFF")
    return image.resize((size, size), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        make_icon(size).save(OUT / f"icon{size}.png", optimize=True)
