"""Encodes the captures as WebP. Reads `[{output, frames, durations}]` from stdin."""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

# Animations carry dozens of frames, so they trade some sharpness for size.
ANIMATION_SIZE = (1120, 700)


# A screen of the app has thousands of colors in its text alone; a capture taken before it paints has a few.
MIN_COLORS = 1000


def load(path):
    image = Image.open(path).convert("RGB")
    if image.getcolors(MIN_COLORS) is not None:
        raise ValueError(f"{path} is blank or half painted; run its scene again")
    return image


def encode(job):
    frames = [load(path) for path in job["frames"]]
    if len(frames) == 1:
        frames[0].save(job["output"], quality=80, method=6)
    else:
        frames = [frame.resize(ANIMATION_SIZE, Image.Resampling.LANCZOS) for frame in frames]
        frames[0].save(
            job["output"],
            save_all=True,
            append_images=frames[1:],
            duration=job["durations"],
            loop=0,
            quality=60,
            method=4,
            # Frequent full frames: without them, dragged panels leave a trail.
            kmin=3,
            kmax=6,
        )
    path = Path(job["output"])
    return f"{path.stat().st_size / 1024:7.0f} KB  {path.name}"


with ThreadPoolExecutor(3) as pool:
    print("\n".join(pool.map(encode, json.load(sys.stdin))))
